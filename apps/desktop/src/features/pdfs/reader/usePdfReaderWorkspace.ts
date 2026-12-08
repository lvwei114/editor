import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@tau/ui";
import { patchPdfMeta, recordPdfOpen, recordPdfPage } from "@/commands";
import { useDatabaseCommands } from "@/hooks/useDatabaseCommands";
import { getDatabaseConnection } from "@/services/command-context";
import { captureLibraryFiles } from "@/services/library-files";
import {
  openChatWithQuote,
  type ActivePageChatContext,
  type PdfFollowUpContext,
} from "@/services/active-page-chat-context";
import type { Pdf, PdfReadingStatus } from "@/types";
import type { PdfCitationTarget } from "@/utils/pdfCitation";
import { pdfDisplayTitle, pdfText } from "../i18n";
import { syncLastPage } from "../lastPage";
import { detailKey, invalidatePdfMeta, libraryKey, useDatabaseReady } from "../queries";
import { saveThumbnailFromBytes } from "../thumbnails";
import type { AnnotationFilter, PdfQuote } from "./annotationModel";
import { usePdfAnnotationList, usePdfIndex } from "./data";
import { buildAnnotationsContextBlock } from "./pdfQuickAi";
import {
  initialReadingPosition,
  useReadingPositions,
  type ReadingPosition,
} from "./readingPosition";
import { usePdfFile } from "./usePdfFile";

/** 阅读位置写回的防抖：连续滚动只落最后的位置 */
const PAGE_SAVE_DELAY = 1500;

const READER_COMMANDS = { patchPdfMeta, recordPdfOpen, recordPdfPage, captureLibraryFiles };

