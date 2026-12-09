import { notebookTranslator, useNotebookI18n } from "@/features/vibe-learning/i18n";
/**
 * Vibe Learning 项目页（「学习台」）：一整张纸——
 * 左 = 纸内目录（资料 + 产物，开关在面包屑），中 = 阅读区（资料可与产物并排），右 = 对话。
 * 什么都没打开时对话占满中间；打开后对话退到右栏继续问。对话面板始终挂载在同一位置，
 * 切换布局不打断进行中的回答。上次打开的条目按项目记住。
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CircleHelp, Loader2, RotateCcw, X } from "lucide-react";
import { useLocalStorageState, useMemoizedFn } from "ahooks";
import { DOCK_CHAT_MIN, clampDockChatWidth, useDockResize } from "@/hooks/useDockResize";
import { IconButton, Segmented, cn, toast } from "@tau/ui";
import useSettingStore from "@/stores/useSettingStore";
import useDatabaseConnected from "@/hooks/useDatabaseConnected";
import { ResizableAndHideableSidebar as ResizeableAndHideableSidebar } from "@tau/ui";
import { FadeScroll } from "@tau/ui";
import {
  useNotebookPluginOutputs,
  useNotebookUpdates,
  useRecordVibeLearningOpen,
  useVLNotes,
  useVLResources,
  useVibeLearningDetail,
} from "../../queries";
import type { VLNote, VLResource, VLResourceStatus } from "@/types/vibe-learning";
import { NotebookWorkspaceProvider } from "./NotebookWorkspaceContext";

import ChatPanel, { type ActiveReadingContext, type NotebookChatQuote } from "./ChatPanel";
import useChatSessionStore from "@/stores/useChatSessionStore";
import AddResourceModal, { type AddResourceTab } from "./AddResourceModal";
import GenerationHost, { type GenerationHostRef, type TaskStarted } from "./generate";
import type { GenerateAppKey } from "./appMeta";
import { ResourceGroup, type ResourceGroupRef } from "./tree/ResourceGroup";
import { SourceRow } from "./tree/SourceRow";
import { OutputGroup, type OutputGroupRef } from "./tree/OutputGroup";
import { TaskStage } from "./stage/TaskStage";
import { useNoteTask, usePluginOutputTask, useVLTaskStore } from "./tasks/store";
import { ResourceStage } from "./stage/ResourceStage";
import { appendExcerptToNotebookNote, type ReadingExcerptHandler } from "./stage/readingExcerpt";
import type { CitationJumpRequest } from "./stage/MarkdownReader";
import NoteEditorView from "./stage/NoteEditorView";
import { PluginOutputStage } from "./stage/PluginOutputStage";
import { isElectron } from "@/electron";
import { canOpenInStage, isInlineMediaType, openResourceExternally } from "./resourceKinds";
import type { PdfStageLiveStatus } from "./stage/viewers/PdfResourceViewer";
import { isMaterialActionActive } from "@/services/material-action-scope";
import { canUseNativePdfStage } from "./stage/viewers/pdfResourceBridge";
import { useNotebookChatScope } from "./useNotebookChatScope";
import { useResourceCards } from "./useResourceCards";
import { NotebookSearchDialog } from "./search/NotebookSearchDialog";
import type { VLCitationTarget } from "@/utils/vlCitation";
import type { SuspendedQuizInfo } from "./generate/apps/quizCitations";
import { notebookNumber } from "@/features/vibe-learning/i18n";
const t = notebookTranslator.t;

type Opened =
  | { kind: "resource"; id: number }
  | { kind: "note"; id: number }
  | { kind: "new-note" }
  /** 插件产物（插件实体 ID） */
  | { kind: "plugin-output"; id: number }
  /** 测验集的生成过程（笔记类任务跟着笔记走） */
  | { kind: "task"; id: string };

// oxlint-disable-next-line react/only-export-components -- Shared with the detail shell.
export const NOTEBOOK_READER_MIN = 360;
// oxlint-disable-next-line react/only-export-components -- Keep both reader minimums together.
export const PAIRED_READER_MIN = 2 * NOTEBOOK_READER_MIN + 1;

interface VibeLearningViewProps {
  sheetWidth: number;
  onReaderMinChange: (width: number) => void;
  tree: {
    width: number;
    open: boolean;
    overlay: boolean;
    resize(width: number): void;
    dismiss(): void;
  };
  projectId: number;
  requestedChatId?: string;
  mediaRequest?: string;
  requestedResourceId?: number;
  onResourceOpened?: () => void;
  onChatOpened?: () => void;
}

