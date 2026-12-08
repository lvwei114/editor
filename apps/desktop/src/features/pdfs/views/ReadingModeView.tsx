import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSize } from "ahooks";
import { BookOpen, MessagesSquare, PanelLeft, PanelRight, X } from "lucide-react";
import {
  Button,
  FADE_SCROLL_CLASS,
  IconButton,
  Loading,
  Menu,
  ResizeHandle,
  cn,
  toast,
} from "@tau/ui";
import { useShellStore } from "@/app/shellStore";
import { useSidebarCollapsedWhile } from "@/app/useSidebarCollapsedWhile";
import { useDatabaseConnectionId } from "@/hooks/useDatabaseCommands";
import { usePageBreadcrumb, usePageTitlebarActions } from "@/page/PageProvider";
import { useActivePageChatContext } from "@/services/active-page-chat-context";
import type { Pdf, Skill } from "@/types";
import { usePdfI18n } from "../i18n";
import { useDatabaseReady, usePdfLibrary } from "../queries";
import { PdfReaderView } from "../reader/PdfReader";
import { usePdfReaderWorkspace } from "../reader/usePdfReaderWorkspace";
import { GuidedReadingDialog } from "../reading/GuidedReadingDialog";
import { Library } from "../reading/Library";
import { Questions } from "../reading/Questions";
import { ReadingNotes, type NoteActions } from "../reading/ReadingNotes";
import { StudyTools, type Tool } from "../reading/StudyTools";
import { buildGuidedReadingPrompt, usePaperReadingSkill } from "../reading/paperReadingSkill";
import { useStudyPreferences } from "../reading/preferences";
import { sendReadingPrompt } from "../reading/sendReadingPrompt";

const PAGE_KEY = "reading-mode";
const READER_MIN = 420;
const EMBEDDED_READER = { defaultMarginOpen: false };
const tools = ["notes", "margin", "figures", "vocab", "questions"] as const;

export function ReadingModeView() {
  const { database, ready } = useDatabaseReady();
  const connectionId = useDatabaseConnectionId(database);
  useSidebarCollapsedWhile(true);
  return ready ? (
    <Workspace key={`${database}:${connectionId}`} database={database} />
  ) : (
    <Loading />
  );
}

