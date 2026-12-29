import { collection, getDocs, orderBy, query, Timestamp, where, type QueryConstraint } from "firebase/firestore";
import { useCallback, useEffect, useState } from "react";

import { db } from "../firebase";

export type Doc = Record<string, any> & { id: string };

/** Session cache so moving between pages doesn't re-read the same master collections. */
const cache = new Map<string, Doc[]>();
const inflight = new Map<string, Promise<Doc[]>>();

async function load(key: string, path: string, constraints: QueryConstraint[]): Promise<Doc[]> {
  if (cache.has(key)) return cache.get(key)!;
  if (!inflight.has(key)) {
    inflight.set(
      key,
      getDocs(query(collection(db, path), ...constraints))
        .then((s) => {
          const rows = s.docs.map((d) => ({ id: d.id, ...d.data() }));
          cache.set(key, rows);
          return rows;
        })
        .finally(() => inflight.delete(key)),
    );
  }
  return inflight.get(key)!;
}

let dashboardDirty = false;

/** Marks the Admin Dashboard cache stale so the next visit passes force=true. */
export function markDashboardDirty() {
  dashboardDirty = true;
}

/** Returns whether client-side mutations occurred since the last Dashboard load, resetting the flag. */
export function consumeDashboardDirty(): boolean {
  const dirty = dashboardDirty;
  dashboardDirty = false;
  return dirty;
}

export function invalidate(prefix: string) {
  for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k);
}

/** Call after a write: drops the cache and makes every mounted table on that collection reload. */
export function notifyChanged(...prefixes: string[]) {
  dashboardDirty = true;
  prefixes.forEach(invalidate);
  window.dispatchEvent(new CustomEvent("data-changed", { detail: prefixes }));
}

/** Loads a whole collection once per session (masters: parties, products, doctors, users, areas …). */
export function useCollection(path: string, constraints: QueryConstraint[] = [], key = path) {
  const [data, setData] = useState<Doc[] | null>(cache.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setError(null);
    load(key, path, constraints)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  useEffect(() => {
    const on = (e: Event) => {
      if (((e as CustomEvent).detail as string[]).some((p) => key.startsWith(p))) setTick((t) => t + 1);
    };
    window.addEventListener("data-changed", on);
    return () => window.removeEventListener("data-changed", on);
  }, [key]);
  const refresh = useCallback(() => {
    invalidate(key);
    setData(null);
    setTick((t) => t + 1);
  }, [key]);
  return { data, error, loading: !data && !error, refresh };
}

/** Date-ranged query (orders by createdAt, payments by date …). */
export function useRange(path: string, field: string, from: string, to: string, extra: QueryConstraint[] = []) {
  const start = Timestamp.fromDate(new Date(from + "T00:00:00+05:30"));
  const end = Timestamp.fromDate(new Date(to + "T23:59:59+05:30"));
  return useCollection(path, [where(field, ">=", start), where(field, "<=", end), orderBy(field, "desc"), ...extra], `${path}|${field}|${from}|${to}`);
}

export const byId = (rows: Doc[] | null) => new Map((rows ?? []).map((r) => [r.id, r]));
