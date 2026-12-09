// The JSX factory the whole app is compiled with (tsconfig "jsxImportSource", build.mjs alias).
// It hands every HTML element's text to the translator before React sees it, and does nothing at
// all while the site is in English.
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from "react/jsx-runtime";
import type { JSX } from "react/jsx-runtime";
import { localiseProps, translationOff } from "./index";

export { Fragment };
export type { JSX };

type Factory = (type: unknown, props: unknown, key?: unknown) => unknown;
type Props = Record<string, unknown> | null | undefined;

// Text lives in HTML elements and in fragments (<>…</>); components only pass it along.
const holdsText = (type: unknown): boolean => typeof type === "string" || type === Fragment;

export function jsx(type: unknown, props: unknown, key?: unknown): unknown {
  if (!holdsText(type) || translationOff()) return (reactJsx as unknown as Factory)(type, props, key);
  const next = localiseProps(props as Props);
  // A sentence that was put back together is a fixed list of children, which is what jsxs means.
  const rebuilt = next !== props && Array.isArray((next as Record<string, unknown>).children);
  return ((rebuilt ? reactJsxs : reactJsx) as unknown as Factory)(type, next, key);
}

export function jsxs(type: unknown, props: unknown, key?: unknown): unknown {
  const next = holdsText(type) && !translationOff() ? localiseProps(props as Props) : props;
  return (reactJsxs as unknown as Factory)(type, next, key);
}