export function usePdfReaderWorkspace(
  pdf: Pdf,
  pageKey: string,
  initialTarget?: { page?: number; annotationId?: number | null }
) {
  const client = useQueryClient();
  const { database } = useDatabaseReady();
  const { commands, connectionId } = useDatabaseCommands(READER_COMMANDS, database);
  const file = usePdfFile(pdf);
  const index = usePdfIndex(pdf, file.resolvedPath);
  const annotationRecords = usePdfAnnotationList(pdf.id) ?? [];
  const title = pdfDisplayTitle(pdf);

  const statusRef = useRef<PdfReadingStatus>(pdf.readingStatus ?? "unread");
  statusRef.current = pdf.readingStatus ?? "unread";
  const statusRequest = useRef(0);
  const isCurrentConnection = useCallback(
    () => getDatabaseConnection(database)?.connectionId === connectionId,
    [database, connectionId]
  );

  const invalidateLibrary = useCallback(() => {
    if (isCurrentConnection()) return client.invalidateQueries({ queryKey: libraryKey(database) });
  }, [client, database, isCurrentConnection]);

  const syncReadingStatus = useCallback(
    (next: PdfReadingStatus) => {
      if (!isCurrentConnection()) return;
      statusRef.current = next;
      client.setQueryData<Pdf | null>(detailKey(database, pdf.id), prev =>
        prev ? { ...prev, readingStatus: next } : prev
      );
      void invalidateLibrary();
    },
    [client, database, pdf.id, invalidateLibrary, isCurrentConnection]
  );

  const undoStatus = useCallback(
    (previous: PdfReadingStatus) => {
      const request = ++statusRequest.current;
      void commands
        .patchPdfMeta(pdf.id, { readingStatus: previous })
        .then(() => {
          if (request !== statusRequest.current || !isCurrentConnection()) return;
          syncReadingStatus(previous);
          return invalidatePdfMeta(client, database);
        })
        .catch(() => {
          toast.error(pdfText("batch.failed"));
        });
    },
    [commands, pdf.id, client, database, syncReadingStatus, isCurrentConnection]
  );

  useEffect(() => {
    const before = statusRef.current;
    const request = ++statusRequest.current;
    void commands
      .recordPdfOpen(pdf.id)
      .then(next => {
        if (request !== statusRequest.current || !isCurrentConnection()) return;
        if (next && next !== before) {
          syncReadingStatus(next);
          if (before === "unread" && next === "reading") {
            toast.success(pdfText("reader.autoReading"), {
              action: {
                label: pdfText("action.undo"),
                onClick: () => undoStatus(before),
              },
            });
          }
        } else {
          void invalidateLibrary();
        }
      })
      .catch(error => console.warn("[pdfs] 记录打开状态失败", error));
  }, [commands, pdf.id, syncReadingStatus, undoStatus, invalidateLibrary, isCurrentConnection]);

  const [jumpTarget, setJumpTarget] = useState<PdfCitationTarget | null>(null);
  const [jumpAnnotationRequest, setJumpAnnotationRequest] = useState<{
    id: number;
    nonce: number;
  } | null>(() =>
    initialTarget?.annotationId != null ? { id: initialTarget.annotationId, nonce: 0 } : null
  );
  const page = initialTarget?.page;
  const positionFromTarget = initialTarget?.annotationId || (page && page > 0);
  const jumpToPage = useCallback(
    (pageNumber: number) => {
      setJumpTarget({ pdfId: pdf.id, pageNumber });
    },
    [pdf.id]
  );
  const jumpToAnnotation = useCallback((id: number) => {
    setJumpAnnotationRequest({ id, nonce: Date.now() });
  }, []);

  // 起始位置只取一次（之后 lastPage 随阅读变化）；指定了标注或页码时由目标定位
  const [initialPosition] = useState(() =>
    positionFromTarget ? null : initialReadingPosition(pdf.id, pdf.lastPage)
  );
  const [currentPage, setCurrentPage] = useState<number>(
    page && page > 0 ? page : (initialPosition?.page ?? pdf.lastPage ?? 1)
  );
  const pendingPosition = useRef<{
    database: string;
    connectionId: string | undefined;
    position: ReadingPosition;
  } | null>(null);
  const savedPage = useRef({ database, connectionId, page: pdf.lastPage ?? null });
  if (savedPage.current.database !== database || savedPage.current.connectionId !== connectionId) {
    savedPage.current = { database, connectionId, page: null };
  }
  const saveTimer = useRef<number | null>(null);
  const persistPage = useCallback(
    (pageNumber: number) => {
      const before = statusRef.current;
      const request = ++statusRequest.current;
      return commands
        .recordPdfPage(pdf.id, pageNumber)
        .then(next => {
          if (request !== statusRequest.current || !isCurrentConnection()) return;
          if (next && next !== before) {
            syncReadingStatus(next);
            if (before === "reading" && next === "done") {
              toast.success(pdfText("reader.autoDone"), {
                action: { label: pdfText("action.undo"), onClick: () => undoStatus(before) },
              });
            }
          } else void invalidateLibrary();
        })
        .catch(error => {
          if (isCurrentConnection() && savedPage.current.page === pageNumber)
            savedPage.current.page = null;
          console.warn("[pdfs] 记录阅读位置失败", error);
        });
    },
    [commands, pdf.id, syncReadingStatus, undoStatus, invalidateLibrary, isCurrentConnection]
  );

  const previousPageCount = useRef(pdf.pageCount ?? null);
  useEffect(() => {
    const wasUnknown = previousPageCount.current === null;
    const pageCount = pdf.pageCount ?? null;
    const lastPage = savedPage.current.page;
    previousPageCount.current = pageCount;
    if (
      wasUnknown &&
      pageCount !== null &&
      pageCount > 1 &&
      lastPage !== null &&
      lastPage >= pageCount
    )
      void persistPage(lastPage);
  }, [pdf.pageCount, persistPage]);

  const flushPosition = useCallback(() => {
    const pending = pendingPosition.current;
    if (pending && (pending.database !== database || pending.connectionId !== connectionId)) return;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    pendingPosition.current = null;
    if (!pending || !isCurrentConnection()) return;
    const { position } = pending;
    useReadingPositions.getState().save(pdf.id, position);
    if (position.page === savedPage.current.page) return;
    savedPage.current.page = position.page;
    syncLastPage(client, database, pdf.id, position.page, connectionId);
    void persistPage(position.page);
  }, [pdf.id, client, database, connectionId, persistPage, isCurrentConnection]);
  // 卸载或保活隐藏（effect 停驻）时立即写回
  useEffect(() => flushPosition, [flushPosition]);

  const onPositionChange = useCallback(
    (position: ReadingPosition) => {
      if (!isCurrentConnection()) return;
      pendingPosition.current = { database, connectionId, position };
      setCurrentPage(prev => (prev === position.page ? prev : position.page));
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(flushPosition, PAGE_SAVE_DELAY);
    },
    [database, connectionId, flushPosition, isCurrentConnection]
  );

  // 还没有缩略图（页数为空即从未生成）：文件就位后补一张
  const needsThumbnail = pdf.pageCount == null;
  useEffect(() => {
    if (!needsThumbnail || !file.resolvedPath) return;
    const filePath = file.resolvedPath;
    void commands
      .captureLibraryFiles()
      .then(async ({ context, commands: files }) => {
        await saveThumbnailFromBytes(pdf.id, await files.readBinaryFile(filePath), context);
        if (isCurrentConnection()) await invalidatePdfMeta(client, database);
      })
      .catch(error => console.warn("[pdfs] 补充缩略图失败", error));
  }, [commands, needsThumbnail, file.resolvedPath, pdf.id, client, database, isCurrentConnection]);

  const ensureChatIndex = useCallback(() => {
    if (!index.status || index.status.state === "failed") {
      void index.ensure().catch(() => undefined);
    }
    return true;
  }, [index]);

  const annotationsRef = useRef(annotationRecords);
  annotationsRef.current = annotationRecords;

  const pageChatContext = useMemo<ActivePageChatContext>(() => {
    const statusHint =
      index.preparing || index.status?.state === "building" || index.status?.state === "pending"
        ? {
            state: "building" as const,
            label: index.status?.progressLabel || pdfText("index.building"),
          }
        : index.status?.state === "failed"
          ? { state: "failed" as const, label: pdfText("index.failed") }
          : null;

    return {
      pageKey,
      databaseName: database,
      entityKey: `pdf:${pdf.id}`,
      lineageNode: { kind: "pdf", id: pdf.id },
      kind: "pdf",
      entityId: pdf.id,
      title,
      badgeLabel: `${title} · P${currentPage}`,
      beforeSend: ensureChatIndex,
      buildTurnContext: ({ includeAnnotations, annotationScope }) => {
        const lines = [
          `<active_pdf id="${pdf.id}" fileName="${pdf.fileName}" currentPage="${currentPage}" totalPages="${pdf.pageCount ?? ""}" indexState="${index.status?.state ?? "unknown"}" />`,
          `用户当前正在阅读这份 PDF（pdfId=${pdf.id}，第 ${currentPage} 页）。需要检索或读取本篇内容时请使用 search_pdf / read_pdf_pages / get_pdf_structure / get_pdf_annotations 工具并传入 pdfId=${pdf.id}；引用原文证据时使用行内语法 :pdfref[第X页｜简短摘要]{pdfId=${pdf.id} page=X charStart=... charEnd=...}。`,
        ];
        if (includeAnnotations) {
          const block = buildAnnotationsContextBlock(
            annotationsRef.current,
            (annotationScope ?? "all") as AnnotationFilter
          ).block;
          if (block) lines.push(block);
        }
        return lines.join("\n\n");
      },
      pdfAnnotations: {
        totalCount: annotationRecords.length,
        matchedCount: scope =>
          buildAnnotationsContextBlock(annotationsRef.current, scope).includedCount,
      },
      statusHint,
      onNavigatePdfCitation: target => {
        setJumpTarget({ ...target });
        return true;
      },
      onNavigatePdfAnnotation: id => {
        if (!annotationsRef.current.some(record => record.id === id)) return false;
        setJumpAnnotationRequest({ id, nonce: Date.now() });
        return true;
      },
    };
  }, [
    database,
    pageKey,
    pdf.id,
    pdf.fileName,
    pdf.pageCount,
    title,
    currentPage,
    index.preparing,
    index.status?.state,
    index.status?.progressLabel,
    annotationRecords.length,
    ensureChatIndex,
  ]);

  const onAskAI = useCallback(
    (quote: PdfQuote, followUp?: PdfFollowUpContext) => {
      openChatWithQuote({ kind: "pdf", quote, followUp }, pageChatContext);
    },
    [pageChatContext]
  );

  return {
    title,
    currentPage,
    pageChatContext,
    setJumpTarget,
    jumpToPage,
    jumpToAnnotation,
    reader: {
      pdf,
      file,
      index,
      jumpTarget,
      jumpAnnotationId: jumpAnnotationRequest,
      initialPosition,
      onPositionChange,
      onAskAI,
    },
  };
}
