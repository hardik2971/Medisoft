import clsx from "clsx";
import { collection, getDocs } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronsLeft, CornerDownLeft, LogOut, Menu, Search, Table2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../auth";
import { db } from "../firebase";
import { ALL_NAV, NAV } from "../nav";
import { QuickCreate } from "./Forms";
import { Avatar } from "./ui";

/** Medisoft mark — gradient tile with an "M" (same artwork as /favicon.svg and the app icons). */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-label="Medisoft">
      <defs><linearGradient id="msg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#10B981" /><stop offset="1" stopColor="#0EA5E9" /></linearGradient></defs>
      <rect width="64" height="64" rx="18" fill="url(#msg)" />
      <path d="M15 46V19l17 19 17-19v27" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="50" r="3.2" fill="#fff" />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <Logo className="size-10 shrink-0 drop-shadow-[0_8px_14px_rgb(16_185_129/0.45)]" />
      {!compact && (
        <div className="leading-tight">
          <div className="text-lg font-extrabold tracking-tight"><span className="bg-gradient-to-r from-emerald-600 to-sky-600 bg-clip-text text-transparent">Medi</span>soft</div>
          <div className="text-[11px] font-medium text-muted">Admin · Mediport Pharma</div>
        </div>
      )}
    </div>
  );
}

function Sidebar({ collapsed, onCollapse, onNavigate }: { collapsed: boolean; onCollapse?: () => void; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between px-4">
        <Brand compact={collapsed} />
        {onCollapse && !collapsed && (
          <button onClick={onCollapse} className="rounded-lg p-1.5 text-muted hover:bg-slate-100" aria-label="Collapse sidebar"><ChevronsLeft className="size-4" /></button>
        )}
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-3">
        {NAV.map((g) => (
          <div key={g.group}>
            {!collapsed && <div className="mb-1.5 px-3 text-[10px] font-bold tracking-[0.14em] text-slate-400 uppercase">{g.group}</div>}
            <div className="space-y-0.5">
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.to === "/" || it.to === "/data"} onClick={onNavigate} title={collapsed ? it.label : undefined}
                  className={({ isActive }) => clsx("group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition",
                    isActive ? "text-brand-700" : "text-slate-600 hover:bg-white hover:text-ink", collapsed && "justify-center")}>
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <motion.span layoutId="nav-active" className="absolute inset-0 rounded-xl bg-white shadow-[var(--shadow-soft)] ring-1 ring-brand-100"
                          transition={{ type: "spring", stiffness: 380, damping: 32 }} />
                      )}
                      <it.icon className={clsx("relative size-[18px] shrink-0", isActive ? "text-brand-600" : "text-slate-400 group-hover:text-slate-600")} />
                      {!collapsed && <span className="relative truncate">{it.label}</span>}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
    </div>
  );
}

