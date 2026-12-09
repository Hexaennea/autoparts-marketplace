// Languages. English is what the code is written in; Hindi and Tamil are word lists keyed by the
// English text (src/i18n/hi.ts, ta.ts). Translation happens while React builds the page (see
// jsx-runtime.ts), so components stay plain English and nothing has to be wrapped by hand.
//
//   exact text        "Add to cart"                      → looked up as is
//   text with a slot  "New customer? {0}"                → {0} is a link, icon or number inside the sentence
//   text with a value "Hello, {s0}"                      → {s0} is a name, count or other text put in by code
//
// The admin portal always stays in English.

export type Lang = "en" | "hi" | "ta";

export const LANGUAGES: { code: Lang; name: string; native: string }[] = [
  { code: "en", name: "English", native: "English" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "ta", name: "Tamil", native: "தமிழ்" },
];

const STORE_KEY = "partzit.lang";
const CACHE_LIMIT = 4000;

let lang: Lang = "en";
let exact = new Map<string, string>();
let templates: [RegExp, string][] = [];
const cache = new Map<string, string>();

/** The language saved on this device ("en" when nothing is saved or storage is unavailable). */
export function storedLang(): Lang {
  try {
    const v = window.localStorage.getItem(STORE_KEY);
    return v === "hi" || v === "ta" ? v : "en";
  } catch {
    return "en";
  }
}

/** Loads the saved language's word list. Called once, before the first render. */
export async function initLanguage(): Promise<void> {
  const want = storedLang();
  if (want === "en") return;
  try {
    const [words, tpl] = await Promise.all([want === "hi" ? import("./hi") : import("./ta"), import("./templates")]);
    exact = new Map(Object.entries(words.default));
    templates = tpl.TEMPLATES.map(([source, key]) => [new RegExp(source), key]);
    lang = want;
    document.documentElement.lang = want;
  } catch {
    lang = "en"; // the word list didn't load: carry on in English rather than show a broken page
  }
}

export const currentLang = (): Lang => lang;

/** Saves the choice and reloads, so every part of the page is built again in the new language. */
export function chooseLanguage(code: Lang): void {
  try { window.localStorage.setItem(STORE_KEY, code); } catch { /* private mode: the choice lasts until reload */ }
  window.location.reload();
}

/** True while text should be left as written: English, or anywhere in the admin portal. */
export function translationOff(): boolean {
  return lang === "en" || (typeof window !== "undefined" && window.location.pathname.startsWith("/admin"));
}

function lookup(core: string): string | undefined {
  const hit = exact.get(core);
  if (hit !== undefined) return hit;
  for (const [re, key] of templates) {
    const m = re.exec(core);
    if (!m) continue;
    const tpl = exact.get(key);
    if (tpl === undefined) continue;
    // Values put into the sentence (a status, a category name) are translated too when we know them.
    return tpl.replace(/\{s(\d+)\}/g, (_all, i: string) => value(m[Number(i) + 1] ?? ""));
  }
  return undefined;
}

const word = (en: string): string => exact.get(en) ?? en;
let nested = false;

