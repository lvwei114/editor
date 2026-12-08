import { useState } from "react";
import { Button, Loading, toast } from "@tau/ui";
import { useReaderAnnotations } from "../reader/data";
import {
  annotationPage,
  annotationText,
  noteText,
  sortAnnotations,
  filterAnnotations,
  PICKABLE_COLORS,
  type AnnotationFilter,
} from "../reader/annotationModel";
import { pdfText as t, pdfValue } from "../i18n";
import { ChoiceMenu } from "../components/ChoiceMenu";
import { NoteCard } from "../reader/components/NoteCard";
import { Figures } from "./Figures";
import { Vocabulary } from "./Questions";
export type Tool = "notes" | "margin" | "figures" | "vocab" | "questions";
export function StudyTools({
  tool,
  pdfId,
  actions,
  append,
}: {
  tool: Exclude<Tool, "notes" | "questions">;
  pdfId: number;
  actions: { jump(page: number, annotationId?: number): void };
  append(text: string): void;
}) {
  const data = useReaderAnnotations(pdfId),
    [edit, setEdit] = useState<number | null>(null),
    [filter, setFilter] = useState<AnnotationFilter>("all");
  if (tool === "vocab") return <Vocabulary />;
  if (!data.records) return <Loading />;
  const records = sortAnnotations([...data.records]);
  if (tool === "figures") return <Figures records={records} jump={actions.jump} />;
  const visible = filterAnnotations(
    records.filter(r => r.type !== "area"),
    filter
  );
  return (
    <>
      <ChoiceMenu
        label={t("note.margin")}
        value={filter}
        options={(["all", "notes", ...PICKABLE_COLORS] as const).map(value => ({
          value,
          label:
            value === "all"
              ? t("study.all")
              : value === "notes"
                ? t("study.onlyNotes")
                : t(`color.${value}`),
        }))}
        onChange={setFilter}
      />
      {!visible.length && <p className="text-ink-3">{t("annotation.emptyFiltered")}</p>}
      {visible.map(r => {
        const page = t("page.number", { page: pdfValue(annotationPage(r)) }),
          text = [annotationText(r.annotation), noteText(r)].filter(Boolean).join("\n");
        return (
          <div key={r.id} className="space-y-1">
            <button
              className="hover:bg-hover rounded-tau-sm block w-full p-1 text-left"
              onClick={() => actions.jump(annotationPage(r), r.id)}
            >
              <span className="text-accent-text">{page}</span>
              <p className="wrap-anywhere whitespace-pre-wrap">{text}</p>
            </button>
            {edit === r.id ? (
              <NoteCard
                record={r}
                className="w-full!"
                onCancel={() => setEdit(null)}
                onSave={async notes => {
                  await data.updateNotes(r.id, notes);
                  setEdit(null);
                }}
                onDelete={() =>
                  void (r.type === "margin" ? data.remove(r) : data.updateNotes(r.id, []))
                    .then(() => setEdit(null))
                    .catch(e => toast.error(String(e)))
                }
              />
            ) : (
              <div className="flex flex-wrap gap-1">
                <Button size="sm" onClick={() => setEdit(r.id)}>
                  {t("note.margin")}
                </Button>
                <Button size="sm" onClick={() => append(`> ${text}\n\n${page}`)}>
                  {t("study.quoteNote")}
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
