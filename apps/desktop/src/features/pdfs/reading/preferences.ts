import { create } from "zustand";
import { persist } from "zustand/middleware";
import { pdfText } from "../i18n";
export const defaultQuestions = () =>
  (
    ["study.question", "study.methods", "study.results", "study.limits", "study.relevance"] as const
  ).map(key => pdfText(key));
const MAX_GUIDED_CHATS = 50;

interface StudyPreferences {
  widths: { left: number; right: number };
  setWidth(side: "left" | "right", width: number): void;
  questions: string[] | null;
  setQuestions(questions: string[]): void;
  guidedReadingAutoPrompt: boolean;
  setGuidedReadingAutoPrompt(enabled: boolean): void;
  guidedReadingChats: Record<string, string>;
  markGuidedReadingChat(chatId: string, skill: string): void;
}
export const useStudyPreferences = create<StudyPreferences>()(
  persist(
    set => ({
      widths: { left: 320, right: 360 },
      setWidth: (side, width) => set(s => ({ widths: { ...s.widths, [side]: width } })),
      questions: null,
      setQuestions: questions => set({ questions }),
      guidedReadingAutoPrompt: true,
      setGuidedReadingAutoPrompt: guidedReadingAutoPrompt => set({ guidedReadingAutoPrompt }),
      guidedReadingChats: {},
      markGuidedReadingChat: (chatId, skill) =>
        set(state => {
          const entries = Object.entries(state.guidedReadingChats).filter(([id]) => id !== chatId);
          entries.push([chatId, skill]);
          return { guidedReadingChats: Object.fromEntries(entries.slice(-MAX_GUIDED_CHATS)) };
        }),
    }),
    { name: "tau-literature-reading" }
  )
);
