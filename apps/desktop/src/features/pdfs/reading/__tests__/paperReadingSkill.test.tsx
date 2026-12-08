/**
 * 回归防线：usePaperReadingSkill 曾订阅 loading 并在 effect 依赖中纳入 loading，
 * 当 listSkills() 持续失败（如 skills 目录不可创建）时，loading true→false 会重触发 effect 导致无限 IPC 自旋及未处理拒绝。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const listSkillsMock = vi.hoisted(() => vi.fn());

vi.mock("@/commands/skill", () => ({
  listSkills: listSkillsMock,
  createSkill: vi.fn(),
  deleteSkill: vi.fn(),
}));
vi.mock("@/constants/internal-skills", () => ({ getAllInternalSkills: () => [] }));

import useSkillStore from "@/stores/useSkillStore";
import { usePaperReadingSkill } from "../paperReadingSkill";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function Probe() {
  const { skill, loaded } = usePaperReadingSkill();
  return <output>{`${loaded}:${skill?.folderName ?? "none"}`}</output>;
}

beforeEach(() => {
  listSkillsMock.mockReset();
  useSkillStore.setState({
    skills: [],
    loading: false,
    loaded: false,
    preferences: {},
    usage: {},
  });
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  host?.remove();
  host = null;
});

it("Skill 列表加载失败时仅尝试一次，不循环重试且不抛出未处理拒绝", async () => {
  listSkillsMock.mockRejectedValue(new Error("EPERM: mkdir skills"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(<Probe />);
    });
    await vi.waitFor(() => expect(useSkillStore.getState().loading).toBe(false));
    await act(async () => {
      await Promise.resolve();
    });
    expect(listSkillsMock).toHaveBeenCalledTimes(1);
    expect(useSkillStore.getState().loaded).toBe(false);
    expect(unhandled).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    warn.mockRestore();
  }
});
