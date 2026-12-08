import { useState } from "react";
import { Button, Input } from "@tau/ui";
import { DictionaryDrawer } from "@/components/LocalDictionary/DictionaryDrawer";
import { useVocabulary } from "@/components/LocalDictionary/vocabulary";
import { pdfText as t } from "../i18n";
import { ChoiceMenu } from "../components/ChoiceMenu";
import { useStudyPreferences, defaultQuestions } from "./preferences";
export function Questions({
  ask,
  note,
  sending,
}: {
  ask(text: string): void;
  note(text: string): void;
  sending: boolean;
}) {
  const saved = useStudyPreferences(s => s.questions);
  const questions = saved ?? defaultQuestions();
  const [index, setIndex] = useState(0);
  const selected = questions[index] ?? "";
  const [text, setText] = useState(selected);
  const set = useStudyPreferences(s => s.setQuestions);
  return (
    <>
      <ChoiceMenu
        label={t("study.questions")}
        value={index}
        options={questions.map((label, value) => ({ label, value }))}
        onChange={i => {
          setIndex(i);
          setText(questions[i] ?? "");
        }}
      />
      <Input
        aria-label={t("study.question")}
        value={text}
        onChange={e => setText(e.target.value)}
      />
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          disabled={!text.trim() || questions.includes(text.trim())}
          onClick={() => {
            set([...questions, text.trim()]);
            setIndex(questions.length);
            setText(text.trim());
          }}
        >
          {t("study.add")}
        </Button>
        <Button
          size="sm"
          disabled={!selected || !text.trim() || text.trim() === selected}
          onClick={() => {
            set(questions.map((q, i) => (i === index ? text.trim() : q)));
            setText(text.trim());
          }}
        >
          {t("action.save")}
        </Button>
        <Button
          size="sm"
          disabled={!selected}
          onClick={() => {
            const next = questions.filter((_, i) => i !== index);
            set(next);
            setIndex(0);
            setText(next[0] ?? "");
          }}
        >
          {t("action.delete")}
        </Button>
      </div>
      <Button size="sm" disabled={sending || !text.trim()} onClick={() => ask(text.trim())}>
        {t("study.ask")}
      </Button>
      <Button size="sm" disabled={!text.trim()} onClick={() => note(text.trim())}>
        {t("study.section")}
      </Button>
    </>
  );
}
export function Vocabulary() {
  const words = useVocabulary(s => s.words);
  const [word, setWord] = useState<string | null>(null);
  return (
    <>
      {!words.length && <p className="text-ink-3">{t("study.noWords")}</p>}
      {words.map(w => (
        <div className="flex items-center justify-between gap-1" key={w}>
          <button className="text-left break-all" onClick={() => setWord(w)}>
            {w}
          </button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`${t("action.delete")} ${w}`}
            onClick={() => useVocabulary.getState().removeWord(w)}
          >
            {t("action.delete")}
          </Button>
        </div>
      ))}
      <DictionaryDrawer word={word} onWord={setWord} onClose={() => setWord(null)} />
    </>
  );
}
