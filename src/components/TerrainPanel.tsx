/** Details of a terrain feature, in the map's right panel (bottom sheet on narrow screens). */
import { useSheet } from "../lib/sheet.ts";
import type { SiteLocation, SiteTerrain } from "../data/types.ts";
import type { SiteMeta } from "../lib/data.ts";
import { KIND_LABEL } from "../lib/terrainLayers.ts";
import { terrainFacts } from "../lib/terrainFacts.ts";
import { Icon } from "./Icon.tsx";
import { ReportProblem } from "./ReportProblem.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import { AreaName } from "./AreaName.tsx";

export function TerrainPanel({ feature, meta, primaryLocs, phase, onClose }: { feature: SiteTerrain; meta: SiteMeta; primaryLocs: SiteLocation[]; phase: string; onClose: () => void }) {
  const sh = useSheet(onClose);
  return (
    <aside ref={sh.ref} style={sh.style} class={`panel ${phase}${sh.active ? " sized" : ""}${sh.dragging ? " dragging" : ""}`} data-detent={sh.active ? sh.detent : undefined} aria-labelledby="tpanel-title" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <button class="sheet-close" onClick={onClose} aria-label="Close details"><Icon name="x" /></button>
      <div class="sheet-body">
        <div class="sheet-handle" aria-hidden="true" {...sh.grip} />
        <div class="panel-head" {...sh.grip}>
          <div>
            <h2 id="tpanel-title">{feature.name}</h2>
            <div class="muted">{KIND_LABEL[feature.kind]}</div>
          </div>
          <button class="icon-btn head-close" onClick={onClose} aria-label="Close details"><Icon name="x" /></button>
        </div>
        {feature.status !== "approved" && <p class="row" style="margin-top:8px"><StatusBadge status={feature.status} /></p>}
        <dl class="kv" style="margin-top:12px">
          <dt>Study area</dt>
          <dd>{feature.study_area ? <><AreaName code={feature.study_area} meta={meta} /> <span class="muted small">(approximate)</span></> : <span class="muted">Outside the study areas</span>}</dd>
        </dl>
        <section data-peek>
          <h3 style="font-size:13px;margin:0" class="muted">Facts</h3>
          <ul class="facts">
            {terrainFacts(feature, primaryLocs).map((f) => <li key={f.kind}>{f.text}</li>)}
          </ul>
        </section>
        <section>
          <h3 style="font-size:13px;margin:0" class="muted">Sources</h3>
          <ul class="sources">
            {feature.sources.map((s) => <li key={s.title}><a href={s.url} target="_blank" rel="noopener">{s.title}</a>, checked {s.checked_on}</li>)}
          </ul>
        </section>
        <ReportProblem subject={{ kind: "terrain", id: feature.id, name: feature.name }} />
      </div>
    </aside>
  );
}
