import type { Doc } from "./data";

export type PartyVisibilityMode = "own" | "all" | "selected";

export interface MrSaleRule {
  mode?: "all" | "onlySelected";
  blockedProductIds?: string[];
  allowedProductIds?: string[];
  blockedCompanies?: string[];
  allowedCompanies?: string[];
  canGenerateBill?: boolean;
  canAdvanceStage?: boolean;
  allowCalculator?: boolean;
  partyMode?: PartyVisibilityMode;
  allowedPartyIds?: string[];
  showAllOutstanding?: boolean;
}

export interface SaleControlsConfig {
  mode?: "all" | "onlySelected";
  allowedProductIds?: string[];
  blockedCompanies?: string[];
  blockBelowMargin?: boolean;
  minMarginPct?: number;
  mrRules?: Record<string, MrSaleRule>;
}

/** Returns whether a product is allowed for sale globally and (when given) for a specific salesman. */
export function isProductSaleAllowed(p: Doc, controls?: SaleControlsConfig | null, mrId?: string): boolean {
  if (!p || p.active === false || p.saleBlocked === true) return false;
  if (mrId && Array.isArray(p.blockedMrIds) && p.blockedMrIds.includes(mrId)) return false;

  const sc = controls ?? {};
  const co = String(p.company ?? "").trim().toLowerCase();
  const globalBlockedCos = new Set((sc.blockedCompanies ?? []).map((c) => String(c).trim().toLowerCase()));
  if (co && globalBlockedCos.has(co)) return false;

  if (sc.mode === "onlySelected") {
    const allowed = new Set(sc.allowedProductIds ?? []);
    if (!allowed.has(p.id)) return false;
  }

  if (mrId && sc.mrRules?.[mrId]) {
    const r = sc.mrRules[mrId];
    if (Array.isArray(r.blockedProductIds) && r.blockedProductIds.includes(p.id)) return false;
    const mrBlockedCos = new Set((r.blockedCompanies ?? []).map((c) => String(c).trim().toLowerCase()));
    if (co && mrBlockedCos.has(co)) return false;
    if (r.mode === "onlySelected") {
      const aProds = new Set(r.allowedProductIds ?? []);
      const aCos = new Set((r.allowedCompanies ?? []).map((c) => String(c).trim().toLowerCase()));
      if (!aProds.has(p.id) && !(co && aCos.has(co))) return false;
    }
  }
  return true;
}
