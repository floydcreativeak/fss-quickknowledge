import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SiteLocation } from "../data/types.ts";
import { FACILITY_LABEL } from "../lib/data.ts";
import { quizKey, shuffle } from "../lib/deck.ts";
import { createAlaskaMap, type AlaskaMap } from "../lib/map.ts";
import { continuousLon } from "../lib/rules.ts";
import { distanceNm } from "../lib/geo.ts";
import type { Rating } from "../lib/progress.ts";
import { Icon } from "./Icon.tsx";

export type QuizMode = "find" | "name";

interface Props {
  locations: SiteLocation[];
  mode: QuizMode;
  count: number;
  onRate: (key: string, r: Rating) => void;
  onExit: () => void;
}

/** Three nearest other locations: plausible wrong answers for "Name it". */
export function distractors(target: SiteLocation, pool: SiteLocation[], n = 3): SiteLocation[] {
  return pool
    .filter((l) => l.id !== target.id && l.label !== target.label)
    .map((l) => ({ l, d: distanceNm(target.lat, target.lon, l.lat, l.lon) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map((x) => x.l);
}

/** The part of the map the prompt (top) and answer tray (bottom) leave clear, as map padding. */
function quizPadding() {
  const map = document.querySelector(".quiz .map")?.getBoundingClientRect();
  const top = document.querySelector(".quiz-top")?.getBoundingClientRect();
  const tray = document.querySelector(".quiz-tray")?.getBoundingClientRect();
  if (!map) return { top: 80, bottom: 40, left: 28, right: 28 };
  const narrow = map.width < 600;
  return {
    top: (top ? top.bottom - map.top : 60) + 24,
    bottom: (tray && tray.height ? map.bottom - tray.top : 0) + 24,
    left: 28, right: narrow ? 28 : 64, // room for the zoom buttons on larger screens
  };
}

/** The target and its nearest neighbours: enough around it to place it, without zooming all the way in. */
function contextAround(target: SiteLocation, pool: SiteLocation[], n = 4): SiteLocation[] {
  return [target, ...distractors(target, pool, n)];
}

const MISS_SRC = "quiz-miss";

export function MapQuiz({ locations, mode, count, onRate, onExit }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const am = useRef<AlaskaMap | null>(null);
  const [ready, setReady] = useState(false);
  const questions = useMemo(() => shuffle(locations).slice(0, count || locations.length), [locations, mode, count]);
  const [i, setI] = useState(0);
  const [result, setResult] = useState<{ ok: boolean; picked?: SiteLocation } | null>(null);
  const [score, setScore] = useState(0);
  const target = questions[i];
  const options = useMemo(() => (target && mode === "name" ? shuffle([target, ...distractors(target, locations)]) : []), [target, mode, locations]);

  // Refs so the map click handler always sees current state.
  const state = useRef({ target, result, mode });
  state.current = { target, result, mode };

  function record(ok: boolean, picked?: SiteLocation) {
    const t = state.current.target;
    if (!t || state.current.result) return;
    onRate(quizKey(t.id, mode), ok ? "knew" : "missed");
    setResult({ ok, picked });
    if (ok) setScore((s) => s + 1);
    am.current?.setRing(t.id, ok ? "good" : "bad");
    if (!ok) {
      const m = am.current;
      if (!m) return;
      if (picked && state.current.mode === "find") {
        // A wrong pin: a line from it to the right spot, with both in view.
        const line = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: [[continuousLon(picked.lon), picked.lat], [continuousLon(t.lon), t.lat]] } };
        (m.map.getSource(MISS_SRC) as { setData?: (d: unknown) => void } | undefined)?.setData?.(line);
        requestAnimationFrame(() => fitTo([t, picked], 9));
      } else {
        m.map.easeTo({ center: [continuousLon(t.lon), t.lat], zoom: Math.max(m.map.getZoom(), 7), padding: quizPadding() });
      }
    }
  }

  /** Fit locations into the clear part of the map. */
  function fitTo(locs: SiteLocation[], maxZoom: number) {
    const m = am.current;
    if (!m || !locs.length) return;
    const xs = locs.map((l) => continuousLon(l.lon)), ys = locs.map((l) => l.lat);
    m.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: quizPadding(), maxZoom, duration: 450 });
  }
  const clearMiss = () => (am.current?.map.getSource(MISS_SRC) as { setData?: (d: unknown) => void } | undefined)?.setData?.({ type: "FeatureCollection", features: [] });

  useEffect(() => {
    if (!el.current) return;
    let cancelled = false;
    createAlaskaMap(el.current, { topo: true, names: true }).then((m) => {
      if (cancelled) { m.destroy(); return; }
      am.current = m;
      m.setPins(locations);
      m.fit(locations, quizPadding());
      m.map.addSource(MISS_SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.map.addLayer({ id: "quiz-miss", type: "line", source: MISS_SRC, paint: { "line-color": "#c62a1f", "line-width": 2.5, "line-dasharray": [2, 1.5] } });
      m.onPick((id) => {
        if (state.current.mode !== "find" || state.current.result || !id) return;
        const picked = locations.find((l) => l.id === id);
        record(id === state.current.target?.id, picked);
      });
      setReady(true);
    });
    return () => { cancelled = true; am.current?.destroy(); am.current = null; };
  }, []);

  // New question: reset the ring and view.
  useEffect(() => {
    const m = am.current;
    if (!m || !target) return;
    clearMiss();
    // Wait a frame so the prompt and tray have their new sizes.
    requestAnimationFrame(() => {
      if (mode === "name") {
        m.setRing(target.id, "accent");
        fitTo(contextAround(target, locations), 9);
      } else {
        m.setRing(null);
        fitTo(locations, 9);
      }
    });
  }, [i, ready]);

  const next = () => { setResult(null); setI((n) => n + 1); };

  if (!target) {
    return (
      <div class="fc-wrap">
        <section class="card" aria-live="polite">
          <h2>Quiz complete</h2>
          <p><span class="summary-num">{score}</span> <span class="muted">of {questions.length} correct</span></p>
          <button class="btn primary" onClick={onExit}>New quiz</button>
        </section>
      </div>
    );
  }

  const missNm = result && !result.ok && result.picked && mode === "find" ? distanceNm(result.picked.lat, result.picked.lon, target.lat, target.lon) : null;
  return (
    <div class="quiz">
      <div ref={el} class="map" role="region" aria-label="Quiz map" />
      {/* The prompt, as a pill along the top. */}
      <div class="quiz-top" aria-live="polite">
        <div class="quiz-prompt">
          {mode === "find"
            ? <span class="prompt" data-target={target.id}>Tap {target.label} <span class="muted kind">({FACILITY_LABEL[target.facility_type]})</span></span>
            : <span class="prompt" data-target={target.id}>Name the circled location</span>}
          <span class="muted quiz-count">{mode === "find" ? "Find it" : "Name it"} · {i + 1} of {questions.length} · {score} correct</span>
        </div>
        <button class="icon-btn" onClick={onExit} aria-label="End quiz"><Icon name="x" /></button>
      </div>
      {/* Answers and feedback in a tray along the bottom, where a thumb reaches. */}
      {(mode === "name" || result) && (
        <div class="quiz-tray">
          {mode === "name" && (
            <div class="options" role="group" aria-label="Answer choices">
              {options.map((o) => (
                <button key={o.id} class={`btn${result && o.id === target.id ? " good" : result?.picked?.id === o.id ? " bad" : ""}`}
                  disabled={!!result} onClick={() => record(o.id === target.id, o)}>
                  <span class="opt-name">{o.label}</span> <span class="muted opt-kind">{FACILITY_LABEL[o.facility_type]}</span>
                </button>
              ))}
            </div>
          )}
          {result && (
            <div class="quiz-result">
              <div class={`feedback ${result.ok ? "good" : "bad"}`} role="status">
                <Icon name={result.ok ? "check" : "x"} />
                <span>
                  {result.ok ? "Correct." : mode === "find"
                    ? <>Not quite{result.picked ? <>: that was {result.picked.label}</> : ""}. {target.label} is circled{missNm != null ? <>, {missNm < 10 ? missNm.toFixed(1) : Math.round(missNm)} nm away</> : ""}.</>
                    : <>It was {target.label}.</>}
                </span>
              </div>
              <button class="btn primary" onClick={next} autoFocus>Next</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
