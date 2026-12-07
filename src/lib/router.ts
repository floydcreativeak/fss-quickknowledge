import { useEffect, useState } from "preact/hooks";

export type Route = "home" | "map" | "practice" | "aircraft" | "reference";
export const ROUTES: Route[] = ["home", "map", "practice", "aircraft", "reference"];

export function parseRoute(): Route {
  // The Terrain page is now part of the map: old links (#/terrain, #/terrain?f=<id>) open the map with terrain on.
  if (/^#\/?terrain(\?|$)/.test(location.hash)) {
    const f = new URLSearchParams(location.hash.split("?")[1] ?? "").get("f");
    history.replaceState(history.state, "", `#/map?terrain=1${f ? `&f=${encodeURIComponent(f)}` : ""}`);
  }
  const h = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  return (ROUTES as string[]).includes(h) ? (h as Route) : "home";
}

/** The route in the address bar (changes immediately on navigation). */
export function useRoute(): Route {
  const [r, setR] = useState<Route>(parseRoute);
  useEffect(() => {
    const on = () => setR(parseRoute());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return r;
}

export const href = (r: Route) => `#/${r === "home" ? "" : r}`;
