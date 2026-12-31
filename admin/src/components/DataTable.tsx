import clsx from "clsx";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { downloadCsv } from "../lib/format";
import { DateInput } from "./DateInput";
import { Empty, Skeleton } from "./ui";

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  /** value used for sorting & search (defaults to row[key]) */
  value?: (row: T) => unknown;
  /** optional formatted value specifically for CSV export (defaults to value) */
  exportValue?: (row: T) => unknown;
  align?: "right" | "center";
  width?: number;
}

interface Props<T> {
  rows: T[] | null;
  columns: Column<T>[];
  onRowClick?: (row: T) => void;
  onRowDoubleClick?: (row: T) => void;
  onRowEnter?: (row: T) => void;
  pageSize?: number;
  searchPlaceholder?: string;
  exportName?: string;
  toolbar?: ReactNode;
  initialSort?: { key: string; dir: "asc" | "desc" };
  footer?: (rows: T[]) => ReactNode;
  selectedIds?: Set<string>;
  onToggleSelect?: (row: T) => void;
  onToggleSelectAll?: (visibleRows: T[], checked: boolean) => void;
  isSelectable?: (row: T) => boolean;
  renderExpanded?: (row: T) => ReactNode;
  search?: string;
  onSearchChange?: (q: string) => void;
}

