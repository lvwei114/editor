import { useEffect, useRef, useState } from "react";
import { Button } from "@tau/ui";
import LocalImage from "@/components/LocalImage";
import type { PdfAnnotation } from "@/types";
import { annotationPage } from "../reader/annotationModel";
import { pdfText as t, pdfValue } from "../i18n";
export function Figures({ records, jump }: { records: PdfAnnotation[]; jump(page: number): void }) {
  const [id, setId] = useState<number | null>(null),
    [zoom, setZoom] = useState<number | null>(null);
  const viewport = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [natural, setNatural] = useState(0);
  const items = records.filter(r => r.type === "area" && r.areaData),
    index = items.findIndex(r => r.id === id),
    item = items[index];
  const open = (id: number | null) => {
    setId(id);
    setZoom(null);
    setNatural(0);
    viewport.current?.scrollTo(0, 0);
  };
  const scale = (factor: number) =>
    setZoom(z =>
      Math.max(
        0.05,
        Math.min(12, (z ?? (viewport.current?.clientWidth ?? 1) / (natural || 1)) * factor)
      )
    );
  useEffect(() => {
    const el = viewport.current;
    if (!el || !natural) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      scale(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : 1) * 0.002));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [id, natural]);
  const page = (r: PdfAnnotation) => t("page.number", { page: pdfValue(annotationPage(r)) });
  if (!item)
    return (
      <div className="space-y-3">
        <p className="text-tau-meta text-ink-3">{t("study.figureHint")}</p>
        {items.map(r => (
          <div key={r.id}>
            <button aria-label={t("zoom.in")} className="w-full" onClick={() => open(r.id)}>
              <LocalImage
                url={r.areaData!.captureUrl}
                alt={page(r)}
                loading="lazy"
                className="max-h-44 w-full object-contain"
              />
            </button>
            <Button size="sm" variant="ghost" onClick={() => jump(annotationPage(r))}>
              {page(r)}
            </Button>
          </div>
        ))}
      </div>
    );
  return (
    <>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" onClick={() => open(null)}>
          {t("study.figures")}
        </Button>
        <Button
          aria-label={t("find.previous")}
          size="sm"
          disabled={!index}
          onClick={() => open(items[index - 1].id)}
        >
          ←
        </Button>
        <Button
          aria-label={t("find.next")}
          size="sm"
          disabled={index === items.length - 1}
          onClick={() => open(items[index + 1].id)}
        >
          →
        </Button>
        <Button size="sm" onClick={() => jump(annotationPage(item))}>
          {page(item)}
        </Button>
        <Button aria-label={t("zoom.out")} size="sm" onClick={() => scale(1 / 1.2)}>
          −
        </Button>
        <Button aria-label={t("zoom.in")} size="sm" onClick={() => scale(1.2)}>
          +
        </Button>
        <Button size="sm" onClick={() => setZoom(null)}>
          {t("zoom.fitWidth")}
        </Button>
        <Button size="sm" onClick={() => setZoom(1)}>
          100%
        </Button>
      </div>
      <div
        key={item.id}
        ref={viewport}
        className="min-h-80 flex-1 cursor-grab touch-none overflow-auto overscroll-contain active:cursor-grabbing"
        onPointerDown={e => {
          if (e.button !== 0) return;
          const el = e.currentTarget;
          drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
          el.setPointerCapture(e.pointerId);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerMove={e => {
          if (drag.current)
            e.currentTarget.scrollTo(
              drag.current.left + drag.current.x - e.clientX,
              drag.current.top + drag.current.y - e.clientY
            );
        }}
      >
        <LocalImage
          url={item.areaData!.captureUrl}
          alt={page(item)}
          draggable={false}
          onLoad={(e: React.SyntheticEvent<HTMLImageElement>) =>
            setNatural(e.currentTarget.naturalWidth)
          }
          className="max-w-none select-none"
          style={{ width: zoom === null || !natural ? "100%" : natural * zoom }}
        />
      </div>
    </>
  );
}
