import { useEffect, useMemo } from "react";
import type { Skill } from "@/types";
import useSkillStore, {
  dedupeSkills,
  isSkillEnabled,
  type SkillPreference,
} from "@/stores/useSkillStore";
import { pdfText } from "../i18n";

export const PAPER_READING_PACKAGE_ID = "tau.paper-reading";
export const PAPER_READING_SKILL_ID = "paper-reading";
export const PAPER_READING_FOLDER_NAME = `${PAPER_READING_PACKAGE_ID}:${PAPER_READING_SKILL_ID}`;

/** 查找已安装且启用的论文导读 Skill（优先匹配官方独立 Skill 包，兼容手动导入的同名 Skill） */
export function findPaperReadingSkill(
  skills: Skill[],
  preferences: Record<string, SkillPreference>
): Skill | null {
  const unique = dedupeSkills(skills);
  const candidate =
    unique.find(skill => skill.folderName === PAPER_READING_FOLDER_NAME) ??
    unique.find(skill => skill.folderName === PAPER_READING_SKILL_ID);
  if (!candidate || !isSkillEnabled(candidate, preferences)) return null;
  return candidate;
}

export function usePaperReadingSkill(): { skill: Skill | null; loaded: boolean } {
  const skills = useSkillStore(state => state.skills);
  const preferences = useSkillStore(state => state.preferences);
  const loaded = useSkillStore(state => state.loaded);

  useEffect(() => {
    const { loaded: isLoaded, loading, loadSkills } = useSkillStore.getState();
    if (!isLoaded && !loading) {
      void loadSkills().catch(error => {
        console.warn("加载 Skill 列表失败", error);
      });
    }
  }, []);

  const skill = useMemo(() => findPaperReadingSkill(skills, preferences), [skills, preferences]);
  return { skill, loaded };
}

export function buildGuidedReadingPrompt(paperTitle: string): string {
  return pdfText("study.guidedPrompt", { title: paperTitle });
}
