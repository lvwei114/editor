import { expect, it, vi } from "vitest";
import { sampleVideoFrames } from "@/commands/video-source";
import { runPiAgent, type PiAgentRunOptions } from "@/services/piAgentRunner";
import { generateDraft, transcriptChunks, visualTranscriptWindows } from "../generate";
import { getOrganizeDescriptionModel, selectVisionRoute } from "../vision";
import useSettingStore from "@/stores/useSettingStore";
import { loadCourseware } from "../courseware";

vi.mock("@/commands/video-source", () => ({ sampleVideoFrames: vi.fn() }));
vi.mock("@/services/piAgentRunner", () => ({ runPiAgent: vi.fn() }));
vi.mock("../courseware", () => ({ loadCourseware: vi.fn() }));

it("短转录一次交付，长转录分块时不会丢失或重复句子", () => {
  expect(
    transcriptChunks([
      { start: 1_999, end: 2_500, text: "第一句" },
      { start: 61_500, end: 63_000, text: "第二句" },
    ])
  ).toEqual(["[00:00:01] 第一句\n[00:01:01] 第二句"]);

  const segments = Array.from({ length: 150 }, (_, index) => ({
    start: index * 60_000,
    end: index * 60_000 + 3_000,
    text: `课文${index}：${"概念与原理。".repeat(160)}`,
  }));
  const chunks = transcriptChunks(segments);
  expect(chunks.length).toBeGreaterThan(1);
  expect(
    chunks
      .join("\n")
      .split("\n")
      .map(line => line.slice(line.indexOf("] ") + 2))
  ).toEqual(segments.map(segment => segment.text));
});

it("long but sparse transcripts still get distinct visual windows, including the quiet intro", () => {
  const segments = [
    { start: 1_500_000, end: 1_501_000, text: "Second part" },
    { start: 3_100_000, end: 3_105_000, text: "Third part" },
  ];
  const windows = visualTranscriptWindows(segments);
  expect(windows.map(window => [window.startMs, window.endMs])).toEqual([
    [0, 1_500_000],
    [1_500_000, 3_000_000],
    [3_000_000, undefined],
  ]);
  expect(windows[0].text).toBe("");
  expect(windows[1].text).toContain("Second part");
  expect(windows[2].text).toContain("Third part");
});

const text = { input: ["text"] };
const image = { input: ["text", "image"] };

it("auto prefers direct images and uses a separate description model only if organizer cannot read images", () => {
  expect(selectVisionRoute("auto", image, image, true)).toBe("direct");
  expect(selectVisionRoute("auto", text, image, true)).toBe("describe");
  expect(selectVisionRoute("describe", image, image, true)).toBe("describe");
  expect(selectVisionRoute("auto", text, text, true)).toBe("transcript");
  expect(selectVisionRoute("transcript", image, image, true)).toBe("transcript");
  expect(selectVisionRoute("auto", image, image, false)).toBe("transcript");
});

it("reads the image understanding model from videoNoteOrganizeVision only when it supports images", () => {
  const prev = useSettingStore.getState().setting;
  try {
    const provider = {
      id: "p1",
      name: "P1",
      api: "openai-completions" as const,
      baseUrl: "https://example.com/v1",
      apiKey: "k",
      models: [
        { id: "text-only", reasoning: false, input: ["text"] as ("text" | "image")[] },
        { id: "vision", reasoning: false, input: ["text", "image"] as ("text" | "image")[] },
      ],
    };
    useSettingStore.setState({
      setting: {
        ...prev,
        llmProviders: [provider],
        llmUsageSettings: {
          ...prev.llmUsageSettings,
          vibeLearningImageDescription: { providerId: "p1", modelId: "vision" },
          videoNoteOrganizeVision: null,
        },
      },
    });
    expect(getOrganizeDescriptionModel()).toBeUndefined();

    useSettingStore.setState({
      setting: {
        ...prev,
        llmProviders: [provider],
        llmUsageSettings: {
          ...prev.llmUsageSettings,
          videoNoteOrganizeVision: { providerId: "p1", modelId: "text-only" },
        },
      },
    });
    expect(getOrganizeDescriptionModel()).toBeUndefined();

    useSettingStore.setState({
      setting: {
        ...prev,
        llmProviders: [provider],
        llmUsageSettings: {
          ...prev.llmUsageSettings,
          videoNoteOrganizeVision: { providerId: "p1", modelId: "vision", thinkingLevel: "low" },
        },
      },
    });
    expect(getOrganizeDescriptionModel()).toEqual({
      provider,
      model: provider.models[1],
      thinking: "low",
    });
  } finally {
    useSettingStore.setState({ setting: prev });
  }
});