/** ⌘K / Ctrl+K — jump to any page or any of the raw backup tables. */
function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [tables, setTables] = useState<{ id: string; db: string; table: string; rows: number }[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setSel(0);
    setTimeout(() => input.current?.focus(), 30);
    if (!tables.length)
      getDocs(collection(db, "rawTables")).then((s) => setTables(s.docs.map((d) => ({ id: d.id, db: d.data().db, table: d.data().table, rows: d.data().rows }))));
  }, [open, tables.length]);

  const items = useMemo(() => {
    const n = q.toLowerCase();
    const pages = ALL_NAV.filter((i) => !n || `${i.label} ${i.desc}`.toLowerCase().includes(n)).map((i) => ({ key: i.to, label: i.label, sub: i.desc, icon: i.icon, to: i.to }));
    const t = tables.filter((x) => n && x.table.toLowerCase().includes(n)).slice(0, 12)
      .map((x) => ({ key: x.id, label: x.table, sub: `${x.db} · ${x.rows.toLocaleString("en-IN")} rows`, icon: Table2, to: `/data/${x.db}/${encodeURIComponent(x.table)}` }));
    return [...pages, ...t];
  }, [q, tables]);

  const go = (to: string) => {
    nav(to);
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[70] bg-slate-900/30 p-4 pt-[12vh] backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className="mx-auto w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5" initial={{ scale: 0.95, y: -10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.97, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search className="size-5 text-slate-400" />
              <input ref={input} value={q} placeholder="Jump to a page or data table…" className="h-14 flex-1 bg-transparent text-[15px] outline-none"
                onChange={(e) => { setQ(e.target.value); setSel(0); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
                  if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
                  if (e.key === "Enter" && items[sel]) go(items[sel].to);
                  if (e.key === "Escape") onClose();
                }} />
              <kbd className="rounded-md border border-line px-1.5 py-0.5 text-[10px] font-bold text-muted">ESC</kbd>
            </div>
            <div className="max-h-[50vh] overflow-y-auto p-2">
              {items.map((it, i) => (
                <button key={it.key} onMouseEnter={() => setSel(i)} onClick={() => go(it.to)}
                  className={clsx("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition", i === sel ? "bg-brand-50" : "hover:bg-slate-50")}>
                  <it.icon className={clsx("size-[18px]", i === sel ? "text-brand-600" : "text-slate-400")} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{it.label}</div>
                    <div className="truncate text-xs text-muted">{it.sub}</div>
                  </div>
                  {i === sel && <CornerDownLeft className="size-4 text-brand-500" />}
                </button>
              ))}
              {!items.length && <div className="p-6 text-center text-sm text-muted">No results</div>}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default function Layout() {
  const { profile, logout } = useAuth();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const current = [...ALL_NAV].sort((a, b) => b.to.length - a.to.length).find((n) => (n.to === "/" ? loc.pathname === "/" : loc.pathname.startsWith(n.to)));

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <motion.aside animate={{ width: collapsed ? 84 : 272 }} transition={{ type: "spring", stiffness: 300, damping: 32 }}
        className="hidden shrink-0 border-r border-white/70 bg-white/55 backdrop-blur-xl lg:block" onDoubleClick={() => collapsed && setCollapsed(false)}>
        <Sidebar collapsed={collapsed} onCollapse={() => setCollapsed(true)} />
      </motion.aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobile && (
          <>
            <motion.div className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobile(false)} />
            <motion.aside className="fixed inset-y-0 left-0 z-50 w-72 bg-white shadow-2xl lg:hidden" initial={{ x: -300 }} animate={{ x: 0 }} exit={{ x: -300 }} transition={{ type: "spring", stiffness: 320, damping: 32 }}>
              <Sidebar collapsed={false} onNavigate={() => setMobile(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-white/70 bg-white/60 px-4 backdrop-blur-xl lg:px-8">
          <button className="rounded-lg p-2 text-muted hover:bg-slate-100 lg:hidden" onClick={() => setMobile(true)} aria-label="Menu"><Menu className="size-5" /></button>
          {collapsed && (
            <button className="hidden rounded-lg p-2 text-muted hover:bg-slate-100 lg:block" onClick={() => setCollapsed(false)} aria-label="Expand sidebar"><Menu className="size-5" /></button>
          )}
          <div className="hidden min-w-0 text-sm sm:block">
            <span className="text-muted">Admin</span>
            <span className="mx-2 text-slate-300">/</span>
            <span className="font-semibold">{current?.label ?? "Data"}</span>
          </div>
          <button onClick={() => setPalette(true)} className="ml-auto flex w-full max-w-xs items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-sm text-slate-400 transition hover:border-brand-200">
            <Search className="size-4" /> <span className="flex-1 text-left">Quick search…</span>
            <kbd className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">Ctrl K</kbd>
          </button>
          <QuickCreate />
          <div className="flex items-center gap-2.5 pl-2">
            <Avatar name={profile?.name ?? "A"} size={36} />
            <div className="hidden leading-tight md:block">
              <div className="text-sm font-bold">{profile?.name}</div>
              <div className="text-[11px] text-muted capitalize">{profile?.role}</div>
            </div>
            <button onClick={logout} className="rounded-lg p-2 text-muted transition hover:bg-rose-50 hover:text-rose-600" title="Sign out"><LogOut className="size-[18px]" /></button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto">
          <AnimatePresence mode="wait">
            <motion.div key={loc.pathname} initial={{ opacity: 0, y: 14, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -8, filter: "blur(4px)" }} transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }} className="mx-auto max-w-[1500px] p-4 lg:p-8">
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </div>
  );
}
