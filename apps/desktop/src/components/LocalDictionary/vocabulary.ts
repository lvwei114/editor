import { create } from "zustand";
import { persist } from "zustand/middleware";
interface Vocabulary {
  words: string[];
  addWord(word: string): void;
  removeWord(word: string): void;
}
export const useVocabulary = create<Vocabulary>()(
  persist(
    set => ({
      words: [],
      addWord: word =>
        set(s =>
          s.words.some(w => w.toLowerCase() === word.toLowerCase())
            ? s
            : { words: [...s.words, word] }
        ),
      removeWord: word => set(s => ({ words: s.words.filter(w => w !== word) })),
    }),
    { name: "tau-dictionary-vocabulary" }
  )
);