/** A value captured from a sentence: translated if it is a known word, with its lead-in words handled. */
function value(v: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(v);
  const core = m?.[2] ?? "";
  const known = core ? exact.get(core) : undefined;
  if (known !== undefined) return (m?.[1] ?? "") + known + (m?.[3] ?? "");
  // A value can itself be a small sentence ("from 12 reviews"), or several joined with " · ":
  // look it up once, no deeper.
  if (!nested && core && /[A-Za-z]/.test(core)) {
    nested = true;
    try {
      const inner = lookup(core) ?? dotted(core);
      if (inner !== undefined) return (m?.[1] ?? "") + inner + (m?.[3] ?? "");
    } finally { nested = false; }
  }
  // Optional tails the server adds to a notification: " Reason: …", " via <courier>", " (tracking …)".
  return v
    .replace(/^ Reason: /, ` ${word("Reason:")} `)
    .replace(/^ via /, ` · ${word("via")} `)
    .replace(/^ \(tracking /, ` (${word("tracking")} `);
}

/** "New Delhi · 4.5★ seller": pieces joined by a middle dot are translated one by one. */
function dotted(core: string): string | undefined {
  if (!core.includes("·")) return undefined;
  let changed = false;
  const lead = core.startsWith("· ") ? "· " : "";
  const parts = core.slice(lead.length).split(" · ").map((part) => {
    const direct = lookup(part);
    if (direct !== undefined) { changed = true; return direct; }
    const withDot = lookup(`· ${part}`);   // some pieces are known together with their dot
    if (withDot !== undefined) { changed = true; return withDot.replace(/^· /, ""); }
    return part;
  });
  return changed ? lead + parts.join(" · ") : undefined;
}

/** Translates one piece of text; returns it unchanged when there is no translation. */
export function translate(text: string): string {
  const cached = cache.get(text);
  if (cached !== undefined) return cached;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  const core = m?.[2] ?? "";
  let out = text;
  if (core && /[A-Za-z]/.test(core)) {
    const found = lookup(core) ?? dotted(core);
    if (found !== undefined) out = (m?.[1] ?? "") + found + (m?.[3] ?? "");
  }
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(text, out);
  return out;
}

/** For text that is not rendered through React (a page title, a native share sheet). */
export function t(text: string): string {
  return translationOff() ? text : translate(text);
}

const ATTRIBUTES = ["placeholder", "title", "aria-label", "alt", "label"] as const;
type Props = Record<string, unknown> | null | undefined;

/** Translates the text of one HTML element or fragment: its own words and its placeholder / label attributes. */
export function localiseProps(props: Props): Props {
  if (!props || props.translate === "no") return props;
  let out = props;
  const set = (name: string, value: unknown) => { if (out === props) out = { ...props }; out[name] = value; };

  const kids = props.children;
  if (typeof kids === "string") {
    const next = translate(kids);
    if (next !== kids) set("children", next);
  } else if (Array.isArray(kids)) {
    const next = sentence(kids);
    if (next !== kids) set("children", next);
  }
  for (const name of ATTRIBUTES) {
    const v = props[name];
    if (typeof v === "string") {
      const next = translate(v);
      if (next !== v) set(name, next);
    }
  }
  return out;
}

/** Word by word: each piece of text on its own. A list inside the list is a sentence of its own. */
function words(kids: unknown[]): unknown[] {
  let changed = false;
  const out = kids.map((k) => {
    const next = typeof k === "string" ? translate(k) : Array.isArray(k) ? sentence(k) : k;
    if (next !== k) changed = true;
    return next;
  });
  return changed ? out : kids;
}

/**
 * Children as one sentence: text stays text, everything else (a link, an icon, a number) becomes a
 * numbered slot, so "New customer? {0}" can be translated whole and the slot put back where the
 * translation wants it. If the sentence isn't known, its pieces are translated one by one.
 */
function sentence(kids: unknown[]): unknown[] {
  let sig = "";
  let hasText = false;
  const slots: unknown[] = [];
  for (const k of kids) {
    if (typeof k === "string") { sig += k; if (!hasText && /[A-Za-z]/.test(k)) hasText = true; }
    else { sig += `{${slots.length}}`; slots.push(k); }
  }
  if (!hasText) return words(kids);
  const next = translate(sig);
  if (next === sig) return words(kids);
  if (slots.length === 0) return [next];
  const out: unknown[] = [];
  for (const part of next.split(/(\{\d+\})/)) {
    if (!part) continue;
    const m = /^\{(\d+)\}$/.exec(part);
    if (!m) { out.push(part); continue; }
    const slot = slots[Number(m[1])];
    out.push(Array.isArray(slot) ? sentence(slot) : slot);
  }
  return out;
}
