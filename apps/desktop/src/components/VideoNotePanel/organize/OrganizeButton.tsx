import { OrganizeCoursewareMenu } from "./OrganizeCoursewareMenu";
import { projectCoursewareChoices, type CoursewareChoice } from "./courseware";
import { useState } from "react";
import { ListChecks, X } from "lucide-react";
import { create } from "zustand";
import { Button, ConfirmDialog, IconButton, Tooltip, toast } from "@tau/ui";
import { useLLMConfig } from "@/hooks/useLLMConfig";
import { useSettingsStore } from "@/app/settingsStore";
import { getDatabaseConnection } from "@/services/command-context";
import {
  CHAT_TURN_MIN_ELAPSED_MS,
  isCurrentDatabase,
  isSurfaceActive,
  notifyAiTask,
} from "@/services/notifications/aiNotify";
import { openLlmAssignment } from "@/services/prerequisites";
import type { MediaNoteItem } from "@/components/MediaNote/MediaNotesStage";
import type { VideoRefStamp } from "@/editor-extensions/video-ref/types";
import { projectVideoT } from "@/features/projects/components/ProjectView/VideoNoteView/binding";
import { useProjectVideoI18n } from "@/features/projects/components/ProjectView/VideoNoteView/i18n";

import type { OrganizeProgress } from "./generate";
import { OrganizeVisionMenu } from "./OrganizeVisionMenu";
import { getOrganizeDescriptionModel, supportsImages, type OrganizeVisionMode } from "./vision";

interface Job {
  phase: "generating" | "saving" | "failed";
  progress?: OrganizeProgress;
  controller: AbortController;
  error?: string;
}
const useJobs = create<{ jobs: Record<string, Job> }>(() => ({ jobs: {} }));
function setJob(key: string, job?: Job) {
  useJobs.setState(state => {
    const jobs = { ...state.jobs };
    if (job) jobs[key] = job;
    else delete jobs[key];
    return { jobs };
  });
}