it.each(["auto", "describe", "transcript"] as const)(
  "passes video frames only to the intended model in %s mode",
  async mode => {
    const frames = [
      { atMs: 15_000, dataUrl: "data:image/jpeg;base64,AQ==" },
      { atMs: 1_515_000, dataUrl: "data:image/jpeg;base64,Ag==" },
    ];
    vi.mocked(sampleVideoFrames)
      .mockReset()
      .mockResolvedValue(frames.map(frame => [frame]));
    const chat = { id: "chat", input: image.input } as PiAgentRunOptions["model"];
    const description = { id: "description", input: image.input } as PiAgentRunOptions["model"];
    const provider = {} as PiAgentRunOptions["provider"];
    vi.mocked(runPiAgent)
      .mockReset()
      .mockImplementation((options, onEvent) => {
        onEvent?.({
          type: "message_end",
          message: { role: "assistant", stopReason: "stop" },
        } as Parameters<NonNullable<typeof onEvent>>[0]);
        const lastAssistantText =
          options.model === description ? "[00:00:15] visual evidence" : "## Result";
        return {
          abort() {},
          result: Promise.resolve({ ok: true, aborted: false, lastAssistantText }),
        };
      });
    await generateDraft(
      [
        { start: 0, end: 10_000, text: "intro" },
        { start: 1_500_000, end: 1_510_000, text: "example" },
      ],
      "video",
      {
        provider,
        model: chat,
        databaseName: "db",
        signal: new AbortController().signal,
        visionMode: mode,
        descriptionModel: { provider, model: description },
        progress() {},
        committing() {},
      },
      { kind: "local", path: "lecture.mp4" }
    );
    const prompts = vi.mocked(runPiAgent).mock.calls.map(([options]) => ({
      model: options.model,
      body: options.messages.at(-1)?.content,
    }));
    if (mode === "transcript") {
      expect(sampleVideoFrames).not.toHaveBeenCalled();
      expect(prompts.map(({ model }) => model)).toEqual([chat]);
      expect(prompts[0].body).not.toContainEqual(expect.objectContaining({ type: "image" }));
      return;
    }
    const imageModel = mode === "auto" ? chat : description;
    for (const frame of frames) {
      const imagePart = { type: "image", image: frame.dataUrl };
      const recipients = prompts.filter(
        ({ body }) =>
          Array.isArray(body) &&
          body.some(part => part.type === "image" && part.image === frame.dataUrl)
      );
      expect(recipients).toEqual([
        { model: imageModel, body: expect.arrayContaining([imagePart]) },
      ]);
    }
    if (mode === "describe") {
      expect(
        prompts.filter(
          ({ model, body }) => model === chat && JSON.stringify(body).includes("visual evidence")
        )
      ).toHaveLength(2);
    }
    expect(prompts.at(-1)?.body).not.toContainEqual(expect.objectContaining({ type: "image" }));
  }
);

it("skips a scanned PDF without losing the transcript or video frames", async () => {
  const frame = { atMs: 15_000, dataUrl: "data:image/jpeg;base64,AQ==" };
  vi.mocked(loadCourseware).mockResolvedValueOnce({ skipped: "no-pdf-text", pages: [] });
  vi.mocked(sampleVideoFrames)
    .mockReset()
    .mockResolvedValueOnce([[frame]]);
  const chat = { id: "chat", input: image.input } as PiAgentRunOptions["model"];
  const provider = {} as PiAgentRunOptions["provider"];
  const notice = vi.fn();
  vi.mocked(runPiAgent)
    .mockReset()
    .mockImplementation((_, onEvent) => {
      onEvent?.({
        type: "message_end",
        message: { role: "assistant", stopReason: "stop" },
      } as Parameters<NonNullable<typeof onEvent>>[0]);
      return {
        abort() {},
        result: Promise.resolve({ ok: true, aborted: false, lastAssistantText: "## Lecture" }),
      };
    });

  await generateDraft(
    [{ start: 2_000, end: 3_000, text: "Review the proof" }],
    "video",
    {
      provider,
      model: chat,
      databaseName: "db",
      signal: new AbortController().signal,
      courseware: { kind: "project-pdf", projectId: 1, itemId: 2 },
      coursewareNotice: notice,
      progress() {},
      committing() {},
    },
    { kind: "local", path: "lecture.mp4" }
  );

  const input = vi.mocked(runPiAgent).mock.calls[0]?.[0].messages.at(-1)?.content;
  expect(input).toEqual([
    expect.objectContaining({
      type: "text",
      text: expect.stringContaining("[00:00:02] Review the proof"),
    }),
    { type: "image", image: frame.dataUrl },
  ]);
  expect(notice).toHaveBeenCalled();
});
