import { useMemo, useRef, useState } from "react";
import { Columns2, Plus } from "lucide-react";
import { IconButton, Input, cn, toast } from "@tau/ui";
import { ChoiceMenu } from "../components/ChoiceMenu";
import { usePdfI18n } from "../i18n";
import {
  PDF_STATUS_FILTERS,
  matchQuery,
  matchStatus,
  matchTag,
  sortEntries,
  type PdfEntry,
  type PdfStatusFilter,
  type PdfTagNode,
} from "../model";
import { usePdfPrefs } from "../prefs";
import { usePdfActions, usePdfTagTree } from "../queries";

function flattenTags(nodes: PdfTagNode[], depth = 0): { value: string; label: string }[] {
  return nodes.flatMap(node => [
    { value: node.path, label: `${"\u00a0\u00a0".repeat(depth)}${node.name}` },
    ...flattenTags(node.children, depth + 1),
  ]);
}

export function Library({
  entries,
  selected,
  comparison,
  canCompare,
  onSelect,
  onCompare,
}: {
  entries: PdfEntry[];
  selected: number | null;
  comparison: number | null;
  canCompare: boolean;
  onSelect(id: number): void;
  onCompare(id: number): void;
}) {
  const { t } = usePdfI18n();
  const { tree } = usePdfTagTree();
  const actions = usePdfActions();
  const sort = usePdfPrefs(s => s.sort);
  const [tag, setTag] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<PdfStatusFilter>("all");
  const [importing, setImporting] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const visible = useMemo(
    () =>
      sortEntries(
        entries.filter(
          entry => matchTag(entry, tag) && matchStatus(entry, status) && matchQuery(entry, query)
        ),
        sort
      ),
    [entries, tag, status, query, sort]
  );
  const importFiles = async (files: File[]) => {
    if (!files.length) return;
    setImporting(true);
    try {
      const tags = tag ? [tag] : [];
      await actions.importFiles(
        files.map(file => ({ file, tags })),
        false
      );
    } catch {
      toast.error(t("feedback.addFailed"));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
      <div className="flex gap-1">
        <Input
          className="min-w-0 flex-1"
          aria-label={t("search.placeholder")}
          placeholder={t("search.placeholder")}
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <IconButton
          title={t("file.addPdf")}
          disabled={importing}
          onClick={() => picker.current?.click()}
        >
          <Plus size={16} />
        </IconButton>
        <input
          ref={picker}
          className="hidden"
          type="file"
          multiple
          accept=".pdf,application/pdf"
          onChange={event => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void importFiles(files);
          }}
        />
      </div>
      <div className="flex flex-wrap gap-1">
        <ChoiceMenu
          label={t("study.tags")}
          value={tag}
          options={[{ value: "", label: t("study.all") }, ...flattenTags(tree)]}
          onChange={setTag}
        />
        <ChoiceMenu
          label={t("study.status")}
          value={status}
          options={PDF_STATUS_FILTERS.map(({ value }) => ({ value, label: t(`status.${value}`) }))}
          onChange={setStatus}
        />
      </div>
      <div className="text-tau-meta min-h-0 flex-1 space-y-0.5 overflow-auto">
        {!visible.length && <p className="text-ink-3 py-2">{t("study.empty")}</p>}
        {visible.map(entry => (
          <div
            key={entry.id}
            className={cn(
              "rounded-tau-sm flex min-w-0 items-center gap-1",
              (entry.id === selected || entry.id === comparison) && "bg-selected"
            )}
          >
            <button
              type="button"
              className="hover:bg-hover rounded-tau-sm flex min-w-0 flex-1 flex-col px-2 py-1.5 text-left"
              title={entry.title}
              aria-current={entry.id === selected || undefined}
              onClick={() => onSelect(entry.id)}
            >
              <span className="w-full truncate">{entry.title}</span>
              <span className="text-ink-3 w-full truncate">
                {[entry.author, entry.year, t(`status.${entry.status}`)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
            {selected !== null && selected !== entry.id && (
              <IconButton
                className="shrink-0"
                title={t(canCompare ? "study.compare" : "study.compareNarrow")}
                aria-pressed={entry.id === comparison}
                disabled={!canCompare}
                onClick={() => onCompare(entry.id)}
              >
                <Columns2 size={15} />
              </IconButton>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
