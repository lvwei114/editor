import { pdfDisplayTitle, pdfText, usePdfI18n } from "../i18n";
import { useEffect, useMemo, useRef } from "react";
import { FileX, PanelLeft } from "lucide-react";
import { Button, IconButton, Loading, cn } from "@tau/ui";
import { useShellStore } from "@/app/shellStore";
import { useSidebarCollapsedWhile } from "@/app/useSidebarCollapsedWhile";
import { usePage, usePageBreadcrumb, usePageParams } from "@/page/PageProvider";
import {
  openChatSessionInDock,
  useActivePageChatContext,
} from "@/services/active-page-chat-context";
import { useAppContextProvider } from "@/hooks/useAppContextProvider";
import type { Pdf } from "@/types";
import { useDatabaseReady, usePdfDetail } from "../queries";
import { PdfReaderMeta } from "../components/PdfReaderMeta";
import { PdfReaderView } from "../reader/PdfReader";
import { useReaderPrefs } from "../reader/readerPrefs";
import { usePdfReaderWorkspace } from "../reader/usePdfReaderWorkspace";

const PAGE_KEY = "pdf-detail";

export function PdfDetailView() {
  const { t } = usePdfI18n();

  const { pdfId, annotation } = usePageParams<{ pdfId: number; annotation?: number }>();
  const { navigator } = usePage();
  const { pdf, loading } = usePdfDetail(pdfId);
  const title = pdf ? pdfDisplayTitle(pdf) : null;
  const leftOpen = useReaderPrefs(s => s.leftOpen);
  const toggleLeft = useReaderPrefs(s => s.toggleLeft);
  useSidebarCollapsedWhile(true);

  const breadcrumb = useMemo(
    () => (
      <span className="text-tau-meta flex min-w-0 items-center gap-1.5">
        {pdf && (
          <IconButton
            title={leftOpen ? t("reader.hideLeft") : t("reader.showLeft")}
            aria-label={t("reader.leftPanel")}
            aria-pressed={leftOpen}
            onClick={toggleLeft}
            className={cn("size-7", leftOpen && "bg-selected text-accent-text hover:bg-selected")}
          >
            <PanelLeft size={16} strokeWidth={1.75} />
          </IconButton>
        )}
        <button
          type="button"
          onClick={() => navigator.push("pdfs", {})}
          className="text-ink-2 hover:bg-hover hover:text-ink-1 shrink-0 rounded-[6px] px-1.5 py-0.5"
        >
          PDF
        </button>
        {title && (
          <>
            <span className="text-ink-3">/</span>
            <span className="text-ink-1 min-w-0 truncate font-medium">{title}</span>
          </>
        )}
        {pdf && <PdfReaderMeta key={pdf.id} pdf={pdf} />}
      </span>
    ),
    [navigator, title, pdf, leftOpen, toggleLeft, t]
  );
  usePageBreadcrumb(PAGE_KEY, breadcrumb);

  if (loading) return <Loading />;

  return (
    <div className="flex h-full min-h-0 w-full flex-col px-4 pt-1 pb-4">
      <div className="bg-surface shadow-card rounded-tau-lg flex min-h-0 flex-1 overflow-hidden">
        {pdf ? (
          <PdfReaderPage pdf={pdf} annotationId={annotation ?? null} />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-center">
            <FileX className="text-ink-3 size-7" strokeWidth={1.5} />
            <p className="text-ink-1 text-[15px] font-semibold">{pdfText("file.deleted")}</p>
            <p className="text-tau-meta text-ink-2">{pdfText("file.deletedHint")}</p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              onClick={() => navigator.push("pdfs", {})}
            >
              {pdfText("file.backToList")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function PdfReaderPage({ pdf, annotationId }: { pdf: Pdf; annotationId: number | null }) {
  usePdfI18n();

  const { chatId, page, charStart, charEnd } = usePageParams<{
    chatId?: string;
    page?: number;
    charStart?: number;
    charEnd?: number;
  }>();
  const { navigator } = usePage();
  const { database } = useDatabaseReady();
  const { title, currentPage, setJumpTarget, jumpToAnnotation, pageChatContext, reader } =
    usePdfReaderWorkspace(pdf, PAGE_KEY, { page, annotationId });
  useEffect(() => {
    if (annotationId != null) jumpToAnnotation(annotationId);
  }, [annotationId, jumpToAnnotation]);
  const routeIntent = useRef<string | null>(null);
  useEffect(() => {
    if (!chatId && !(page && page > 0)) return;
    const intent = JSON.stringify([chatId, page, charStart, charEnd]);
    if (routeIntent.current === intent) return;
    routeIntent.current = intent;
    if (chatId) openChatSessionInDock(chatId, database);
    if (page && page > 0) setJumpTarget({ pdfId: pdf.id, pageNumber: page, charStart, charEnd });
    navigator.push("pdf-detail", { pdfId: pdf.id, annotation: annotationId ?? undefined });
  }, [chatId, page, charStart, charEnd, pdf.id, annotationId, navigator, database, setJumpTarget]);
  useEffect(() => {
    if (!chatId && !page) routeIntent.current = null;
  }, [chatId, page]);
  useAppContextProvider("pdf-detail", "PDF 阅读", () => ({
    pdfId: pdf.id,
    title,
    fileName: pdf.fileName,
    currentPage,
    pageCount: pdf.pageCount ?? null,
    readingStatus: pdf.readingStatus ?? "unread",
    tags: pdf.tags ?? [],
  }));

  useActivePageChatContext(pageChatContext);
  const chatOpen = useShellStore(s => s.assistView === "chat");
  return (
    <PdfReaderView
      {...reader}
      onOpenChat={chatOpen ? undefined : () => useShellStore.getState().showAssist("chat")}
    />
  );
}