export function OrganizeButton({
  media,
  ownerId,
  projectId,
  databaseName,
  ready,
  compact,
  hasVideoSource,
  getNote,
  stamp,
}: {
  media: "video" | "audio";
  ownerId: number;
  projectId?: number;
  databaseName: string;
  ready: boolean;
  compact: boolean;
  hasVideoSource: boolean;
  getNote: () => Promise<MediaNoteItem | undefined>;
  stamp: () => VideoRefStamp;
}) {
  const { t } = useProjectVideoI18n();
  const key = `${databaseName}:${media}:${ownerId}`;
  const job = useJobs(s => s.jobs[key]);
  const { provider, model, thinkingLevel } = useLLMConfig("videoNoteOrganize");
  const { model: description } = useLLMConfig("videoNoteOrganizeVision");
  const [settings, setSettings] = useState(false);
  const [courseware, setCourseware] = useState<CoursewareChoice | null>(null);
  const run = async (visionMode: OrganizeVisionMode = "auto") => {
    if (!ready || !provider || !model) {
      if (ready) setSettings(true);
      return;
    }
    const existing = useJobs.getState().jobs[key];
    if (existing && existing.phase !== "failed") return;
    const controller = new AbortController();
    const started = Date.now();
    const connectionId = getDatabaseConnection(databaseName)?.connectionId;
    let state: Job = { phase: "generating", controller };
    const patch = (values: Partial<Job>) => setJob(key, (state = { ...state, ...values }));
    patch({});
    const notice = (error?: string) => {
      const title = projectVideoT(error ? "organize.failed" : "organize.done");
      const sent = notifyAiTask({
        id: `video-organize:${key}`,
        databaseName,
        source: projectVideoT("organize.action"),
        title,
        body: error,
        tone: error ? "danger" : "ok",
        elapsedMs: Date.now() - started,
        minElapsedMs: CHAT_TURN_MIN_ELAPSED_MS,
        isOnSurface: () =>
          !useSettingsStore.getState().open && isSurfaceActive(`${media}-note:${ownerId}`),
      });
      if (!sent && isCurrentDatabase(databaseName)) {
        if (error) toast.error(`${title}：${error}`);
        else toast.success(title);
      }
    };
    try {
      const source = stamp();
      const note = await getNote();
      if (!note) throw new Error(projectVideoT("error.noteLoading"));
      const { organizeMediaNote } = await import("./task");
      controller.signal.throwIfAborted();
      await organizeMediaNote({
        media,
        ownerId,
        databaseName,
        connectionId,
        note,
        stamp: source,
        signal: controller.signal,
        provider,
        model,
        visionMode,
        courseware: courseware?.source,
        coursewareNotice: message => toast.info(message),
        descriptionModel: getOrganizeDescriptionModel(),
        thinking: thinkingLevel,
        conversationKey: `media-organize:${key}:${crypto.randomUUID()}`,
        progress: progress => patch({ progress }),
        committing: () => patch({ phase: "saving" }),
      });
      setJob(key);
      notice();
    } catch (err) {
      if (controller.signal.aborted) {
        setJob(key);
        return;
      }
      const error = err instanceof Error ? err.message : projectVideoT("organize.failed");
      patch({ phase: "failed", error });
      notice(error);
    }
  };
  const cancel = () => {
    if (job && useJobs.getState().jobs[key]?.phase === "generating") job.controller.abort();
  };
  const busy = job?.phase === "generating" || job?.phase === "saving";
  const progress = job?.progress;
  const label =
    job?.phase === "saving"
      ? t("organize.saving")
      : !busy
        ? t(job?.phase === "failed" ? "organize.retry" : "organize.action")
        : progress?.phase === "extracting" || progress?.phase === "analyzing"
          ? t(`organize.${progress.phase}`, { done: progress.done, total: progress.total })
          : progress?.phase === "caching" && progress.percent !== undefined
            ? t("organize.cachingPercent", { percent: Math.round(progress.percent) })
            : t(`organize.${progress?.phase ?? "preparing"}`);
  const preview = job?.progress && "preview" in job.progress ? job.progress.preview : undefined;
  const busyLabel = preview ? (
    <div className="max-w-64 break-words whitespace-pre-wrap">
      <div className="font-medium">{label}</div>
      <div>{preview.slice(-300)}</div>
    </div>
  ) : (
    label
  );
  return (
    <>
      <Tooltip
        content={
          busy
            ? busyLabel
            : !ready
              ? t("organize.needTranscript")
              : job?.error || t("organize.action")
        }
      >
        <span>
          {compact ? (
            <IconButton aria-label={label} disabled={busy || !ready} onClick={() => void run()}>
              <ListChecks size={16} />
            </IconButton>
          ) : (
            <Button size="sm" disabled={busy || !ready} onClick={() => void run()}>
              {label}
            </Button>
          )}
        </span>
      </Tooltip>
      {ready && !busy && !!projectId && (
        <OrganizeCoursewareMenu
          selected={courseware}
          onSelect={setCourseware}
          load={() => projectCoursewareChoices(projectId, databaseName)}
        />
      )}
      {ready &&
        !busy &&
        model &&
        hasVideoSource &&
        (supportsImages(model) || supportsImages(description)) && (
          <OrganizeVisionMenu canDescribe={supportsImages(description)} onSelect={run} />
        )}
      {job?.phase === "generating" &&
        (compact ? (
          <IconButton
            title={t("organize.cancel")}
            aria-label={t("organize.cancel")}
            onClick={cancel}
          >
            <X size={16} />
          </IconButton>
        ) : (
          <Button size="sm" onClick={cancel}>
            {t("organize.cancel")}
          </Button>
        ))}
      <ConfirmDialog
        open={settings}
        onOpenChange={setSettings}
        title={t("organize.model")}
        description={t("organize.modelHint")}
        confirmText={t("settings.open")}
        onConfirm={() => {
          setSettings(false);
          openLlmAssignment("videoNoteOrganize");
        }}
      />
    </>
  );
}
