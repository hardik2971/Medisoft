import clsx from "clsx";
import { collection, doc, getDocs, onSnapshot, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, CalendarClock, Check, ChevronsLeft, CornerDownLeft, Lock, LogOut, Menu, MessageSquare, Search, Table2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../auth";
import { db } from "../firebase";
import { notifyChanged, type Doc } from "../lib/data";
import { useFy } from "../lib/fy";
import { ALL_NAV, NAV } from "../nav";
import { FloatingCalculators } from "./FloatingCalculators";
import { QuickCreate } from "./Forms";
import { Avatar, Toast } from "./ui";

/** Mediport icon mark rendered from /mediport-icon-192.png. */
export function Logo({ className }: { className?: string }) {
  return (
    <img
      src="/mediport-icon-192.png"
      alt="Mediport Pharma"
      className={clsx("object-contain select-none", className)}
    />
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <div className="flex items-center justify-center">
        <Logo className="size-8 shrink-0 drop-shadow-[0_4px_8px_rgb(10_99_151/0.22)]" />
      </div>
    );
  }
  return (
    <div className="flex items-center">
      <img
        src="/mediport.svg"
        alt="Mediport Pharma Pvt. Ltd."
        className="h-10 w-auto max-w-[185px] object-contain select-none"
      />
    </div>
  );
}

function Sidebar({ collapsed, onCollapse, onNavigate }: { collapsed: boolean; onCollapse?: () => void; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center justify-between px-3">
        <Brand compact={collapsed} />
        {onCollapse && !collapsed && (
          <button onClick={onCollapse} className="rounded-lg p-1 text-muted hover:bg-slate-100" aria-label="Collapse sidebar"><ChevronsLeft className="size-4" /></button>
        )}
      </div>
      <nav
        className="flex-1 space-y-2.5 overflow-y-auto px-2 py-2"
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>("a[href]")];
          const idx = links.indexOf(document.activeElement as HTMLAnchorElement);
          if (idx < 0) return;
          e.preventDefault();
          const next = (idx + (e.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
          links[next]?.focus();
        }}
      >
        {NAV.map((g) => (
          <div key={g.group}>
            {!collapsed && <div className="mb-1 px-2.5 text-[9.5px] font-bold tracking-[0.12em] text-slate-400 uppercase">{g.group}</div>}
            <div className="space-y-0.5">
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.to === "/" || it.to === "/data"} onClick={onNavigate} title={collapsed ? it.label : undefined}
                  className={({ isActive }) => clsx("group relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition",
                    isActive ? "text-brand-700" : "text-slate-600 hover:bg-white hover:text-ink", collapsed && "justify-center")}>
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <motion.span layoutId="nav-active" className="absolute inset-0 rounded-lg bg-white shadow-[var(--shadow-soft)] ring-1 ring-brand-100"
                          transition={{ type: "spring", stiffness: 380, damping: 32 }} />
                      )}
                      <it.icon className={clsx("relative size-4 shrink-0", isActive ? "text-brand-600" : "text-slate-400 group-hover:text-slate-600")} />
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

function ChatHeaderButton() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setUnread(0);
      return;
    }
    const q = query(collection(db, "chats"), where("memberIds", "array-contains", uid));
    return onSnapshot(q, (snap) => {
      let count = 0;
      snap.forEach((d) => {
        const data = d.data() as Record<string, any>;
        const cnt = Number(data.unreadCounts?.[uid] ?? 0);
        if (cnt > 0) {
          count += cnt;
        } else {
          const lastAt = data.lastMessageAt?.toDate?.()?.getTime?.() ?? 0;
          const sender = String(data.lastSenderId || "");
          const seen = data.lastReadAt?.[uid]?.toDate?.()?.getTime?.() ?? 0;
          if (lastAt > 0 && sender && sender !== uid && lastAt > seen) count += 1;
        }
      });
      setUnread(count);
    });
  }, [user?.uid]);

  return (
    <button
      type="button"
      onClick={() => navigate("/chat")}
      className={clsx(
        "relative rounded-lg border p-1.5 transition",
        unread > 0
          ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
          : "border-line bg-white text-muted hover:bg-slate-50",
      )}
      title={unread > 0 ? `${unread} unread chat(s)` : "Team Chat"}
      aria-label="Team Chat"
    >
      <MessageSquare className="size-4" />
      {unread > 0 && (
        <span className="absolute -top-1.5 -right-1.5 grid min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] leading-4 font-extrabold text-white shadow">
          {unread}
        </span>
      )}
    </button>
  );
}

