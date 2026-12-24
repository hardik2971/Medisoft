import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { useCollection, type Doc } from "./data";
import { toDate } from "./format";

export interface FinancialYearDoc {
  code: string;
  label: string;
  startYear: number;
  startKey: string;
  endKey: string;
  status: "active" | "closing" | "closed";
  isCurrent: boolean;
  stockFinalized: boolean;
  rolloverCompleted: boolean;
  prevFyCode?: string | null;
  nextFyCode?: string | null;
  totals?: Record<string, number>;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

export function fyCodeForDate(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth() + 1;
  const sy = m >= 4 ? y : y - 1;
  return `FY${sy}-${pad2((sy + 1) % 100)}`;
}

export function buildFyFromCode(code: string): FinancialYearDoc {
  const m = /^FY(\d{4})-(\d{2})$/.exec(code);
  const sy = m ? Number(m[1]) : (() => {
    const now = new Date();
    return now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  })();
  const ey = sy + 1;
  const normCode = `FY${sy}-${pad2(ey % 100)}`;
  return {
    code: normCode,
    label: `FY ${sy}-${pad2(ey % 100)}`,
    startYear: sy,
    startKey: `${sy}-04-01`,
    endKey: `${ey}-03-31`,
    status: "active",
    isCurrent: true,
    stockFinalized: false,
    rolloverCompleted: false,
    nextFyCode: `FY${ey}-${pad2((ey + 1) % 100)}`,
    prevFyCode: null,
  };
}

function docToFy(d: Doc): FinancialYearDoc {
  const fallback = buildFyFromCode(d.code || d.id);
  const startDt = toDate(d.startDate);
  const endDt = toDate(d.endDate);
  const isoIst = (dt: Date) => new Date(dt.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return {
    code: String(d.code || d.id),
    label: String(d.label || fallback.label),
    startYear: Number(d.startYear ?? fallback.startYear),
    startKey: String(d.startKey || (startDt ? isoIst(startDt) : fallback.startKey)),
    endKey: String(d.endKey || (endDt ? isoIst(endDt) : fallback.endKey)),
    status: (d.status || "active") as FinancialYearDoc["status"],
    isCurrent: Boolean(d.isCurrent),
    stockFinalized: Boolean(d.stockFinalized),
    rolloverCompleted: Boolean(d.rolloverCompleted),
    prevFyCode: d.prevFyCode ? String(d.prevFyCode) : null,
    nextFyCode: d.nextFyCode ? String(d.nextFyCode) : fallback.nextFyCode,
    totals: (d.totals ?? undefined) as Record<string, number> | undefined,
  };
}

interface FyCtx {
  fys: FinancialYearDoc[];
  selectedFy: FinancialYearDoc;
  activeFy: FinancialYearDoc;
  setSelectedFyCode: (code: string) => void;
  isClosedView: boolean;
  isFrozenView: boolean;
}

const Ctx = createContext<FyCtx>(null!);
export const useFy = () => useContext(Ctx);

const STORE_KEY = "medisoft_selected_fy";

export function FyProvider({ children }: { children: ReactNode }) {
  const fysQ = useCollection("financialYears");
  const currentCode = useMemo(() => fyCodeForDate(new Date()), []);

  const fys = useMemo<FinancialYearDoc[]>(() => {
    const list = (fysQ.data ?? []).map(docToFy);
    if (!list.length) return [buildFyFromCode(currentCode)];
    return list.sort((a, b) => b.startYear - a.startYear);
  }, [fysQ.data, currentCode]);

  const activeFy = useMemo(() => fys.find((f) => f.isCurrent) ?? fys.find((f) => f.status !== "closed") ?? fys[0], [fys]);

  const [selectedCode, setSelectedCode] = useState<string>(() => {
    try {
      return sessionStorage.getItem(STORE_KEY) || "";
    } catch {
      return "";
    }
  });

  useEffect(() => {
    if (!selectedCode || !fys.some((f) => f.code === selectedCode)) {
      setSelectedCode(activeFy.code);
    }
  }, [selectedCode, fys, activeFy.code]);

  const setSelectedFyCode = (code: string) => {
    setSelectedCode(code);
    try {
      sessionStorage.setItem(STORE_KEY, code);
    } catch {
      // ignore storage errors
    }
  };

  const selectedFy = useMemo(() => fys.find((f) => f.code === selectedCode) ?? activeFy, [fys, selectedCode, activeFy]);

  return (
    <Ctx.Provider
      value={{
        fys,
        selectedFy,
        activeFy,
        setSelectedFyCode,
        isClosedView: selectedFy.status === "closed",
        isFrozenView: selectedFy.stockFinalized === true,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