function Workspace({ database }: { database: string }) {
  const { t } = usePdfI18n();
  const { entries, loading, error } = usePdfLibrary();
  const { skill } = usePaperReadingSkill();
  const root = useRef<HTMLDivElement>(null);
  const width = useSize(root)?.width ?? 0;
  const note = useRef<NoteActions>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [comparison, setComparison] = useState<number | null>(null);
  const [focus, setFocus] = useState<"primary" | "compare">("primary");
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [tool, setTool] = useState<Tool | null>(null);
  const [front, setFront] = useState<"left" | "right">("left");
  const [promptId, setPromptId] = useState<number | null>(null);
  const prompted = useRef(new Set<number>());
  const widths = useStudyPreferences(s => s.widths);
  const resize = useStudyPreferences(s => s.setWidth);
  const guidedAutoPrompt = useStudyPreferences(s => s.guidedReadingAutoPrompt);
  const disableAutoPrompt = useStudyPreferences(s => s.setGuidedReadingAutoPrompt);
  const chatOpen = useShellStore(s => s.assistView === "chat");

  const paper = entries?.find(entry => entry.id === selected);
  const other = entries?.find(entry => entry.id === comparison && entry.id !== selected);
  const canCompare = width >= 2 * READER_MIN;
  const compare = canCompare && paper ? other : undefined;
  const docked =
    width >=
    (compare ? 2 : 1) * READER_MIN + (libraryOpen ? widths.left : 0) + (tool ? widths.right : 0);

  const paperId = paper?.id;
  useEffect(() => {
    if (paperId == null || !skill || !guidedAutoPrompt || prompted.current.has(paperId)) return;
    prompted.current.add(paperId);
    setPromptId(paperId);
  }, [paperId, skill, guidedAutoPrompt]);

  const showTool = useCallback((next: Tool | null) => {
    setTool(next);
    if (next) setFront("right");
  }, []);
  const toggleChat = () => {
    const shell = useShellStore.getState();
    if (shell.assistView === "chat") shell.closeAssist("chat");
    else shell.showAssist("chat");
  };
  const breadcrumb = useMemo(
    () => (
      <span className="text-tau-meta flex min-w-0 items-center gap-1.5">
        <span className="text-ink-2 shrink-0">{t("study.title")}</span>
        {paper && (
          <>
            <span className="text-ink-3">/</span>
            <span className="truncate" title={paper.title}>
              {paper.title}
            </span>
          </>
        )}
      </span>
    ),
    [paper?.title, t]
  );
  usePageBreadcrumb(PAGE_KEY, breadcrumb);
  const titlebarActions = useMemo(
    () => (
      <>
        <IconButton
          title={t("study.library")}
          aria-pressed={libraryOpen}
          onClick={() => {
            setLibraryOpen(!(libraryOpen && (docked || front === "left")));
            setFront("left");
          }}
        >
          <PanelLeft size={16} />
        </IconButton>
        <IconButton
          title={t("study.notes")}
          disabled={!paperId}
          aria-pressed={!!tool}
          onClick={() => showTool(tool && (docked || front === "right") ? null : (tool ?? "notes"))}
        >
          <PanelRight size={16} />
        </IconButton>
        <IconButton
          title={t("chat.ask")}
          disabled={!paperId}
          aria-pressed={chatOpen}
          onClick={toggleChat}
        >
          <MessagesSquare size={16} />
        </IconButton>
        {skill && (
          <IconButton
            title={t("study.guidedAction")}
            disabled={!paperId}
            onClick={() => setPromptId(paperId ?? null)}
          >
            <BookOpen size={16} />
          </IconButton>
        )}
      </>
    ),
    [chatOpen, docked, front, libraryOpen, paperId, showTool, skill, t, tool]
  );
  usePageTitlebarActions(PAGE_KEY, titlebarActions);

  const select = async (id: number) => {
    if (id === selected) return;
    try {
      await note.current?.flush();
      setSelected(id);
      if (id === comparison) setComparison(null);
      setFocus("primary");
      if (!docked) setLibraryOpen(false);
    } catch (error) {
      toast.error(String(error));
    }
  };
  const closeCompare = () => {
    setComparison(null);
    setFocus("primary");
  };
  const openCompare = (id: number) => {
    if (!canCompare || id === selected) return;
    if (id === comparison) closeCompare();
    else {
      setComparison(id);
      setFocus("compare");
      if (width < 2 * READER_MIN + widths.left + (tool ? widths.right : 0)) setLibraryOpen(false);
    }
  };
  const panelStyle = (side: "left" | "right") => ({
    width: width ? Math.min(widths[side], width) : widths[side],
  });
  const resizeHandle = (side: "left" | "right") => (
    <ResizeHandle
      side={side}
      min={260}
      max={Math.min(660, Math.max(260, width - 36))}
      value={widths[side]}
      defaultValue={side === "left" ? 320 : 360}
      onChange={next => resize(side, next)}
      label={t(side === "left" ? "study.library" : "study.notes")}
      className={cn("absolute inset-y-4 z-10", side === "left" ? "right-0" : "left-0")}
    />
  );
  const panelClass = (side: "left" | "right") =>
    cn(
      "bg-surface relative flex min-h-0 max-w-full shrink-0 flex-col",
      !docked &&
        cn(
          "shadow-float absolute inset-y-0",
          side === "left" ? "left-0" : "right-0",
          front === side ? "z-30" : "z-20"
        )
    );

  return (
    <div className="flex h-full min-h-0 flex-col px-4 pt-1 pb-4">
      <div
        ref={root}
        className="bg-surface shadow-card rounded-tau-lg relative isolate flex min-h-0 flex-1 overflow-hidden"
      >
        {error ? (
          <p role="alert" className="m-auto p-4">
            {error.message}
          </p>
        ) : loading || !entries ? (
          <Loading />
        ) : (
          <>
            <section
              className={cn(panelClass("left"), !libraryOpen && "hidden")}
              style={panelStyle("left")}
            >
              {resizeHandle("left")}
              <div className="flex h-10 shrink-0 items-center justify-between px-3">
                <span className="text-tau-meta font-medium">{t("study.library")}</span>
                <IconButton title={t("study.close")} onClick={() => setLibraryOpen(false)}>
                  <X size={14} />
                </IconButton>
              </div>
              <Library
                entries={entries}
                selected={selected}
                comparison={compare?.id ?? null}
                canCompare={canCompare}
                onSelect={id => void select(id)}
                onCompare={openCompare}
              />
            </section>
            {paper ? (
              <PrimaryReadingPane
                key={paper.id}
                pdf={paper.raw}
                database={database}
                note={note}
                active={!compare || focus === "primary"}
                onFocus={() => setFocus("primary")}
                comparison={
                  compare && (
                    <CompareReader
                      key={compare.id}
                      pdf={compare.raw}
                      active={focus === "compare"}
                      onFocus={() => setFocus("compare")}
                      onClose={closeCompare}
                    />
                  )
                }
                tool={tool}
                showTool={showTool}
                toolWidth={panelStyle("right").width}
                toolClass={panelClass("right")}
                resizeHandle={resizeHandle("right")}
                skill={skill}
                promptOpen={promptId === paper.id}
                closePrompt={() => setPromptId(null)}
                disableAutoPrompt={() => disableAutoPrompt(false)}
              />
            ) : (
              <p className="text-tau-meta text-ink-3 m-auto p-4">{t("study.pick")}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function PrimaryReadingPane({
  pdf,
  database,
  note,
  active,
  onFocus,
  comparison,
  tool,
  showTool,
  toolWidth,
  toolClass,
  resizeHandle,
  skill,
  promptOpen,
  closePrompt,
  disableAutoPrompt,
}: {
  pdf: Pdf;
  database: string;
  note: React.RefObject<NoteActions | null>;
  active: boolean;
  onFocus(): void;
  comparison?: ReactNode;
  tool: Tool | null;
  showTool(tool: Tool | null): void;
  toolWidth: number;
  toolClass: string;
  resizeHandle: ReactNode;
  skill: Skill | null;
  promptOpen: boolean;
  closePrompt(): void;
  disableAutoPrompt(): void;
}) {
  const { t } = usePdfI18n();
  const { title, reader, pageChatContext, jumpToPage, jumpToAnnotation } = usePdfReaderWorkspace(
    pdf,
    PAGE_KEY
  );
  useActivePageChatContext(pageChatContext, active);
  const [sending, setSending] = useState(false);
  const send = async (text: string, skillFolderName?: string) => {
    if (sending) return;
    onFocus();
    setSending(true);
    try {
      if (!(await sendReadingPrompt(pageChatContext, text, skillFolderName)))
        toast.error(t("study.sendFailed"));
    } catch {
      toast.error(t("study.sendFailed"));
    } finally {
      setSending(false);
    }
  };
  const append = (text: string) => {
    showTool("notes");
    void note.current?.append(text).catch(error => toast.error(String(error)));
  };
  const label = (key: Tool) => t(key === "margin" ? "note.margin" : `study.${key}`);
  const jump = (page: number, annotationId?: number) => {
    onFocus();
    if (annotationId !== undefined) jumpToAnnotation(annotationId);
    else jumpToPage(page);
  };
  return (
    <>
      <div
        className="flex min-h-0 min-w-0 flex-1"
        onPointerDownCapture={onFocus}
        onFocusCapture={onFocus}
      >
        <PdfReaderView {...reader} embedded={EMBEDDED_READER} leftToggleInHud keysActive={active} />
      </div>
      {comparison}
      <section className={cn(toolClass, !tool && "hidden")} style={{ width: toolWidth }}>
        {resizeHandle}
        <div className="flex h-10 shrink-0 items-center justify-between px-3">
          <Menu
            trigger={
              <Button icon={BookOpen} size="sm">
                {label(tool ?? "notes")} ▾
              </Button>
            }
          >
            {tools.map(key => (
              <Menu.Item key={key} onSelect={() => showTool(key)}>
                {label(key)}
              </Menu.Item>
            ))}
          </Menu>
          <IconButton title={t("study.close")} onClick={() => showTool(null)}>
            <X size={14} />
          </IconButton>
        </div>
        <div
          className={cn(
            FADE_SCROLL_CLASS,
            "text-tau-meta flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-3 pb-4"
          )}
        >
          <div className={tool !== "notes" ? "hidden" : undefined}>
            <ReadingNotes ref={note} pdf={pdf} database={database} />
          </div>
          {tool === "questions" ? (
            <Questions
              ask={text => void send(text)}
              note={text => append(`## ${text}`)}
              sending={sending}
            />
          ) : (
            tool &&
            tool !== "notes" && (
              <StudyTools tool={tool} pdfId={pdf.id} actions={{ jump }} append={append} />
            )
          )}
        </div>
      </section>
      <GuidedReadingDialog
        open={promptOpen && !!skill}
        paperTitle={title}
        skillName={skill?.name ?? ""}
        onConfirm={() => {
          if (skill) void send(buildGuidedReadingPrompt(title), skill.folderName);
          closePrompt();
        }}
        onDismiss={closePrompt}
        onDisableAutoPrompt={disableAutoPrompt}
      />
    </>
  );
}

function CompareReader({
  pdf,
  active,
  onFocus,
  onClose,
}: {
  pdf: Pdf;
  active: boolean;
  onFocus(): void;
  onClose(): void;
}) {
  const { t } = usePdfI18n();
  const { title, reader, pageChatContext } = usePdfReaderWorkspace(pdf, PAGE_KEY);
  useActivePageChatContext(pageChatContext, active);
  return (
    <section
      className="border-line relative flex min-h-0 min-w-0 flex-1 flex-col border-l"
      onPointerDownCapture={onFocus}
      onFocusCapture={onFocus}
    >
      <header className="text-tau-meta flex h-8 shrink-0 items-center justify-between gap-1 px-2">
        <span className="truncate" title={title}>
          {title}
        </span>
        <IconButton title={t("study.closeCompare")} onClick={onClose}>
          <X size={14} />
        </IconButton>
      </header>
      <div className="flex min-h-0 min-w-0 flex-1">
        <PdfReaderView {...reader} embedded={EMBEDDED_READER} leftToggleInHud keysActive={active} />
      </div>
    </section>
  );
}