function PendingPartyBell({ onToast }: { onToast: (msg: string) => void }) {
  const { profile, user } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState<Doc[]>([]);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const seenIdsRef = useRef<Set<string> | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  useEffect(() => {
    const q = query(collection(db, "parties"), where("approval", "==", "pending"));
    return onSnapshot(q, (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Doc)
        .filter((p) => p.active !== false);
      const nextIds = new Set(list.map((p) => p.id));
      if (seenIdsRef.current !== null) {
        const newlyAdded = list.filter((p) => !seenIdsRef.current!.has(p.id));
        if (newlyAdded.length > 0) {
          onToast(`New party pending approval: ${newlyAdded[0].name}`);
          notifyChanged("parties");
        }
      }
      seenIdsRef.current = nextIds;
      setPending(list);
    });
  }, [onToast]);

  const approveOne = async (p: Doc) => {
    setBusyId(p.id);
    try {
      await updateDoc(doc(db, "parties", p.id), {
        approval: "approved",
        approvedBy: profile?.uid ?? user?.uid ?? "",
        approvedAt: serverTimestamp(),
      });
      notifyChanged("parties");
      onToast(`${p.name} approved ✓`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={clsx(
          "relative rounded-lg border p-1.5 transition",
          pending.length > 0
            ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
            : "border-line bg-white text-muted hover:bg-slate-50",
        )}
        title={pending.length > 0 ? `${pending.length} new party approval(s) pending` : "Notifications"}
        aria-label="Party approval notifications"
      >
        <Bell className="size-4" />
        {pending.length > 0 && (
          <span className="absolute -top-1.5 -right-1.5 grid min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] leading-4 font-extrabold text-white shadow">
            {pending.length}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.97 }}
            className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-line bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-line bg-amber-50/70 px-3.5 py-2.5">
              <div className="text-xs font-extrabold text-amber-950">New Party Approvals ({pending.length})</div>
              <button
                type="button"
                onClick={() => { setOpen(false); navigate("/parties?approval=pending"); }}
                className="text-[11px] font-bold text-brand-700 hover:underline"
              >
                Open Parties →
              </button>
            </div>
            <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
              {pending.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted">No pending new party approvals.</div>
              ) : (
                pending.map((p) => (
                  <div key={p.id} className="flex items-start justify-between gap-2 p-3 hover:bg-slate-50">
                    <button
                      type="button"
                      onClick={() => { setOpen(false); navigate("/parties?approval=pending"); }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-bold text-ink">{p.name}</div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        {[p.partyType || "Medical", p.areaName, p.mrName ? `by ${p.mrName}` : ""].filter(Boolean).join(" · ")}
                      </div>
                      <div className="mt-0.5 text-[10.5px] font-semibold text-amber-800">
                        Rate: {String(p.rateType || "net").toUpperCase()}{p.scheme ? ` · ${p.scheme}` : ""}{p.gstNo ? ` · GST ${p.gstNo}` : ""}
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => approveOne(p)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Check className="size-3" /> Approve
                    </button>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function Layout() {
  const { profile, logout } = useAuth();
  const { fys, selectedFy, activeFy, setSelectedFyCode, isClosedView } = useFy();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);
  const [bellToast, setBellToast] = useState<string | null>(null);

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
      <motion.aside animate={{ width: collapsed ? 64 : 224 }} transition={{ type: "spring", stiffness: 300, damping: 32 }}
        className="hidden shrink-0 border-r border-white/70 bg-white/60 backdrop-blur-xl lg:block" onDoubleClick={() => collapsed && setCollapsed(false)}>
        <Sidebar collapsed={collapsed} onCollapse={() => setCollapsed(true)} />
      </motion.aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobile && (
          <>
            <motion.div className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobile(false)} />
            <motion.aside className="fixed inset-y-0 left-0 z-50 w-64 bg-white shadow-2xl lg:hidden" initial={{ x: -300 }} animate={{ x: 0 }} exit={{ x: -300 }} transition={{ type: "spring", stiffness: 320, damping: 32 }}>
              <Sidebar collapsed={false} onNavigate={() => setMobile(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2.5 border-b border-white/70 bg-white/65 px-3 backdrop-blur-xl lg:px-5">
          <button className="rounded-lg p-1.5 text-muted hover:bg-slate-100 lg:hidden" onClick={() => setMobile(true)} aria-label="Menu"><Menu className="size-4" /></button>
          {collapsed && (
            <button className="hidden rounded-lg p-1.5 text-muted hover:bg-slate-100 lg:block" onClick={() => setCollapsed(false)} aria-label="Expand sidebar"><Menu className="size-4" /></button>
          )}
          <div className="hidden min-w-0 text-[13px] sm:block">
            <span className="text-muted">Admin</span>
            <span className="mx-1.5 text-slate-300">/</span>
            <span className="font-semibold">{current?.label ?? "Data"}</span>
          </div>
          <button onClick={() => setPalette(true)} className="ml-auto flex w-full max-w-[240px] items-center gap-2 rounded-lg border border-line bg-white px-2.5 py-1 text-[13px] text-slate-400 transition hover:border-brand-200">
            <Search className="size-3.5" /> <span className="flex-1 text-left">Quick search…</span>
            <kbd className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-bold text-slate-500">⌘K</kbd>
          </button>
          <div className="hidden items-center gap-1.5 rounded-lg border border-line bg-white px-2 py-1 sm:flex">
            <CalendarClock className="size-3.5 text-brand-600" />
            <select
              aria-label="Financial year switcher"
              value={selectedFy.code}
              onChange={(e) => setSelectedFyCode(e.target.value)}
              className="bg-transparent text-xs font-bold text-ink outline-none"
            >
              {fys.map((f) => (
                <option key={f.code} value={f.code}>
                  {f.label} ({f.status === "closed" ? "Closed 🔒" : f.stockFinalized ? "Frozen 🔒" : "Active"})
                </option>
              ))}
            </select>
          </div>
          <ChatHeaderButton />
          {!isClosedView && <PendingPartyBell onToast={setBellToast} />}
          {!isClosedView && <QuickCreate />}
          <div className="flex items-center gap-2 pl-1">
            <Avatar name={profile?.name ?? "A"} size={30} />
            <div className="hidden leading-tight md:block">
              <div className="text-[13px] font-bold">{profile?.name}</div>
              <div className="text-[10px] text-muted capitalize">{profile?.role}</div>
            </div>
            <button onClick={logout} className="rounded-lg p-1.5 text-muted transition hover:bg-rose-50 hover:text-rose-600" title="Sign out"><LogOut className="size-4" /></button>
          </div>
        </header>

        {isClosedView && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs font-bold text-amber-900">
            <span className="flex items-center gap-1.5">
              <Lock className="size-3.5 text-amber-700" />
              Viewing {selectedFy.label} ({selectedFy.startKey} – {selectedFy.endKey}) — Closed Financial Year (Read-Only)
            </span>
            {activeFy.code !== selectedFy.code && (
              <button type="button" onClick={() => setSelectedFyCode(activeFy.code)} className="rounded-lg bg-amber-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-800">
                Switch to {activeFy.label}
              </button>
            )}
          </div>
        )}

        <main className="flex-1 overflow-y-auto">
          <AnimatePresence mode="wait">
            <motion.div key={loc.pathname} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }} className="w-full p-3 lg:px-5 lg:py-4">
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <FloatingCalculators />
      <Toast message={bellToast} onDone={() => setBellToast(null)} />
    </div>
  );
}
