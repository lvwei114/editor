import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Transforms, type Descendant } from "slate";
import type { EditorRef } from "@tau/editor";
import { Button, ConfirmDialog, Input, Loading, toast } from "@tau/ui";
import { getContentBinding } from "@/services/contentBindings";
import ContentEditor from "@/components/ContentEditor";
import { createPdfNote, deletePdfNote, listPdfNotes, updatePdfNote } from "@/commands/pdf";
import { useDatabaseCommands } from "@/hooks/useDatabaseCommands";
import type { Pdf } from "@/types";
import type { PdfNote } from "@/types/pdf";
import { importFromMarkdown } from "@/utils";
import { ChoiceMenu } from "../components/ChoiceMenu";
import { pdfText as t } from "../i18n";
import { SaveNotebook } from "./SaveNotebook";
const ops = { createPdfNote, deletePdfNote, listPdfNotes, updatePdfNote };
export interface NoteActions {
  flush(): Promise<void>;
  append(markdown: string): Promise<void>;
}
export function ReadingNotes({
  pdf,
  database,
  ref,
}: {
  pdf: Pdf;
  database: string;
  ref: Ref<NoteActions>;
}) {
  const { commands, connectionId } = useDatabaseCommands(ops, database),
    client = useQueryClient();
  const key = ["pdf-notes", database, connectionId, pdf.id];
  const query = useQuery({ queryKey: key, queryFn: () => commands.listPdfNotes(pdf.id) });
  const [selected, setSelected] = useState<number | null>(null),
    [confirm, setConfirm] = useState(false);
  const notes = query.data ?? [],
    note = notes.find(n => n.id === selected) ?? notes[0];
  const editor = useRef<EditorRef>(null);
  const pendingBlocks = useRef(new Map<number, Descendant[]>());
  const activeNote = useRef(note);
  activeNote.current = note;
  const consume = (id: number, slate: ReturnType<EditorRef["getEditor"]>) => {
    const blocks = pendingBlocks.current.get(id);
    if (blocks?.length) {
      Transforms.insertNodes(slate, blocks, { at: [slate.children.length] });
      pendingBlocks.current.delete(id);
    }
  };
  const titleFlush = useRef<(() => Promise<void>) | null>(null);
  const flush = async () => {
    if (pendingBlocks.current.size) throw new Error(t("study.waitEditor"));
    const binding = getContentBinding(note?.contentId);
    binding?.flushLocal?.();
    await Promise.all([binding?.flushFragmentWrites?.(), titleFlush.current?.()]);
  };
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const create = async (
    content: Descendant[] = [{ type: "paragraph", children: [{ type: "formatted", text: "" }] }]
  ) => {
    await flush();
    const id = await commands.createPdfNote(pdf.id, t("study.newNote"), { content });
    setSelected(id);
    await refresh();
  };
  const appends = useRef(Promise.resolve());
  useImperativeHandle(ref, () => ({
    flush,
    append(markdown) {
      const blocks = importFromMarkdown(markdown);
      const requested = activeNote.current;
      const next = appends.current.then(async () => {
        const target =
          requested ??
          (
            await client.fetchQuery({ queryKey: key, queryFn: () => commands.listPdfNotes(pdf.id) })
          )[0];
        if (!target) {
          await create(blocks);
          return;
        }
        pendingBlocks.current.set(target.id, [
          ...(pendingBlocks.current.get(target.id) ?? []),
          ...blocks,
        ]);
        const slate = editor.current?.getEditor();
        if (activeNote.current?.id === target.id && slate) consume(target.id, slate);
        else setSelected(target.id);
      });
      appends.current = next.catch(() => {});
      return next;
    },
  }));
  const report = (p: Promise<unknown>) => void p.catch(e => toast.error(String(e)));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1">
        {note && (
          <ChoiceMenu
            label={t("study.notes")}
            value={note.id}
            options={notes.map(n => ({ value: n.id, label: n.title }))}
            onChange={id => report(flush().then(() => setSelected(id)))}
          />
        )}
        <Button size="sm" onClick={() => report(create())}>
          {t("study.newNote")}
        </Button>
        {note && (
          <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
            {t("action.delete")}
          </Button>
        )}
        <SaveNotebook pdf={pdf} beforeSave={flush} />
      </div>
      {query.error ? (
        <p role="alert">{query.error.message}</p>
      ) : query.isLoading ? (
        <Loading />
      ) : note ? (
        <>
          <NoteTitle
            flushRef={titleFlush}
            key={note.id}
            note={note}
            save={async title => {
              await commands.updatePdfNote(note.id, { title });
              await refresh();
            }}
          />
          <ContentEditor
            key={note.contentId}
            ref={editor}
            contentId={note.contentId}
            onReady={slate => consume(note.id, slate)}
            readonly={false}
          />
        </>
      ) : (
        <p className="text-ink-3">{t("study.noNotes")}</p>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        danger
        title={t("action.delete")}
        description={note?.title ?? ""}
        confirmText={t("action.delete")}
        onConfirm={async () => {
          if (!note) return;
          try {
            await flush();
            await commands.deletePdfNote(note.id);
            setSelected(null);
            setConfirm(false);
            await refresh();
          } catch (e) {
            toast.error(String(e));
          }
        }}
      />
    </div>
  );
}
function NoteTitle({
  note,
  save,
  flushRef,
}: {
  flushRef: Ref<() => Promise<void>>;
  note: PdfNote;
  save(title: string): Promise<void>;
}) {
  const [title, setTitle] = useState(note.title);
  const pending = useRef<string | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    chain = useRef(Promise.resolve());
  const persist = useRef(save);
  persist.current = save;
  const flush = () => {
    clearTimeout(timer.current);
    const value = pending.current;
    if (value === null) return chain.current;
    pending.current = null;
    const write = persist.current;
    chain.current = chain.current
      .catch(() => {})
      .then(() => write(value.trim() || t("fallback.untitled")))
      .catch(e => {
        if (pending.current === null) pending.current = value;
        throw e;
      });
    return chain.current;
  };
  const backgroundFlush = () => {
    void flush().catch(e => toast.error(String(e)));
  };
  useImperativeHandle(flushRef, () => flush);
  useEffect(() => () => backgroundFlush(), []);
  return (
    <Input
      aria-label={t("field.name")}
      value={title}
      onBlur={backgroundFlush}
      onChange={e => {
        const value = e.target.value;
        setTitle(value);
        pending.current = value;
        clearTimeout(timer.current);
        timer.current = setTimeout(backgroundFlush, 450);
      }}
    />
  );
}