/** Client-side table: instant search across all columns, sort, paging, CSV export. */
export function DataTable<T extends Record<string, any>>({ rows, columns, onRowClick, onRowDoubleClick, onRowEnter, pageSize = 25, searchPlaceholder = "Search…", exportName, toolbar, initialSort, footer, selectedIds, onToggleSelect, onToggleSelectAll, isSelectable, renderExpanded, search, onSearchChange }: Props<T>) {
  const [innerQ, setInnerQ] = useState("");
  const q = search !== undefined ? search : innerQ;
  const setQ = (next: string) => {
    if (onSearchChange) onSearchChange(next);
    if (search === undefined) setInnerQ(next);
  };
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(0);
  const [activeRow, setActiveRow] = useState(-1);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const lastClickRef = useRef<{ id: string; at: number } | null>(null);
  const lastTriggerAtRef = useRef(0);
  const val = (c: Column<T>, r: T) => (c.value ? c.value(r) : r[c.key]);

  const fireDoubleClick = (r: T, i: number) => {
    const now = Date.now();
    if (now - lastTriggerAtRef.current < 250) return;
    lastTriggerAtRef.current = now;
    lastClickRef.current = null;
    setActiveRow(i);
    onRowDoubleClick?.(r);
  };

  const filtered = useMemo(() => {
    if (!rows) return [];
    const needle = q.trim().toLowerCase();
    let out = needle ? rows.filter((r) => columns.some((c) => String(val(c, r) ?? "").toLowerCase().includes(needle))) : rows.slice();
    if (sort) {
      const c = columns.find((x) => x.key === sort.key);
      if (c) {
        out = out.sort((a, b) => {
          const x = val(c, a), y = val(c, b);
          const r = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "en", { numeric: true });
          return sort.dir === "asc" ? r : -r;
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, sort, columns]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const p = Math.min(page, pages - 1);
  const slice = filtered.slice(p * pageSize, p * pageSize + pageSize);

  useEffect(() => {
    setActiveRow(-1);
  }, [p, q, rows]);

  const focusRow = (idx: number) => {
    if (!slice.length) return;
    const clamped = Math.min(Math.max(0, idx), slice.length - 1);
    setActiveRow(clamped);
    const tr = rowRefs.current[clamped];
    tr?.focus();
    tr?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-2.5">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-400" />
          <input
            className="input pl-8"
            placeholder={searchPlaceholder}
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && slice.length) {
                e.preventDefault();
                focusRow(0);
              }
            }}
          />
        </div>
        {toolbar}
        {exportName && (
          <button
            className="btn-ghost"
            disabled={!filtered.length}
            onClick={() => {
              const expCols = columns.filter((c) => c.label.trim().length > 0);
              downloadCsv(
                exportName,
                filtered.map((r) =>
                  Object.fromEntries(
                    expCols.map((c) => [c.key, c.exportValue ? c.exportValue(r) : val(c, r)]),
                  ),
                ),
                expCols.map((c) => ({ key: c.key, label: c.label })),
              );
            }}
          >
            <Download className="size-3.5" /> Export
          </button>
        )}
      </div>
      <div className="max-h-[calc(100vh-225px)] min-h-48 overflow-auto">
        <table className="w-full border-separate border-spacing-0">
          <thead>
            <tr>
              {onToggleSelect && (
                <th className="th w-9 text-center">
                  {onToggleSelectAll && (() => {
                    const selectable = slice.filter((r) => !isSelectable || isSelectable(r));
                    const allChecked = selectable.length > 0 && selectable.every((r) => selectedIds?.has(String(r.id)));
                    return (
                      <input
                        type="checkbox"
                        aria-label="Select all visible rows"
                        checked={allChecked}
                        onChange={(e) => onToggleSelectAll(selectable, e.target.checked)}
                        className="size-4 cursor-pointer accent-emerald-600"
                      />
                    );
                  })()}
                </th>
              )}
              {columns.map((c) => (
                <th
                  key={c.key}
                  tabIndex={0}
                  className={clsx("th focus:bg-slate-100 focus:outline-none", c.align === "right" && "text-right", c.align === "center" && "text-center")}
                  style={{ width: c.width }}
                  onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: "asc" }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: "asc" }));
                    }
                  }}
                >
                  <span className="inline-flex items-center gap-1">
                    {c.label}
                    {sort?.key === c.key && (sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!rows &&
              Array.from({ length: 8 }).map((_, i) => (
                <tr key={i}>{onToggleSelect && <td className="td w-9" />}{columns.map((c) => <td key={c.key} className="td"><Skeleton className="h-4 w-full max-w-40" /></td>)}</tr>
              ))}
            {slice.map((r, i) => {
              const expanded = renderExpanded?.(r);
              return (
                <Fragment key={(r.id as string) ?? i}>
                  <tr
                    ref={(el) => { rowRefs.current[i] = el; }}
                    tabIndex={0}
                    onFocus={() => setActiveRow(i)}
                    onClick={() => {
                      setActiveRow(i);
                      onRowClick?.(r);
                      if (onRowDoubleClick) {
                        const rowId = String((r.id as string) ?? i);
                        const now = Date.now();
                        const prev = lastClickRef.current;
                        if (prev && prev.id === rowId && now - prev.at <= 450) {
                          fireDoubleClick(r, i);
                        } else {
                          lastClickRef.current = { id: rowId, at: now };
                        }
                      }
                    }}
                    onDoubleClick={() => fireDoubleClick(r, i)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        focusRow(i + 1);
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        focusRow(i - 1);
                      } else if (e.key === "Enter" && e.target === e.currentTarget && (onRowEnter || onRowDoubleClick || onRowClick)) {
                        e.preventDefault();
                        (onRowEnter ?? onRowDoubleClick ?? onRowClick)!(r);
                      } else if (e.key === "PageDown" && p < pages - 1) {
                        e.preventDefault();
                        setPage(p + 1);
                      } else if (e.key === "PageUp" && p > 0) {
                        e.preventDefault();
                        setPage(p - 1);
                      }
                    }}
                    className={clsx(
                      "transition-colors hover:bg-emerald-50/80 focus:outline-none",
                      selectedIds?.has(String(r.id)) && "bg-emerald-50/70",
                      activeRow === i && "bg-emerald-200/80 text-emerald-950 ring-1 ring-inset ring-emerald-500/70 hover:bg-emerald-200/90 focus:bg-emerald-200/90",
                      (onRowClick || onRowDoubleClick) && "cursor-pointer",
                      onRowDoubleClick && "select-none",
                    )}
                  >
                    {onToggleSelect && (
                      <td className="td w-9 text-center" onClick={(e) => e.stopPropagation()}>
                        {(!isSelectable || isSelectable(r)) && (
                          <input
                            type="checkbox"
                            aria-label="Select row"
                            checked={!!selectedIds?.has(String(r.id))}
                            onChange={() => onToggleSelect(r)}
                            className="size-4 cursor-pointer accent-emerald-600"
                          />
                        )}
                      </td>
                    )}
                    {columns.map((c) => (
                      <td key={c.key} className={clsx("td", c.align === "right" && "text-right tabular-nums", c.align === "center" && "text-center")}>
                        {c.render ? c.render(r) : String(val(c, r) ?? "—")}
                      </td>
                    ))}
                  </tr>
                  {expanded && (
                    <tr className="bg-slate-50/80">
                      <td colSpan={columns.length + (onToggleSelect ? 1 : 0)} className="border-b border-line px-4 py-3">
                        {expanded}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {rows && !filtered.length && <Empty title="No matching records" message={q ? `Nothing matches “${q}”.` : undefined} />}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-xs text-muted">
        <span>
          {filtered.length ? `${p * pageSize + 1}–${Math.min(filtered.length, (p + 1) * pageSize)} of ` : ""}
          <b className="text-ink">{filtered.length.toLocaleString("en-IN")}</b> records
        </span>
        {footer && rows && <div className="flex-1">{footer(filtered)}</div>}
        <div className="ml-auto flex items-center gap-1">
          <button className="btn-ghost px-2 py-1" disabled={p === 0} onClick={() => setPage(p - 1)}><ChevronLeft className="size-3.5" /></button>
          <span className="px-1.5">Page {p + 1} / {pages}</span>
          <button className="btn-ghost px-2 py-1" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}><ChevronRight className="size-3.5" /></button>
        </div>
      </div>
    </div>
  );
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  const today = new Date();
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const fy = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  const presets: [string, string, string][] = [
    ["Today", iso(today), iso(today)],
    ["This month", iso(new Date(today.getFullYear(), today.getMonth(), 1)), iso(today)],
    ["Last month", iso(new Date(today.getFullYear(), today.getMonth() - 1, 1)), iso(new Date(today.getFullYear(), today.getMonth(), 0))],
    ["This FY", `${fy}-04-01`, iso(today)],
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex items-center gap-0.5 rounded-lg border border-line bg-white p-0.5">
        {presets.map(([l, f, t]) => (
          <button key={l} onClick={() => onChange(f, t)} className={clsx("rounded-md px-2 py-1 text-[11px] font-semibold transition", from === f && to === t ? "bg-brand-500 text-white shadow" : "text-muted hover:bg-slate-100")}>
            {l}
          </button>
        ))}
      </div>
      <DateInput className="w-auto py-1 text-xs" value={from} onChange={(f) => f && onChange(f, f > to ? f : to)} required />
      <span className="text-xs text-muted">→</span>
      <DateInput className="w-auto py-1 text-xs" value={to} onChange={(t) => t && onChange(t < from ? t : from, t)} required />
    </div>
  );
}
