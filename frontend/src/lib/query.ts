// Minimal data-fetching hook: in-memory cache keyed by URL+params (stale-while-revalidate),
// request cancellation on unmount/param change, and manual reload/mutate.
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "./api";

type Params = Record<string, string | number | boolean | null | undefined>;

const cache = new Map<string, unknown>();
const listeners = new Map<string, Set<() => void>>();

function keyOf(path: string, params?: Params): string {
  return path + JSON.stringify(params ?? {});
}

/** Bumped whenever cached data is thrown away for good (sign-in, sign-out): data from before then is never shown again. */
let generation = 0;

/**
 * After a change on the server: fetch again every cached query whose key starts with `prefix`.
 * What is on screen stays there until the fresh data arrives, so saving one value refreshes the page
 * quietly instead of blanking it to skeletons. Entries nothing is showing are simply dropped.
 * `drop: true` (signing in or out) throws everything away instead, so one account's data never shows
 * for another.
 */
export function invalidate(prefix: string, { drop = false }: { drop?: boolean } = {}): void {
  if (drop) generation++;
  for (const key of Array.from(cache.keys())) {
    if (!key.startsWith(prefix)) continue;
    const watching = listeners.get(key);
    if (drop || !watching?.size) cache.delete(key);
    watching?.forEach((fn) => fn());
  }
}

export interface QueryState<T> {
  data: T | undefined;
  error: ApiError | null;
  /** True only while there is nothing to show yet (first load): the time for a skeleton. */
  loading: boolean;
  /** True while any request is out, including a quiet refresh behind data already on screen. */
  fetching: boolean;
  reload: () => void;
  /** Fetch fresh data while still showing the current data (no loading flash). Rejects on error. */
  refresh: () => Promise<void>;
  mutate: (next: T | ((prev: T | undefined) => T)) => void;
}

export interface QueryOptions {
  /**
   * Lists with filters or pages (orders, listings, admin tables): while the rows for new filters
   * load, keep showing the old rows instead of a skeleton. Leave it off where the data drives a
   * choice (a car picker's lists), so an old list can never be picked from.
   */
  keepPrevious?: boolean;
}

export function useQuery<T>(path: string | null, params?: Params, { keepPrevious = false }: QueryOptions = {}): QueryState<T> {
  const key = path ? keyOf(path, params) : "";
  const [data, setData] = useState<T | undefined>(() => (key ? (cache.get(key) as T | undefined) : undefined));
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path) && !cache.has(key));
  const [fetching, setFetching] = useState<boolean>(Boolean(path));
  const [tick, setTick] = useState(0);
  // What is on screen and where it came from: with keepPrevious, the same endpoint with other filters
  // (another page, status, search) keeps showing its rows until the new ones arrive.
  const dataRef = useRef(data);
  dataRef.current = data;
  const shown = useRef<{ path: string | null; generation: number }>({ path: cache.has(key) ? path : null, generation });
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const keyRef = useRef(key);
  keyRef.current = key;

  useEffect(() => {
    if (!path) {
      setData(undefined);
      setLoading(false);
      setFetching(false);
      shown.current = { path: null, generation };
      return;
    }
    const controller = new AbortController();
    const cached = cache.get(key) as T | undefined;
    const keep = keepPrevious && cached === undefined && dataRef.current !== undefined && shown.current.path === path && shown.current.generation === generation;
    if (!keep) setData(cached);
    setLoading(cached === undefined && !keep);
    setFetching(true);
    setError(null);
    const startedIn = generation;
    api
      .get<T>(path, paramsRef.current, controller.signal)
      .then((result) => {
        // Asked for before a sign-in or sign-out: it may be the previous account's data. Never keep
        // or show it; the drop already told this query to fetch again for the new account.
        if (startedIn !== generation) return;
        cache.set(key, result);
        shown.current = { path, generation };
        setData(result);
        setLoading(false);
        setFetching(false);
      })
      .catch((err: unknown) => {
        if ((err as Error).name === "AbortError") return;
        setError(err instanceof ApiError ? err : new ApiError(0, "unknown", "Something went wrong."));
        setLoading(false);
        setFetching(false);
      });
    const listener = () => setTick((n) => n + 1);
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key)!.add(listener);
    return () => {
      controller.abort();
      listeners.get(key)?.delete(listener);
    };
  }, [key, path, tick, keepPrevious]);

  // Fetch again; whatever is on screen stays until the answer arrives.
  const reload = useCallback(() => {
    setTick((n) => n + 1);
  }, []);

  const refresh = useCallback(async () => {
    if (!path) return;
    const startedIn = generation;
    const result = await api.get<T>(path, paramsRef.current);
    if (startedIn !== generation) return; // signed in or out meanwhile: not this account's data
    cache.set(key, result);
    // The filters changed while this was loading (e.g. another tab picked): don't show stale rows.
    if (keyRef.current !== key) return;
    setData(result);
    setError(null);
  }, [key, path]);

  const mutate = useCallback(
    (next: T | ((prev: T | undefined) => T)) => {
      setData((prev) => {
        const value = typeof next === "function" ? (next as (p: T | undefined) => T)(prev) : next;
        cache.set(key, value);
        return value;
      });
    },
    [key],
  );

  return { data, error, loading, fetching, reload, refresh, mutate };
}

/** Debounce a fast-changing value (search-as-you-type). */
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(id);
  }, [value, delay]);
  return debounced;
}
