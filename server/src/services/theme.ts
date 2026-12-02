// Site-wide look, chosen by a super admin (Admin -> Theme) and applied to every visitor.
// Stored as JSON under settings.key = 'theme'. The palettes for each preset, and the CSS for each
// shape / font / icon option, live in frontend/src/styles/tokens.css; custom colours are turned
// into CSS variables by frontend/src/lib/theme.ts.

import { z } from "zod";
import type { Db } from "../db.js";

export const PRESETS = ["classic", "midnight", "forest", "crimson", "ocean"] as const;
export const SHAPES = ["sharp", "standard", "rounded", "pill"] as const;
export const FONTS = ["inter", "system", "serif", "classic"] as const;
export const TEXT_SIZES = ["default", "large"] as const;
export const ICON_WEIGHTS = ["light", "regular", "bold"] as const;
export const PORTAL_STYLES = ["dark", "brand"] as const;

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #0b4aa2").transform((v) => v.toLowerCase());
const Colour = Hex.nullable().default(null);

export const ThemeSchema = z.object({
  preset: z.enum(PRESETS).default("classic"),
  colors: z
    .object({ brand: Colour, button: Colour, buy: Colour, accent: Colour })
    .default({ brand: null, button: null, buy: null, accent: null }),
  shape: z.enum(SHAPES).default("standard"),
  font: z.enum(FONTS).default("inter"),
  text_size: z.enum(TEXT_SIZES).default("default"),
  icons: z.enum(ICON_WEIGHTS).default("regular"),
  portal: z.enum(PORTAL_STYLES).default("dark"),
});

export type ThemeSettings = z.output<typeof ThemeSchema>;

export const DEFAULT_THEME: ThemeSettings = ThemeSchema.parse({});

/** Read the stored theme. Older rows hold just a preset name ("forest"); anything unreadable
 *  falls back to the defaults so the storefront never breaks over a bad setting. */
export function parseTheme(raw: string | null | undefined): ThemeSettings {
  if (!raw) return DEFAULT_THEME;
  let value: unknown = raw;
  try {
    value = JSON.parse(raw);
  } catch {
    /* legacy plain preset name */
  }
  if (typeof value === "string") value = { preset: value };
  const parsed = ThemeSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_THEME;
}

export async function getTheme(db: Db): Promise<ThemeSettings> {
  const row = await db.one("SELECT value FROM settings WHERE key = 'theme'");
  return parseTheme(row?.value as string | undefined);
}

export async function saveTheme(db: Db, theme: ThemeSettings): Promise<void> {
  await db.execute(
    "INSERT INTO settings (key, value) VALUES ('theme', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [JSON.stringify(theme)],
  );
}
