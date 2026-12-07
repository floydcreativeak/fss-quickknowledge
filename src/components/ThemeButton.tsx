/** Cycles the colour theme: device, light, dark. In the sidebar on larger screens, and on Home on phones. */
import { useState } from "preact/hooks";
import { applyTheme, getThemePref, type ThemePref } from "../lib/theme.ts";
import { Icon, type IconName } from "./Icon.tsx";

const THEME_NEXT: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };
const THEME_ICON: Record<ThemePref, IconName> = { system: "desktop", light: "sun", dark: "moon" };
const THEME_LABEL: Record<ThemePref, string> = { system: "Theme: device", light: "Theme: light", dark: "Theme: dark" };

export function ThemeButton({ showLabel }: { showLabel?: boolean }) {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  const next = () => { const n = THEME_NEXT[pref]; applyTheme(n); setPref(n); };
  return (
    <button class={showLabel ? "btn" : "icon-btn"} onClick={next} aria-label={`${THEME_LABEL[pref]}. Switch to ${THEME_NEXT[pref]}.`} title={THEME_LABEL[pref]}>
      <Icon name={THEME_ICON[pref]} />
      {showLabel && <span class="label">{THEME_LABEL[pref]}</span>}
    </button>
  );
}
