// Site-wide theme: preset palette + optional custom colours, shape, font, text size, icon weight and
// admin/seller panel style. Set by a super admin (Admin -> Theme), sent in /api/config and pushed
// live over the WebSocket. The server schema is server/src/services/theme.ts.
//
// How it is painted: attributes on <html> pick the preset palette and the option rules in
// styles/tokens.css; custom colours become inline CSS variables (with hover/press shades and the
// header's darker bands derived here), so every component that uses the tokens follows along.

export const PRESETS = ["classic", "midnight", "forest", "crimson", "ocean"] as const;
export const SHAPES = ["sharp", "standard", "rounded", "pill"] as const;
export const FONTS = ["inter", "system", "serif", "classic"] as const;
export const TEXT_SIZES = ["default", "large"] as const;
export const ICON_WEIGHTS = ["light", "regular", "bold"] as const;
export const PORTAL_STYLES = ["dark", "brand"] as const;

export type ThemeName = (typeof PRESETS)[number];
export type ThemeColors = { brand: string | null; button: string | null; buy: string | null; accent: string | null };
export interface ThemeSettings {
  preset: ThemeName;
  colors: ThemeColors;
  shape: (typeof SHAPES)[number];
  font: (typeof FONTS)[number];
  text_size: (typeof TEXT_SIZES)[number];
  icons: (typeof ICON_WEIGHTS)[number];
  portal: (typeof PORTAL_STYLES)[number];
}

export const DEFAULT_THEME: ThemeSettings = {
  preset: "classic",
  colors: { brand: null, button: null, buy: null, accent: null },
  shape: "standard",
  font: "inter",
  text_size: "default",
  icons: "regular",
  portal: "dark",
};

/** Each preset's base colours (mirrors tokens.css) — used to seed the colour pickers. */
export const PRESET_COLORS: Record<ThemeName, Required<{ [K in keyof ThemeColors]: string }>> = {
  classic: { brand: "#0b4aa2", button: "#0b0b0c", buy: "#1d8a3c", accent: "#1a6ed8" },
  midnight: { brand: "#18181b", button: "#0b0b0c", buy: "#1d8a3c", accent: "#1a6ed8" },
  forest: { brand: "#0f5132", button: "#0f5132", buy: "#c2410c", accent: "#0e7a4f" },
  crimson: { brand: "#a11d2b", button: "#a11d2b", buy: "#0b0b0c", accent: "#b42335" },
  ocean: { brand: "#0e6e7a", button: "#0e6e7a", buy: "#b45309", accent: "#0b7285" },
};

const HEX = /^#[0-9a-f]{6}$/i;
const pick = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const colour = (v: unknown): string | null => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : null);

/** Accept anything (server JSON, localStorage, a WebSocket frame) and return a valid theme. */
export function normalizeTheme(raw: unknown): ThemeSettings {
  if (typeof raw === "string") raw = { preset: raw }; // older servers sent just the preset name
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const c = (r.colors && typeof r.colors === "object" ? r.colors : {}) as Record<string, unknown>;
  return {
    preset: pick(PRESETS, r.preset, DEFAULT_THEME.preset),
    colors: { brand: colour(c.brand), button: colour(c.button), buy: colour(c.buy), accent: colour(c.accent) },
    shape: pick(SHAPES, r.shape, DEFAULT_THEME.shape),
    font: pick(FONTS, r.font, DEFAULT_THEME.font),
    text_size: pick(TEXT_SIZES, r.text_size, DEFAULT_THEME.text_size),
    icons: pick(ICON_WEIGHTS, r.icons, DEFAULT_THEME.icons),
    portal: pick(PORTAL_STYLES, r.portal, DEFAULT_THEME.portal),
  };
}

/* ---------- colour maths ---------- */

type RGB = [number, number, number];
const toRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const toHex = (rgb: RGB) => `#${rgb.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0")).join("")}`;
/** Mix `hex` toward `target` by `amount` (0..1). */
const mix = (hex: string, target: RGB, amount: number) => toHex(toRgb(hex).map((v, i) => v + (target[i]! - v) * amount) as RGB);
const shade = (hex: string, amount: number) => mix(hex, [0, 0, 0], amount);
const tint = (hex: string, amount: number) => mix(hex, [255, 255, 255], amount);

function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as RGB;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of white text on `hex`. 4.5 or more is readable for normal text. */
export function contrastWithWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

/** Hover / pressed shades: darker for most colours, lighter for near-black (so hover stays visible). */
function states(hex: string): [string, string] {
  return luminance(hex) < 0.02 ? [tint(hex, 0.16), shade(hex, 0.4)] : [shade(hex, 0.14), shade(hex, 0.28)];
}

/** CSS variables for the custom colours only (presets come from tokens.css). */
export function themeVars(t: ThemeSettings): Record<string, string> {
  const vars: Record<string, string> = {};
  const { brand, button, buy, accent } = t.colors;
  if (brand) {
    Object.assign(vars, {
      "--brand": brand, "--brand-2": shade(brand, 0.16), "--brand-3": shade(brand, 0.32), "--brand-ink-2": tint(brand, 0.78),
    });
  }
  if (button) {
    const [hover, press] = states(button);
    Object.assign(vars, { "--band": button, "--band-hover": hover, "--band-press": press });
  }
  if (buy) {
    const [hover, press] = states(buy);
    Object.assign(vars, { "--buy": buy, "--buy-hover": hover, "--buy-press": press });
  }
  if (accent) Object.assign(vars, { "--accent": accent, "--accent-soft": tint(accent, 0.9) });
  return vars;
}

/** Variable names themeVars can set — cleared before each repaint. */
const VAR_NAMES = ["--brand", "--brand-2", "--brand-3", "--brand-ink-2", "--band", "--band-hover", "--band-press", "--buy", "--buy-hover", "--buy-press", "--accent", "--accent-soft"];

/** Data attributes for the option rules in tokens.css. */
export function themeAttrs(t: ThemeSettings): Record<string, string> {
  return {
    "data-brand-theme": t.preset,
    "data-shape": t.shape,
    "data-font": t.font,
    "data-text-size": t.text_size,
    "data-icons": t.icons,
    "data-portal": t.portal,
  };
}

/** Paint a theme onto an element (the whole page by default). */
export function paintTheme(t: ThemeSettings, el: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(themeAttrs(t))) el.setAttribute(name, value);
  for (const name of VAR_NAMES) el.style.removeProperty(name);
  for (const [name, value] of Object.entries(themeVars(t))) el.style.setProperty(name, value);
}

const STORAGE_KEY = "pp.theme";

/** Paint the site theme and remember it so the next visit starts in it (no colour flash). */
export function applyTheme(t: ThemeSettings): void {
  paintTheme(t);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(t)); } catch { /* storage blocked */ }
}

export function restoreTheme(): void {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      let parsed: unknown = saved;
      try { parsed = JSON.parse(saved); } catch { /* older builds stored the bare preset name */ }
      paintTheme(normalizeTheme(parsed));
    }
  } catch { /* ignore */ }
}

export const sameTheme = (a: ThemeSettings, b: ThemeSettings) => JSON.stringify(a) === JSON.stringify(b);