const VibeLearningView = memo((props: VibeLearningViewProps) => {
  useNotebookI18n();
  const {
    projectId,
    requestedChatId,
    onChatOpened,
    requestedResourceId,
    onResourceOpened,
    mediaRequest,
    sheetWidth,
    onReaderMinChange,
    tree,
  } = props;
  const mainDbName = useSettingStore(state => state.setting.database.active);

  const { project, loading: projectLoading } = useVibeLearningDetail(projectId);
  const {
    resources,
    loading: resourcesLoading,
    refresh: refreshResources,
  } = useVLResources(projectId);
  const { notes, loading: notesLoading, refresh: refreshNotes } = useVLNotes(projectId);
  const loading = projectLoading || resourcesLoading || notesLoading;
  const [addTab, setAddTab] = useState<AddResourceTab | null>(null);
  /** 新建笔记保存后拿到的实体（列表刷新前也能继续编辑同一篇） */
  const [draftNote, setDraftNote] = useState<VLNote | null>(null);
  /** 每次显式打开（或需要强制重载）+1：阅读区据此重挂；新建笔记首存不变，编辑不中断 */
  const [stageKey, setStageKey] = useState(0);
  /** 笔记的「生成过程 / 产物」切换；null = 跟随任务状态（进行中看过程，完成看产物） */
  const [traceView, setTraceView] = useState<boolean | null>(null);
  /** 引用跳转定位目标 + 跨资料跳转的返回回执 + 阅读区划词引用 */
  const [citationJump, setCitationJump] = useState<CitationJumpRequest | null>(null);
  const [jumpReturnFrom, setJumpReturnFrom] = useState<{
    opened: Opened | null;
    title: string;
  } | null>(null);
  const citationSeq = useRef(0);
  const [chatQuote, setChatQuote] = useState<NotebookChatQuote | null>(null);
  const [suspendedQuiz, setSuspendedQuiz] = useState<SuspendedQuizInfo | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const [pinnedId, setPinnedId] = useLocalStorageState<number | null>(
    `vibe-learning-pinned-resource-${projectId}`,
    { defaultValue: null }
  );
  const [compactPane, setCompactPane] = useState<"resource" | "product">("product");
  const [chatWidth, setChatWidth] = useLocalStorageState("vibe-learning-chat-width", {
    defaultValue: DOCK_CHAT_MIN,
  });
  // 旧版本存下的宽度可能低于新下限，读出时统一夹紧
  const dockWidth = clampDockChatWidth(chatWidth ?? DOCK_CHAT_MIN);
  const [preferredChatOpen, setPreferredChatOpen] = useLocalStorageState(
    "vibe-learning-chat-open",
    {
      defaultValue: true,
    }
  );
  const [opened, setOpened] = useLocalStorageState<Opened | null>(
    `vibe-learning-opened-${mainDbName}-${projectId}`,
    { defaultValue: null }
  );
  const [pdfReading, setPdfReading] = useState<{
    resourceId: number;
    status: PdfStageLiveStatus;
  } | null>(null);
  const [preferredExcerptNoteId, setPreferredExcerptNoteId] = useLocalStorageState<number | null>(
    `vibe-learning-excerpt-note-${mainDbName}-${projectId}`,
    { defaultValue: null }
  );
  const openedId = opened && "id" in opened ? opened.id : null;
  // 列表的「最近打开」：资料 / 笔记记为上次看到的条目，生成任务与新建笔记只刷新打开时间
  useRecordVibeLearningOpen(
    projectId,
    opened?.kind === "resource" || opened?.kind === "note" ? opened : undefined,
    !loading
  );

  const generationRef = useRef<GenerationHostRef>(null);
  const resourceGroupRef = useRef<ResourceGroupRef>(null);
  const outputRef = useRef<OutputGroupRef>(null);
  const chatScope = useNotebookChatScope(mainDbName, projectId, resources);
  const isDbConnected = useDatabaseConnected();
  const readyIdsKey = useMemo(
    () =>
      chatScope.readyResources
        .map(r => r.id)
        .sort((a, b) => a - b)
        .join(","),
    [chatScope.readyResources]
  );
  const { cards: resourceCardMap, status: resourceCardsStatus } = useResourceCards(
    mainDbName,
    projectId,
    readyIdsKey,
    isDbConnected
  );

  useNotebookUpdates(projectId, refreshResources);

  // 打开中的条目解析为实体；已被删掉的条目视为未打开
  const openedResource = useMemo(
    () => (opened?.kind === "resource" ? (resources.find(r => r.id === opened.id) ?? null) : null),
    [opened, resources]
  );
  const listNote =
    opened?.kind === "note"
      ? (notes.find(n => n.id === opened.id) ?? (draftNote?.id === opened.id ? draftNote : null))
      : null;
  // 编辑器只在换了一篇或强制重载时拿到新对象：列表刷新（改标题、别处生成完成）不打断正在编辑的内容
  const stableNoteRef = useRef<{ key: string; note: VLNote | null }>({ key: "", note: null });
  const noteKey = `${listNote?.id ?? ""}:${stageKey}`;
  if (stableNoteRef.current.key !== noteKey)
    stableNoteRef.current = { key: noteKey, note: listNote };
  const openedNote = stableNoteRef.current.note;
  const productVersion = useVLTaskStore(s => s.productVersion[projectId] ?? 0);
  const { outputs: pluginOutputs, ready: pluginOutputsReady } = useNotebookPluginOutputs(
    mainDbName,
    projectId,
    productVersion
  );
  const openedPluginOutput =
    opened?.kind === "plugin-output" ? (pluginOutputs.find(e => e.id === opened.id) ?? null) : null;
  const pluginTask = usePluginOutputTask(opened?.kind === "plugin-output" ? opened.id : null);
  const noteTask = useNoteTask(opened?.kind === "note" ? opened.id : null) ?? pluginTask;
  const openedTask = useVLTaskStore(s =>
    opened?.kind === "task" ? s.tasks[opened.id] : undefined
  );
  const showTrace = !!noteTask && (traceView ?? noteTask.status !== "succeeded");
  const hasOpenedStage =
    !loading &&
    (opened?.kind === "new-note" ||
      openedResource !== null ||
      openedNote !== null ||
      openedPluginOutput !== null ||
      (pluginTask !== undefined && pluginTask.status !== "succeeded") ||
      !!openedTask);

  const pinnedResource = resources.find(r => r.id === pinnedId && canOpenInStage(r));
  // 资料之间单开：目录打开另一份音视频时，不保留隐藏的播放器或字幕监听。
  const readerResource = (hasOpenedStage && openedResource) || pinnedResource;
  const readerResourceId = readerResource?.id;
  const handlePdfStatusChange = useCallback(
    (status: PdfStageLiveStatus | null) => {
      setPdfReading(
        status && readerResourceId !== undefined ? { resourceId: readerResourceId, status } : null
      );
    },
    [readerResourceId]
  );
  const hasProduct = hasOpenedStage && !openedResource;
  const paired = !!pinnedResource && hasProduct;
  const hasStage = hasOpenedStage || !!readerResource;
  const readerMin = paired ? PAIRED_READER_MIN : NOTEBOOK_READER_MIN;
  const compact = paired && sheetWidth < readerMin;
  const showResource = !compact || compactPane === "resource";
  const showProduct = !compact || compactPane === "product";
  useLayoutEffect(() => onReaderMinChange(readerMin), [onReaderMinChange, readerMin]);
  const dockedTreeWidth = tree.open && !tree.overlay ? tree.width : 0;
  const canDockChat = sheetWidth >= dockedTreeWidth + readerMin + dockWidth;
  const [overlayChatOpen, setOverlayChatOpen] = useState(false);
  useEffect(() => {
    if (canDockChat) setOverlayChatOpen(false);
  }, [canDockChat]);
  const chatOpen = canDockChat ? !!preferredChatOpen : overlayChatOpen;
  useEffect(() => {
    if (!requestedChatId) return;
    useChatSessionStore
      .getState()
      .setCurrent({ scope: "vibe-learning-chat", domainRef: String(projectId) }, requestedChatId);
    setPreferredChatOpen(true);
    setOverlayChatOpen(!canDockChat);
    onChatOpened?.();
  }, [requestedChatId, projectId, onChatOpened, setPreferredChatOpen, canDockChat]);
  const startDockResize = useDockResize(dockWidth, width => {
    setChatWidth(Math.min(width, sheetWidth - dockedTreeWidth - readerMin));
  });
  useEffect(() => {
    if (
      !loading &&
      project?.id === projectId &&
      pinnedId != null &&
      !resources.some(r => r.id === pinnedId)
    )
      setPinnedId(null);
  }, [loading, project, projectId, pinnedId, resources, setPinnedId]);

  // 后台任务建产物 / 落库后刷新列表（离开页面期间完成的，回来时也会拉到最新）
  useEffect(() => {
    if (productVersion === 0) return;
    void refreshNotes();
  }, [productVersion, projectId, refreshNotes]);

  // 正在看的笔记任务从进行中结束：拉最新标题后重挂阅读区，切到产物
  const noteTaskStatus = noteTask?.status;
  const prevNoteTaskStatus = useRef(noteTaskStatus);
  useEffect(() => {
    const prev = prevNoteTaskStatus.current;
    prevNoteTaskStatus.current = noteTaskStatus;
    if (prev !== "running" || !noteTaskStatus || noteTaskStatus === "running") return;
    void refreshNotes().then(() => setStageKey(k => k + 1));
  }, [noteTaskStatus, refreshNotes]);

  // 加载完成后，记住的条目已不存在则清掉
  useEffect(() => {
    if (opened?.kind === "plugin-output" && !pluginOutputsReady) return;
    if (!loading && opened && opened.kind !== "new-note" && !hasOpenedStage) setOpened(null);
  }, [loading, opened, hasOpenedStage, pluginOutputsReady, setOpened]);

  const dismissOverlays = useMemoizedFn(() => {
    tree.dismiss();
    setOverlayChatOpen(false);
  });

  const openStage = useMemoizedFn((next: Opened | null) => {
    dismissOverlays();
    setCompactPane(next?.kind === "resource" ? "resource" : "product");
    setStageKey(k => k + 1);
    setTraceView(null);
    setCitationJump(null);
    setJumpReturnFrom(null);
    setOpened(next);
  });

  const handleCitationClick = useMemoizedFn((target: VLCitationTarget) => {
    if (
      target.databaseName?.replace(/\.db$/, "") !== mainDbName.replace(/\.db$/, "") ||
      target.projectId !== projectId
    ) {
      toast.warning(t("citation.scopeMismatch"));
      return;
    }
    const resource = resources.find(r => r.id === target.resourceId);
    if (!resource) {
      toast.info(t("citation.missing"));
      return;
    }
    if (!canOpenInStage(resource)) {
      toast.info(t("citation.external"));
      void openResourceExternally(resource);
      return;
    }
    if (
      !resource.markdownPath &&
      !isInlineMediaType(resource.resourceType) &&
      !canUseNativePdfStage(resource, isElectron) &&
      resource.sourceType !== "note"
    ) {
      toast.info(t("citation.unavailable"));
      return;
    }
    dismissOverlays();
    if (resource.id === readerResource?.id) {
      if (compact) setCompactPane("resource");
    } else {
      const returnTitle =
        openedResource?.name ??
        (openedNote ? openedNote.title || t("common.untitledNote") : undefined) ??
        (hasProduct ? t("stage.product") : readerResource?.name);
      setJumpReturnFrom(
        returnTitle
          ? { opened: hasOpenedStage ? (opened ?? null) : null, title: returnTitle }
          : null
      );
      setStageKey(k => k + 1);
      setTraceView(null);
      setOpened({ kind: "resource", id: resource.id });
    }
    setCitationJump({ ...target, seq: ++citationSeq.current });
  });

  useEffect(() => {
    setChatQuote(null);
  }, [mainDbName, projectId, opened?.kind, openedId, readerResource?.id]);

  useEffect(() => {
    setSuspendedQuiz(null);
    setSearchOpen(false);
    outputRef.current?.endQuiz();
  }, [mainDbName, projectId]);

  // Notebook 页内 ⌘⇧F / Ctrl+Shift+F 唤起跨资料检索（隐藏于 Activity 时自动解绑）
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "f") return;
      if (resources.length === 0) return;
      if (document.querySelector('[aria-modal="true"][data-state="open"]')) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [resources.length]);

  const handleAskQuote = useMemoizedFn((quote: NotebookChatQuote) => {
    setChatQuote(quote);
    if (canDockChat) setPreferredChatOpen(true);
    else setOverlayChatOpen(true);
  });

  const handleExcerptQuote = useMemoizedFn<ReadingExcerptHandler>(
    async (excerpt, target, scope) => {
      try {
        const result = await appendExcerptToNotebookNote({
          mainDbName,
          projectId,
          notes,
          target,
          preferredNoteId: preferredExcerptNoteId ?? null,
          defaultTitle: t("excerpt.defaultNoteTitle"),
          excerpt,
          scope,
        });
        if (scope && !isMaterialActionActive(scope)) return false;
        setPreferredExcerptNoteId(result.note.id);
        setDraftNote(result.note);
        void refreshNotes();
        toast.success(t("excerpt.savedToast", { title: result.note.title }), {
          action: {
            label: t("excerpt.openNote"),
            onClick: () => openStage({ kind: "note", id: result.note.id }),
          },
        });
        return true;
      } catch (error) {
        if (scope && !isMaterialActionActive(scope)) return false;
        console.error("Failed to save reading excerpt:", error);
        toast.error(t("excerpt.saveFailed"));
        return false;
      }
    }
  );

  const handleResumeQuiz = useMemoizedFn(() => {
    setSuspendedQuiz(null);
  });

  const handleDismissSuspendedQuiz = useMemoizedFn(() => {
    setSuspendedQuiz(null);
    outputRef.current?.endQuiz();
  });

  const togglePinned = useMemoizedFn((resource: VLResource) => {
    dismissOverlays();
    if (pinnedId === resource.id) {
      setPinnedId(null);
      if (!openedResource) setCitationJump(null);
      return;
    }
    if (!canOpenInStage(resource)) return;
    if (opened?.kind === "resource" && opened.id !== resource.id) openStage(null);
    if (readerResource?.id !== resource.id) setCitationJump(null);
    setPinnedId(resource.id);
    setCompactPane(sheetWidth < PAIRED_READER_MIN ? "resource" : "product");
  });

  const handledResourceRequest = useRef<{ id: number; mediaRequest?: string } | null>(null);
  const handleResourceRequest = useMemoizedFn((id: number) => {
    const resource = resources.find(item => item.id === id);
    if (resource && mediaRequest && hasProduct && canOpenInStage(resource)) {
      dismissOverlays();
      if (readerResource?.id !== id) setCitationJump(null);
      setPinnedId(id);
      setCompactPane("resource");
    } else if (resource) {
      openStage({ kind: "resource", id });
    }
    onResourceOpened?.();
  });
  useEffect(() => {
    if (requestedResourceId === undefined) {
      handledResourceRequest.current = null;
      return;
    }
    if (loading) return;
    const previous = handledResourceRequest.current;
    if (previous?.id === requestedResourceId && previous.mediaRequest === mediaRequest) return;
    handledResourceRequest.current = { id: requestedResourceId, mediaRequest };
    handleResourceRequest(requestedResourceId);
  }, [loading, requestedResourceId, mediaRequest, handleResourceRequest]);

  const openResource = useMemoizedFn((resource: VLResource, status?: VLResourceStatus) => {
    if (paired && resource.id === pinnedId) {
      dismissOverlays();
      setCompactPane("resource");
    } else if (status === "failed" || canOpenInStage(resource))
      openStage({ kind: "resource", id: resource.id });
    else void openResourceExternally(resource); // 尚未转换出文本的文档：交给系统默认程序
  });

  const openNote = useMemoizedFn((note: VLNote) => openStage({ kind: "note", id: note.id }));

  // 任务启动：弹窗已关，阅读区直接看它的生成过程
  const handleTaskStarted = useMemoizedFn((started: TaskStarted) => {
    if (started.note) {
      setDraftNote(started.note);
      openStage({ kind: "note", id: started.note.id });
    } else if (started.pluginEntityId !== undefined) {
      openStage({ kind: "plugin-output", id: started.pluginEntityId });
    } else {
      openStage({ kind: "task", id: started.taskId });
    }
  });

  // 对话里的产物卡片请求打开：笔记不在列表里（刚建、列表还没刷新）先拉一次
  const openRequest = useVLTaskStore(s =>
    s.openRequest?.projectId === projectId &&
    (s.openRequest.target.kind !== "citation" ||
      s.openRequest.target.citation.databaseName?.replace(/\.db$/, "") ===
        mainDbName.replace(/\.db$/, ""))
      ? s.openRequest
      : null
  );
  const handledOpenSeq = useRef(
    openRequest?.target.kind === "citation" ? 0 : (openRequest?.seq ?? 0)
  );
  useEffect(() => {
    if (loading || !openRequest || openRequest.seq === handledOpenSeq.current) return;
    handledOpenSeq.current = openRequest.seq;
    const { target } = openRequest;
    if (target.kind === "task") openStage({ kind: "task", id: target.id });
    else if (target.kind === "plugin-output") openStage({ kind: "plugin-output", id: target.id });
    else if (target.kind === "quiz") outputRef.current?.startQuiz(target.id);
    else if (target.kind === "citation") {
      useVLTaskStore.getState().consumeOpenRequest(openRequest.seq);
      handleCitationClick(target.citation);
    } else if (notes.some(n => n.id === target.id)) openStage({ kind: "note", id: target.id });
    else void refreshNotes().then(() => openStage({ kind: "note", id: target.id }));
  }, [loading, openRequest, notes, openStage, refreshNotes, handleCitationClick]);

  const openOrganizedNote = useMemoizedFn(async () => {
    const id = openedTask?.kind === "organize" ? openedTask.noteId : undefined;
    if (id === undefined) return;
    await refreshNotes();
    openStage({ kind: "note", id });
  });

  useEffect(() => {
    if (
      openedTask?.kind === "organize" &&
      openedTask.status === "succeeded" &&
      openedTask.noteId !== undefined &&
      notes.some(note => note.id === openedTask.noteId)
    ) {
      openStage({ kind: "note", id: openedTask.noteId });
    }
  }, [openedTask, notes, openStage]);

  const closeStage = useMemoizedFn(() => {
    setOpened(null);
    setCitationJump(null);
    setJumpReturnFrom(null);
    void refreshNotes();
  });

  const generate = useMemoizedFn((key: GenerateAppKey, resourceId?: number) =>
    generationRef.current?.open(key, resourceId)
  );
  const generateOutput = useMemoizedFn(
    (output: Parameters<GenerationHostRef["openOutput"]>[0], resourceId?: number) =>
      generationRef.current?.openOutput(output, resourceId)
  );
  const editPPT = useMemoizedFn((note: VLNote) => generationRef.current?.editPPT(note));
  const editReport = useMemoizedFn((note: VLNote) => generationRef.current?.editReport(note));
  const openUpgrade = useMemoizedFn((mode?: "missing" | "cards-only" | "all") =>
    resourceGroupRef.current?.openUpgrade(mode)
  );
  const openSearch = useMemoizedFn(() => setSearchOpen(true));
  const toggleChat = useMemoizedFn(() => {
    if (canDockChat) setPreferredChatOpen(prev => !prev);
    else setOverlayChatOpen(prev => !prev);
  });

  const workspaceValue = useMemo(
    () =>
      project
        ? {
            projectId,
            mainDbName,
            project,
            resources,
            notes,
            scope: chatScope,
            chatOpen: !!chatOpen,
            toggleChat,
            closeStage,
            refreshResources,
            refreshNotes,
            onCitationClick: handleCitationClick,
            onAskQuote: handleAskQuote,
            generate,
            generateOutput,
            editPPT,
            editReport,
            openUpgrade,
            openSearch,
          }
        : null,
    [
      projectId,
      mainDbName,
      project,
      resources,
      notes,
      chatScope,
      chatOpen,
      toggleChat,
      closeStage,
      refreshResources,
      refreshNotes,
      handleCitationClick,
      handleAskQuote,
      generate,
      generateOutput,
      editPPT,
      editReport,
      openUpgrade,
      openSearch,
    ]
  );

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <Loader2 className="text-ink-3 size-5 animate-spin" strokeWidth={1.75} />
      </div>
    );
  }

  if (!project || !workspaceValue) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <div className="bg-surface shadow-card rounded-tau-lg px-8 py-6 text-center">
          <p className="text-ink-2 text-[14px]">{t("nav.projectMissing")}</p>
        </div>
      </div>
    );
  }

  const dockChat = hasStage && canDockChat;
  const activeResource = showResource && (!openedNote || !showProduct) ? readerResource : null;
  const activePdfStatus = pdfReading?.resourceId === activeResource?.id ? pdfReading?.status : null;
  const activeReading: ActiveReadingContext | null = activeResource
    ? {
        kind: "resource",
        id: activeResource.id,
        title: activeResource.name,
        resourceType: activeResource.resourceType,
        ...(activePdfStatus
          ? {
              currentPage: activePdfStatus.currentPage,
              totalPages: activePdfStatus.totalPages,
              pdfAnnotationCount: activePdfStatus.annotationCount,
              pdfAnnotationsBlock: activePdfStatus.annotationsBlock,
            }
          : {}),
      }
    : openedNote
      ? {
          kind: "note",
          id: openedNote.id,
          title: openedNote.title || t("common.untitledNote"),
        }
      : null;

  return (
    <NotebookWorkspaceProvider value={workspaceValue}>
      <>
        <div className="bg-surface shadow-card rounded-tau-lg relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {suspendedQuiz && (
            <div className="border-line-2 bg-accent-soft/45 text-tau-micro text-ink-1 flex shrink-0 items-center gap-2 border-b px-4 py-1.5">
              <CircleHelp className="text-accent-text size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="min-w-0 truncate font-medium">
                {suspendedQuiz.step === "result"
                  ? t("quiz.suspendedResultBanner", { name: suspendedQuiz.quizSetName })
                  : t("quiz.suspendedBanner", {
                      name: suspendedQuiz.quizSetName,
                      current: notebookNumber(suspendedQuiz.current),
                      total: notebookNumber(suspendedQuiz.total),
                    })}
              </span>
              <span className="flex-1" />
              <button
                type="button"
                onClick={handleResumeQuiz}
                className="bg-surface border-line-1 text-accent-text hover:bg-accent-soft ease-tau-out inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-[6px] border px-2 font-medium transition-colors duration-[140ms]"
              >
                <RotateCcw className="size-3" strokeWidth={1.75} />
                {t("quiz.resume")}
              </button>
              <IconButton
                aria-label={t("quiz.dismissSuspended")}
                title={t("quiz.dismissSuspended")}
                onClick={handleDismissSuspendedQuiz}
                className="size-5 shrink-0"
              >
                <X className="size-3" strokeWidth={1.75} />
              </IconButton>
            </div>
          )}
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {/* 左：纸内目录 */}
            <ResizeableAndHideableSidebar
              width={tree.width}
              onWidthChange={width => {
                if (!tree.overlay && width !== tree.width) tree.resize(width);
              }}
              open={tree.open}
              sidebarPosition="left"
              minWidth={tree.overlay && sheetWidth > 0 ? Math.min(220, sheetWidth) : 220}
              maxWidth={
                tree.overlay
                  ? Math.min(420, sheetWidth || 420)
                  : Math.min(420, sheetWidth - readerMin)
              }
              disableResize={!tree.open || tree.overlay}
              showDivider
              className={cn(
                "h-full shrink-0",
                tree.overlay && "bg-surface shadow-float absolute inset-y-0 left-0 z-30 max-w-full",
                !tree.open && "invisible"
              )}
            >
              <FadeScroll className="h-full py-3 pr-1 pl-2.5">
                <SourceRow projectId={projectId} />
                <ResourceGroup
                  ref={resourceGroupRef}
                  projectId={projectId}
                  mainDbName={mainDbName}
                  resources={resources}
                  cardMap={resourceCardMap}
                  activeResourceId={readerResource?.id ?? null}
                  pinnedResourceId={pinnedId ?? null}
                  onTogglePinned={togglePinned}
                  scope={chatScope}
                  onOpen={openResource}
                  onAdd={tab => setAddTab(tab ?? "file")}
                  onOpenSearch={() => setSearchOpen(true)}
                  onResourcesChange={refreshResources}
                  onDeleted={id => {
                    if (opened?.kind === "resource" && opened.id === id) closeStage();
                    if (pinnedId === id) setPinnedId(null);
                  }}
                />
                <div className="h-3" />
                <OutputGroup
                  projectId={projectId}
                  mainDbName={mainDbName}
                  notebookTitle={project.title}
                  notes={notes}
                  resources={resources}
                  hasResources={resources.length > 0}
                  activeNoteId={openedNote?.id ?? null}
                  onOpenNote={openNote}
                  onCreateNote={() => {
                    setDraftNote(null);
                    openStage({ kind: "new-note" });
                  }}
                  onGenerate={key => generate(key)}
                  pluginOutputs={pluginOutputs}
                  activePluginOutputId={openedPluginOutput?.id ?? null}
                  onOpenPluginOutput={entity => openStage({ kind: "plugin-output", id: entity.id })}
                  onGenerateOutput={output => generationRef.current?.openOutput(output)}
                  onPluginOutputDeleted={id =>
                    opened?.kind === "plugin-output" && opened.id === id && setOpened(null)
                  }
                  onEditPPT={note => generationRef.current?.editPPT(note)}
                  onEditReport={note => generationRef.current?.editReport(note)}
                  onNotesChange={refreshNotes}
                  onNoteDeleted={id =>
                    opened?.kind === "note" && opened.id === id && setOpened(null)
                  }
                  onResourcesChange={refreshResources}
                  activeTaskId={opened?.kind === "task" ? opened.id : null}
                  onOpenTask={id => openStage({ kind: "task", id })}
                  quizSuspended={suspendedQuiz !== null}
                  onSuspendQuiz={setSuspendedQuiz}
                  onResumeQuiz={handleResumeQuiz}
                  onLocateQuizCitation={handleCitationClick}
                  onAskAiFromQuiz={handleAskQuote}
                  ref={outputRef}
                />
              </FadeScroll>
            </ResizeableAndHideableSidebar>

            {/* 中：阅读区 */}
            {hasStage && (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {compact && (
                  <Segmented
                    label={t("stage.switchPane")}
                    value={compactPane}
                    onValueChange={setCompactPane}
                    className="mt-2 ml-3 shrink-0"
                  >
                    <Segmented.Item value="resource" label={t("stage.pinnedResource")} />
                    <Segmented.Item value="product" label={t("stage.product")} />
                  </Segmented>
                )}
                <div className="flex min-h-0 min-w-0 flex-1">
                  {readerResource && (
                    <div hidden={!showResource} className="min-w-0 flex-1 overflow-hidden">
                      <ResourceStage
                        key={readerResource.id}
                        resources={resources}
                        resource={readerResource}
                        projectId={projectId}
                        mainDbName={mainDbName}
                        visible={showResource}
                        pinned={readerResource.id === pinnedId}
                        onTogglePinned={() => togglePinned(readerResource)}
                        chatOpen={chatOpen}
                        onToggleChat={!hasProduct || !showProduct ? toggleChat : undefined}
                        onClose={() => {
                          if (readerResource.id === pinnedId) setPinnedId(null);
                          if (openedResource) closeStage();
                        }}
                        onGenerate={generate}
                        onGenerateOutput={(output, resourceId) =>
                          generationRef.current?.openOutput(output, resourceId)
                        }
                        jumpTarget={
                          citationJump?.resourceId === readerResource.id ? citationJump : null
                        }
                        returnNotice={
                          jumpReturnFrom
                            ? {
                                title: jumpReturnFrom.title,
                                onReturn: () => openStage(jumpReturnFrom.opened),
                                onDismiss: () => setJumpReturnFrom(null),
                              }
                            : null
                        }
                        onAskQuote={handleAskQuote}
                        notes={notes}
                        preferredExcerptNoteId={preferredExcerptNoteId ?? null}
                        onExcerptQuote={handleExcerptQuote}
                        card={resourceCardMap?.get(readerResource.id)}
                        cardsReady={resourceCardsStatus === "ready"}
                        onOpenUpgrade={() => resourceGroupRef.current?.openUpgrade("cards-only")}
                        onJumpSection={handleCitationClick}
                        onPdfStatusChange={handlePdfStatusChange}
                        onResourceLinked={refreshResources}
                      />
                    </div>
                  )}
                  {paired && !compact && <div className="bg-line-2 w-px shrink-0" />}
                  {hasProduct && (
                    <div hidden={!showProduct} className="min-w-0 flex-1 overflow-hidden">
                      {openedTask ? (
                        <TaskStage
                          onShowProduct={
                            openedTask.kind === "organize" && openedTask.noteId !== undefined
                              ? openOrganizedNote
                              : undefined
                          }
                          task={openedTask}
                          chatOpen={!!chatOpen}
                          onToggleChat={toggleChat}
                          onClose={closeStage}
                          onStartQuiz={
                            openedTask.quizSetId !== undefined
                              ? () => outputRef.current?.startQuiz(openedTask.quizSetId as number)
                              : undefined
                          }
                        />
                      ) : showTrace && noteTask ? (
                        <TaskStage
                          task={noteTask}
                          chatOpen={!!chatOpen}
                          onToggleChat={toggleChat}
                          onClose={closeStage}
                          onShowProduct={
                            openedNote || openedPluginOutput
                              ? () => {
                                  setTraceView(false);
                                  setStageKey(k => k + 1);
                                }
                              : undefined
                          }
                        />
                      ) : openedPluginOutput ? (
                        <PluginOutputStage
                          key={`s${stageKey}`}
                          entity={openedPluginOutput}
                          notebook={{ id: projectId, title: project.title }}
                          chatOpen={!!chatOpen}
                          onToggleChat={toggleChat}
                          onClose={closeStage}
                          onShowTrace={noteTask ? () => setTraceView(true) : undefined}
                        />
                      ) : (
                        <NoteEditorView
                          key={`s${stageKey}`}
                          projectId={projectId}
                          mainDbName={mainDbName}
                          note={openedNote}
                          onBack={closeStage}
                          onNoteSaved={note => {
                            setDraftNote(note);
                            setOpened({ kind: "note", id: note.id });
                            void refreshNotes();
                          }}
                          onResourcesChange={refreshResources}
                          onNoteChanged={refreshNotes}
                          chatOpen={!!chatOpen}
                          onToggleChat={toggleChat}
                          onEditPPT={note => generationRef.current?.editPPT(note)}
                          onEditReport={note => generationRef.current?.editReport(note)}
                          onShowTrace={noteTask ? () => setTraceView(true) : undefined}
                          resources={resources}
                          onCitationClick={handleCitationClick}
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 右 / 中：对话（阅读区打开时停靠右栏，可拖宽、可收起） */}
            <div
              className={cn(
                "flex min-h-0 min-w-0 flex-col",
                !hasStage
                  ? "relative flex-1"
                  : dockChat
                    ? "relative shrink-0 shadow-[inset_1px_0_0_var(--tau-line-2)]"
                    : "bg-surface shadow-float absolute inset-y-0 right-0 z-20 max-w-full",
                hasStage && !chatOpen && "hidden"
              )}
              style={hasStage ? { width: dockWidth } : undefined}
            >
              {dockChat && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t("nav.resizeChat")}
                  onPointerDown={startDockResize}
                  className="hover:bg-accent/30 absolute inset-y-0 -left-[3px] z-10 w-[6px] cursor-col-resize transition-colors"
                />
              )}
              <ChatPanel
                isVisible={!hasStage || chatOpen}
                projectId={projectId}
                mainDbName={mainDbName}
                resources={resources}
                resourceCardMap={resourceCardsStatus === "ready" ? (resourceCardMap ?? null) : null}
                scope={chatScope}
                activeReading={activeReading}
                quote={chatQuote}
                onClearQuote={() => setChatQuote(null)}
                onCitationClick={handleCitationClick}
                onAnswerSavedToNote={savedNote => {
                  setDraftNote(savedNote);
                  openStage({ kind: "note", id: savedNote.id });
                  void refreshNotes();
                }}
                title={project.title}
                desc={project.desc}
                docked={hasStage}
                onClose={hasStage && !dockChat ? toggleChat : undefined}
              />
            </div>
          </div>
        </div>

        <AddResourceModal
          open={addTab !== null}
          initialTab={addTab ?? "file"}
          projectId={projectId}
          mainDbName={mainDbName}
          onClose={() => setAddTab(null)}
          onSuccess={refreshResources}
          resources={resources}
        />
        <GenerationHost
          ref={generationRef}
          projectId={projectId}
          mainDbName={mainDbName}
          notebookTitle={project.title}
          resources={resources}
          scopedResourceIds={
            chatScope.isScoped && !chatScope.isEmptySelection
              ? chatScope.selectedResourceIds
              : undefined
          }
          onTaskStarted={handleTaskStarted}
        />
        <NotebookSearchDialog
          open={searchOpen}
          onOpenChange={setSearchOpen}
          projectId={projectId}
          mainDbName={mainDbName}
          resources={resources}
          scope={chatScope}
          onSelectHit={handleCitationClick}
        />
      </>
    </NotebookWorkspaceProvider>
  );
});

VibeLearningView.displayName = "VibeLearningView";

export default VibeLearningView;
