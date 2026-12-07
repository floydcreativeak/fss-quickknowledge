/**
 * Floating map controls: icon buttons under the zoom buttons (above them on phones, in a row on short screens)
 * that name themselves on hover and open a small popover. Only one is open at a time (the page holds which).
 */
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconName } from "./Icon.tsx";
import { storage } from "../lib/storage.ts";

export function FloatCtl({ id, icon, label, open, active, onToggle, children }: {
  id: string; icon: IconName; label: string; open: boolean; active?: boolean; onToggle: () => void; children: ComponentChildren;
}) {
  const pop = useRef<HTMLDivElement>(null);
  // Fit the popover in the map: it scrolls when taller than the room it has.
  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const p = pop.current, wrap = p?.closest(".map-wrap");
      if (!p || !wrap) return;
      p.style.maxHeight = "";
      const w = wrap.getBoundingClientRect(), r = p.getBoundingClientRect();
      const cs = getComputedStyle(p);
      const up = cs.getPropertyValue("--grow").trim() === "up";
      const margin = parseFloat(cs.getPropertyValue("--room")) || 12;
      p.style.maxHeight = `${Math.max(140, up ? r.bottom - w.top - margin : w.bottom - r.top - 12)}px`;
    };
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [open]);
  return (
    <div class={`fab${open ? " open" : ""}${active ? " on" : ""}`}>
      <button class="fab-btn" aria-expanded={open} aria-controls={`${id}-pop`} aria-label={label} onClick={onToggle}>
        <Icon name={icon} /><span class="fab-label" aria-hidden="true">{label}</span>
      </button>
      {open && <div id={`${id}-pop`} ref={pop} class="fab-pop" role="group" aria-label={label}>{children}</div>}
    </div>
  );
}

/** How to move the map in 3D. Mouse and touch get different wording; hidden once dismissed. */
export function MapHints() {
  const [hidden, setHidden] = useState(() => storage.get("terrain.hints") === "hidden");
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  if (hidden) return <button class="icon-btn map-hints-show" onClick={() => { setHidden(false); storage.set("terrain.hints", "shown"); }} aria-label="Show map controls help"><Icon name="info" /></button>;
  const items = touch
    ? ["Drag to pan", "Pinch to zoom", "Two-finger drag up or down to tilt", "Two-finger twist to rotate"]
    : ["Left-click + drag to pan", "Scroll to zoom", "Right-click + drag to orbit (rotate and tilt)"];
  return (
    <div class="map-hints" role="note" aria-label="Map controls">
      <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>
      <button class="icon-btn" onClick={() => { setHidden(true); storage.set("terrain.hints", "hidden"); }} aria-label="Hide map controls help"><Icon name="x" size={14} /></button>
    </div>
  );
}
