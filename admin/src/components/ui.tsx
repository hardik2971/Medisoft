import clsx from "clsx";
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "framer-motion";
import { Inbox, X, type LucideIcon } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { initials, inrShort, num } from "../lib/format";

export const GRADIENTS = {
  emerald: "from-emerald-500 to-sky-500",
  violet: "from-violet-500 to-indigo-500",
  amber: "from-amber-400 to-orange-500",
  rose: "from-rose-500 to-fuchsia-500",
  sky: "from-sky-500 to-cyan-400",
  slate: "from-slate-600 to-slate-800",
} as const;
export type Tone = keyof typeof GRADIENTS;

export function PageHeader({ title, subtitle, icon: Icon, actions, tone = "emerald" }: { title: string; subtitle?: ReactNode; icon?: LucideIcon; actions?: ReactNode; tone?: Tone }) {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-4">
      {Icon && (
        <motion.div initial={{ scale: 0.6, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 18 }}
          className={clsx("grid size-12 place-items-center rounded-2xl bg-gradient-to-br text-white shadow-lg", GRADIENTS[tone])}>
          <Icon className="size-6" />
        </motion.div>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay, ease: [0.22, 1, 0.36, 1] }} className={clsx("card", className)}>
      {children}
    </motion.div>
  );
}

export function AnimatedNumber({ value, money = false }: { value: number; money?: boolean }) {
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => (money ? inrShort(v) : num(Math.round(v))));
  useEffect(() => {
    const c = animate(mv, value, { duration: 1.4, ease: [0.16, 1, 0.3, 1] });
    return () => c.stop();
  }, [value, mv]);
  return <motion.span>{text}</motion.span>;
}

export function StatCard({ label, value, money, icon: Icon, tone = "emerald", hint, delay = 0, onClick }: {
  label: string; value: number; money?: boolean; icon: LucideIcon; tone?: Tone; hint?: ReactNode; delay?: number; onClick?: () => void;
}) {
  return (
    <motion.button type="button" onClick={onClick} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -4, boxShadow: "var(--shadow-lift)" }} whileTap={{ scale: 0.98 }}
      className="card group relative overflow-hidden p-5 text-left">
      <div className={clsx("absolute -top-10 -right-10 size-32 rounded-full bg-gradient-to-br opacity-10 transition group-hover:opacity-20", GRADIENTS[tone])} />
      <div className={clsx("grid size-11 place-items-center rounded-xl bg-gradient-to-br text-white shadow-md", GRADIENTS[tone])}>
        <Icon className="size-5" />
      </div>
      <div className="mt-4 text-[21px] leading-tight font-extrabold tracking-tight text-ink tabular-nums break-words xl:text-[23px]"><AnimatedNumber value={value} money={money} /></div>
      <div className="mt-1.5 text-sm font-medium text-muted">{label}</div>
      {hint && <div className="mt-2 text-xs text-slate-400">{hint}</div>}
    </motion.button>
  );
}

const BADGE: Record<string, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  amber: "bg-amber-50 text-amber-700 ring-amber-200",
  red: "bg-rose-50 text-rose-700 ring-rose-200",
  blue: "bg-sky-50 text-sky-700 ring-sky-200",
  violet: "bg-violet-50 text-violet-700 ring-violet-200",
  gray: "bg-slate-100 text-slate-600 ring-slate-200",
};
export function Badge({ children, color = "gray" }: { children: ReactNode; color?: keyof typeof BADGE }) {
  return <span className={clsx("chip ring-1", BADGE[color])}>{children}</span>;
}
export const statusColor = (s?: string): keyof typeof BADGE =>
  s === "billed" ? "blue" : s === "ready" ? "violet" : s === "dispatched" ? "amber" : s === "delivered" ? "green" : s === "cancelled" ? "red" : s === "pending" ? "amber" : s === "approved" ? "green" : s === "rejected" ? "red" : "gray";
export const ORDER_FLOW = ["pending", "billed", "ready", "dispatched", "delivered"] as const;
export const FLOW_LABEL: Record<string, string> = { pending: "Order placed", billed: "Billed", ready: "Product ready", dispatched: "Dispatched", delivered: "Delivered", cancelled: "Cancelled" };

const AV = ["from-emerald-400 to-sky-500", "from-violet-400 to-indigo-500", "from-amber-400 to-orange-500", "from-rose-400 to-fuchsia-500", "from-sky-400 to-cyan-400"];
export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const i = [...(name || "?")].reduce((a, c) => a + c.charCodeAt(0), 0) % AV.length;
  return (
    <span className={clsx("inline-grid shrink-0 place-items-center rounded-full bg-gradient-to-br font-bold text-white ring-2 ring-white", AV[i])} style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {initials(name || "?")}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("shimmer rounded-xl", className)} />;
}

export function Empty({ title = "Nothing here yet", message, icon: Icon = Inbox }: { title?: string; message?: string; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <motion.div animate={{ y: [0, -6, 0] }} transition={{ repeat: Infinity, duration: 2.4, ease: "easeInOut" }} className="grid size-16 place-items-center rounded-2xl bg-brand-50 text-brand-500">
        <Icon className="size-7" />
      </motion.div>
      <div className="mt-4 font-bold text-ink">{title}</div>
      {message && <div className="mt-1 max-w-sm text-sm text-muted">{message}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: string }) {
  return <div className="card border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-700">⚠ {error}</div>;
}

/** Right-side slide-over panel for record details. */
export function Drawer({ open, onClose, title, subtitle, children, width = 560 }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; width?: number }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-white shadow-2xl" style={{ maxWidth: width }}
            initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 300, damping: 32 }}>
            <div className="flex items-start gap-3 border-b border-line px-6 py-5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-extrabold">{title}</div>
                {subtitle && <div className="text-sm text-muted">{subtitle}</div>}
              </div>
              <button onClick={onClose} className="rounded-xl p-2 text-muted transition hover:bg-slate-100 hover:text-ink" aria-label="Close"><X className="size-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Modal({ open, onClose, title, subtitle, width, children }: { open: boolean; onClose: () => void; title: string; subtitle?: string; width?: number; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-900/30 p-4 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className="card my-auto max-h-[90vh] w-full max-w-lg overflow-y-auto bg-white p-6" style={width ? { maxWidth: width } : undefined} initial={{ scale: 0.92, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 26 }} onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold">{title}</h3>
                {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
              </div>
              <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-slate-100"><X className="size-5" /></button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function KV({ label, value }: { label: string; value: ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex gap-4 border-b border-slate-100 py-2.5 text-sm last:border-0">
      <div className="w-36 shrink-0 text-muted">{label}</div>
      <div className="min-w-0 flex-1 font-semibold break-words text-ink">{value}</div>
    </div>
  );
}

export function ChartCard({ title, subtitle, children, className, delay = 0, action }: { title: string; subtitle?: string; children: ReactNode; className?: string; delay?: number; action?: ReactNode }) {
  return (
    <Card className={clsx("p-5", className)} delay={delay}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="font-bold text-ink">{title}</div>
          {subtitle && <div className="text-xs text-muted">{subtitle}</div>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDone, 2800);
    return () => clearTimeout(t);
  }, [message, onDone]);
  return createPortal(
    <AnimatePresence>
      {message && (
        <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
          className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-xl bg-ink px-5 py-3 text-sm font-semibold text-white shadow-2xl">
          {message}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
