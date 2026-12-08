import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useVocabulary } from "./vocabulary";
import { Button, Drawer } from "@tau/ui";
import {
  dictionaryCommands,
  type DictionaryEntry,
  type SourceResult,
} from "@/commands/contracts/local-dictionary";
import { withModule } from "@/commands/module-init";
import { useOverlayDismiss } from "@/page/PageProvider";
import { useDictionaryI18n } from "./i18n";

export function DictionaryDrawer({
  word,
  onWord,
  onClose,
}: {
  word: string | null;
  onWord(word: string): void;
  onClose(): void;
}) {
  const { t } = useDictionaryI18n();
  const saved = useVocabulary(s => s.words.some(w => w.toLowerCase() === word?.toLowerCase()));
  useOverlayDismiss(onClose, !!word);
  return (
    <Drawer
      actions={
        word && (
          <Button
            variant="secondary"
            size="sm"
            disabled={saved}
            onClick={() => useVocabulary.getState().addWord(word)}
          >
            {t(saved ? "savedWord" : "saveWord")}
          </Button>
        )
      }
      modal={false}
      open={!!word}
      title={word || t("title")}
      label={t("title")}
      onOpenChange={open => !open && onClose()}
    >
      {word && <Lookup key={word} word={word} onWord={onWord} onClose={onClose} />}
    </Drawer>
  );
}
function Lookup({
  word,
  onWord,
  onClose,
}: {
  word: string;
  onWord(word: string): void;
  onClose(): void;
}) {
  const { t } = useDictionaryI18n();
  const { data: result, error } = useQuery({
    queryKey: ["local-dictionary", "entry", word],
    queryFn: () => withModule("local-dictionary", () => dictionaryCommands.lookup.call(word)),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
  if (error || !result) return <p role="status">{error?.message ?? t("searching")}</p>;
  const notice = (kind: Exclude<SourceResult<never>["kind"], "found">) => (
    <p className="text-tau-meta text-ink-2">
      {t(kind === "unconfigured" ? "notConfigured" : kind)}
    </p>
  );
  return (
    <div className="space-y-6 px-2 py-2">
      {(["ecdict", "biology"] as const).map(source => {
        const match = result[source];
        return (
          <DictionarySection key={source} label={t(source)} defaultExpanded>
            {match.kind === "found" ? (
              <ul className="space-y-2">
                {match.entry.map((item, i) => (
                  <li key={i}>
                    <div className="text-tau-meta text-ink-2">
                      {item.word}
                      {item.subject && ` · ${item.subject}`}
                    </div>
                    <p className="text-tau-body whitespace-pre-line">{item.translation}</p>
                  </li>
                ))}
              </ul>
            ) : (
              notice(match.kind)
            )}
          </DictionarySection>
        );
      })}
      <DictionarySection label={t("oxford")} defaultExpanded={false}>
        {result.mdx.kind === "found" ? (
          <EntryFrame
            key={result.mdx.entry.generation}
            entry={result.mdx.entry.entry}
            generation={result.mdx.entry.generation}
            onWord={onWord}
            onClose={onClose}
          />
        ) : (
          notice(result.mdx.kind)
        )}
      </DictionarySection>
    </div>
  );
}

function DictionarySection({
  label,
  defaultExpanded,
  children,
}: {
  label: string;
  defaultExpanded: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <section>
      <h3>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(open => !open)}
          className="text-tau-body-lg text-ink-1 hover:bg-hover rounded-tau-sm flex w-full items-center gap-2 px-2 py-1 text-left font-semibold"
        >
          <Chevron size={16} aria-hidden />
          {label}
        </button>
      </h3>
      {expanded && <div className="mt-2">{children}</div>}
    </section>
  );
}

function EntryFrame({
  entry,
  generation,
  onWord,
  onClose,
}: {
  entry: DictionaryEntry;
  generation: number;
  onWord(word: string): void;
  onClose(): void;
}) {
  const { t } = useDictionaryI18n();
  const [audioError, setAudioError] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const syncColors = () => {
    const body = frame.current?.contentDocument?.body;
    if (body && frame.current) {
      const css = getComputedStyle(frame.current);
      body.style.color = css.color;
      body.style.backgroundColor = css.backgroundColor;
    }
  };
  useEffect(() => {
    const observer = new MutationObserver(syncColors);
    observer.observe(document.documentElement, { attributes: true });
    return () => observer.disconnect();
  }, []);
  const playback = useRef<{ token: number; audio?: HTMLAudioElement }>({ token: 0 });
  function stop() {
    const { audio, token } = playback.current;
    if (audio) {
      audio.pause();
      URL.revokeObjectURL(audio.src);
    }
    playback.current = { token: token + 1 };
  }
  useEffect(() => stop, []);
  async function play(key: string) {
    stop();
    const token = playback.current.token;
    setAudioError(false);
    try {
      const bytes = await dictionaryCommands.audio.call(generation, key);
      if (playback.current.token !== token) return;
      if (!bytes?.length) {
        setAudioError(true);
        return;
      }
      const audio = new Audio(URL.createObjectURL(new Blob([new Uint8Array(bytes)])));
      playback.current.audio = audio;
      await audio.play();
    } catch {
      if (playback.current.token === token) setAudioError(true);
    }
  }
  return (
    <>
      {(!entry.hasAudio || audioError) && (
        <p className="text-tau-meta text-ink-2 px-4 py-2" role="status">
          {t(audioError ? "audioMissing" : "noAudio")}
        </p>
      )}
      <iframe
        ref={frame}
        title={entry.word}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        className="bg-surface text-ink-1 h-[60vh] min-h-64 w-full border-0"
        srcDoc={`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; base-uri 'none'; form-action 'none'"><body>${entry.html}</body>`}
        onLoad={event => {
          const doc = event.currentTarget.contentDocument;
          if (!doc) return;
          const style = doc.createElement("style");
          style.textContent = `body{padding:8px;overflow-wrap:anywhere;background:transparent;color:inherit} a[role=button]{cursor:pointer;text-decoration:underline} a[aria-disabled]{opacity:.5}\n${entry.css}`;
          doc.head.append(style);
          syncColors();
          const activate = (target: EventTarget | null) => {
            const link = (target as Element | null)?.closest?.("a[role=button]");
            if (!link) return;
            const key = link.getAttribute("data-word") || link.getAttribute("data-audio");
            if (!key) return;
            let value = key;
            try {
              value = decodeURIComponent(key);
            } catch {
              /* 词头也可以包含字面百分号。 */
            }
            if (link.hasAttribute("data-word")) onWord(value);
            else void play(value);
          };
          doc.onclick = e => activate(e.target);
          doc.onkeydown = e => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
            if (
              (e.key === "Enter" || e.key === " ") &&
              (e.target as Element)?.closest?.("a[role=button]")
            ) {
              e.preventDefault();
              activate(e.target);
            }
          };
        }}
      />
    </>
  );
}
