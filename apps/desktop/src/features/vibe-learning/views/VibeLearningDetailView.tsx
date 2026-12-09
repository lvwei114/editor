import { notebookTranslator, useNotebookI18n } from "@/features/vibe-learning/i18n";
/**
 * Notebook 详情视图（薄壳）：判存在 + 面包屑注入（左栏开关）后渲染 VibeLearningView。
 * 对齐 ProjectDetailView 的职责划分——壳层只管存在性与标题栏，工作台本体不动。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalStorageState, useMemoizedFn, useSize } from "ahooks";
import { ArrowLeft, PanelLeft } from "lucide-react";
import { usePage, usePageParams, usePageBreadcrumb } from "@/page/PageProvider";
import { Button, IconButton, Loading, Tooltip } from "@tau/ui";
import { useVibeLearningDetail } from "../queries";
import { useVibeLearningPanelStore } from "../panelStore";
import { useAppContextProvider } from "@/hooks/useAppContextProvider";
import VibeLearningView, { NOTEBOOK_READER_MIN } from "./VibeLearningView";
const t = notebookTranslator.t;

export function VibeLearningDetailView() {
  useNotebookI18n();
  const expandLabel = t("nav.expand"),
    collapseLabel = t("nav.collapse");
  const { id, chatId, resourceId, mediaRequest } = usePageParams<{
    id: number;
    chatId?: string;
    mediaRequest?: string;
    resourceId?: number;
  }>();
  const { project, loading } = useVibeLearningDetail(id);
  useAppContextProvider("notebook-detail", "Notebook 详情", () =>
    project
      ? {
          projectId: project.id,
          title: project.title,
          resourceId: resourceId ?? null,
        }
      : null
  );
  const { navigator } = usePage();
  const collapsed = useVibeLearningPanelStore(s => s.collapsed);
  const toggle = useVibeLearningPanelStore(s => s.toggle);

  const sheetRef = useRef<HTMLDivElement>(null);
  const width = useSize(sheetRef)?.width ?? 0;
  const [preferredWidth, setTreeWidth] = useLocalStorageState("vibe-learning-tree-width", {
    defaultValue: 256,
  });
  const treeWidth = Math.min(420, Math.max(220, preferredWidth ?? 256));
  const [readerMin, setReaderMin] = useState(NOTEBOOK_READER_MIN);
  const treeOverlay = width < treeWidth + readerMin;
  const [overlayOpen, setOverlayOpen] = useState(false);
  useEffect(() => {
    if (!treeOverlay) setOverlayOpen(false);
  }, [treeOverlay]);
  const treeOpen = treeOverlay ? overlayOpen : !collapsed;
  const toggleTree = useMemoizedFn(() => (treeOverlay ? setOverlayOpen(open => !open) : toggle()));

  /* 标题栏面包屑（node 须 useMemo 稳定化）：目录开关 + 项目标题。
     按钮钉在标题栏固定位置，收起/展开只换图标，不随侧栏移动 */
  const breadcrumbNode = useMemo(
    () => (
      <span className="flex min-w-0 items-center gap-1">
        {!!project && (
          <Tooltip content={treeOpen ? collapseLabel : expandLabel} placement="bottom">
            <IconButton
              className="shrink-0"
              onClick={toggleTree}
              aria-label={treeOpen ? collapseLabel : expandLabel}
              aria-expanded={treeOpen}
            >
              <PanelLeft size={17} strokeWidth={1.75} />
            </IconButton>
          </Tooltip>
        )}
        <span className="text-tau-meta text-ink-2 min-w-0 truncate px-1.5 py-0.5">
          {project?.title || `Notebook #${id}`}
        </span>
      </span>
    ),
    [project, id, treeOpen, toggleTree, expandLabel, collapseLabel]
  );
  usePageBreadcrumb("vibe-learning-detail", breadcrumbNode);

  if (loading) return <Loading />;

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="bg-surface shadow-card mx-auto flex w-[460px] flex-col items-center rounded-[var(--tau-radius-lg)] px-8 py-7 text-center">
          <p className="text-ink-1 text-[15px] font-medium">{t("nav.missing")}</p>
          <Button
            variant="secondary"
            size="sm"
            icon={ArrowLeft}
            className="mt-4"
            onClick={() => navigator.back()}
          >
            {t("nav.back")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col px-4 pt-1 pb-4">
      <div ref={sheetRef} className="flex min-h-0 min-w-0 flex-1">
        <VibeLearningView
          key={id}
          sheetWidth={width}
          onReaderMinChange={setReaderMin}
          tree={{
            width: treeWidth,
            open: treeOpen,
            overlay: treeOverlay,
            resize: setTreeWidth,
            dismiss: () => setOverlayOpen(false),
          }}
          projectId={id}
          requestedChatId={chatId}
          mediaRequest={mediaRequest}
          requestedResourceId={resourceId}
          onResourceOpened={() => navigator.push("vibe-learning-detail", { id, chatId })}
          onChatOpened={() =>
            navigator.push("vibe-learning-detail", { id, resourceId, mediaRequest })
          }
        />
      </div>
    </div>
  );
}
