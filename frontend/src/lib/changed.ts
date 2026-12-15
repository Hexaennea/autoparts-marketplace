// "Has anything changed?" for edit forms, so Save buttons stay disabled until the user edits
// something (and go back to disabled if they put every value back).
import { useState } from "react";

const snap = (v: unknown) => JSON.stringify(v) ?? "";

/**
 * Compares `value` with a saved baseline. The baseline is the value on first render, is taken again
 * whenever `session` changes (e.g. a dialog opening: pass `edit !== null`), and is set explicitly
 * with `reset(v)` once data has loaded or been saved.
 */
export function useChanged<T>(value: T, session: unknown = null): { changed: boolean; reset: (v: T) => void } {
  const now = snap(value);
  const [base, setBase] = useState({ session, snap: now });
  let current = base;
  if (!Object.is(base.session, session)) {
    current = { session, snap: now };
    setBase(current); // adjusting state during render: React re-renders before committing
  }
  return { changed: now !== current.snap, reset: (v: T) => setBase({ session, snap: snap(v) }) };
}
