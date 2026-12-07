/**
 * Bottom sheets with resting heights (peek, half, full), as in Apple and Google Maps, for the map's detail
 * panels on phones and tablets in portrait. Drag the handle or the header to resize; a flick or a drag past
 * the peek height closes it. Tapping the handle steps up through the heights. Elsewhere (desktop, phones in
 * landscape) the panel keeps its normal layout and this does nothing.
 *
 * The sheet height is announced with a "qk:sheet" event so the map can keep the selected point in view.
 */
import { useEffect, useRef, useState } from "preact/hooks";

export type Detent = "peek" | "half" | "full";
const ORDER: Detent[] = ["peek", "half", "full"];
/** Where sheets apply: narrow screens, except short wide ones (phones in landscape use a side card). */
const NARROW = "(max-width: 1023px)";
const LANDSCAPE = "(max-height: 500px) and (min-width: 600px)";

export function sheetActive() {
  return typeof window !== "undefined" && window.matchMedia(NARROW).matches && !window.matchMedia(LANDSCAPE).matches;
}

/** The top safe-area inset (notch or Dynamic Island) in px. */
export function safeTop(): number {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;height:env(safe-area-inset-top,0px)";
  document.body.appendChild(probe);
  const v = probe.offsetHeight;
  probe.remove();
  return v;
}

/** Heights in px for a sheet inside `host` (the map layout). Peek ends at the element marked data-peek. */
function heights(sheet: HTMLElement, host: HTMLElement): Record<Detent, number> {
  const H = host.clientHeight;
  const safeT = safeTop();
  const body = sheet.querySelector<HTMLElement>(".sheet-body");
  const mark = sheet.querySelector<HTMLElement>("[data-peek]");
  const padB = body ? parseFloat(getComputedStyle(body).paddingBottom) : 16;
  const peekRaw = mark && body ? mark.offsetTop - body.offsetTop + Math.min(padB, 12) : 180;
  const full = Math.max(200, H - safeT - 124); // the search row and the floating close button stay visible above it
  const peek = Math.min(Math.max(120, peekRaw), H * 0.5, full);
  const half = Math.min(Math.max(peek + 80, H * 0.55), full);
  return { peek, half, full };
}

export function useSheet(onClose: () => void) {
  const ref = useRef<HTMLElement>(null);
  const [active, setActive] = useState(sheetActive);
  const [detent, setDetent] = useState<Detent>("peek");
  const [drag, setDrag] = useState<number | null>(null); // live height while dragging
  const [h, setH] = useState<Record<Detent, number> | null>(null);

  useEffect(() => {
    const qs = [window.matchMedia(NARROW), window.matchMedia(LANDSCAPE)];
    const on = () => setActive(sheetActive());
    qs.forEach((q) => q.addEventListener("change", on));
    return () => qs.forEach((q) => q.removeEventListener("change", on));
  }, []);

  // Measure after the content renders, and again when the map's size changes.
  useEffect(() => {
    if (!active) { setH(null); return; }
    const sheet = ref.current, host = sheet?.closest<HTMLElement>(".map-layout");
    if (!sheet || !host) return;
    const measure = () => setH(heights(sheet, host));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, [active]);

  const height = active && h ? (drag ?? h[detent]) : null;
  useEffect(() => {
    if (height != null && drag == null) dispatchEvent(new CustomEvent("qk:sheet", { detail: height }));
  }, [height, drag]);
  useEffect(() => () => { dispatchEvent(new CustomEvent("qk:sheet", { detail: 0 })); }, []);

  /** Pointer handlers for the handle and header. */
  const grip = {
    onPointerDown(e: PointerEvent) {
      if (!active || !h || e.button > 0) return;
      if ((e.target as Element).closest("button, a, input, select, textarea")) return;
      const startY = e.clientY, startH = h[detent];
      let lastY = startY, lastT = e.timeStamp, v = 0, moved = false;
      const el = e.currentTarget as HTMLElement;
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const dy = ev.clientY - startY;
        if (Math.abs(dy) > 4) moved = true;
        if (!moved) return;
        const dt = Math.max(1, ev.timeStamp - lastT);
        v = (ev.clientY - lastY) / dt; // px per ms, positive downward
        lastY = ev.clientY; lastT = ev.timeStamp;
        setDrag(Math.max(60, Math.min(h.full, startH - dy)));
      };
      const up = (ev: PointerEvent) => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        if (!moved) {
          // A tap on the handle steps up (and from full back to peek).
          if ((ev.target as Element).closest(".sheet-handle")) setDetent(ORDER[(ORDER.indexOf(detent) + 1) % ORDER.length]);
          setDrag(null);
          return;
        }
        const cur = Math.max(60, Math.min(h.full, startH - (ev.clientY - startY)));
        setDrag(null);
        // A quick flick goes one step in its direction; a slow drag settles on the nearest height.
        if (cur < h.peek - 60 || (v > 0.9 && detent === "peek")) { onClose(); return; }
        if (Math.abs(v) > 0.5) {
          const i = ORDER.indexOf(detent) + (v < 0 ? 1 : -1);
          setDetent(ORDER[Math.max(0, Math.min(2, i))]);
          return;
        }
        let best: Detent = "peek";
        for (const d of ORDER) if (Math.abs(h[d] - cur) < Math.abs(h[best] - cur)) best = d;
        setDetent(best);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    },
  };

  const style = height != null ? `height:${Math.round(height)}px` : undefined;
  return { ref, active, detent, setDetent, dragging: drag != null, style, grip };
}
