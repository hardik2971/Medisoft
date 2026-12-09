export interface OrderDraftLine {
  productId: string;
  qty: number;
  free: number;
  discPct: number;
  rate?: number;
  customRate?: boolean;
  ptrToNet?: boolean;
}

export interface OrderDraft {
  id: string;
  partyId: string;
  partyName: string;
  mrId: string;
  rateType: string;
  ptrToNet: boolean;
  remarks: string;
  lines: OrderDraftLine[];
  estimatedTotal: number;
  updatedAt: number;
}

const KEY = "medisoft_admin_order_drafts_v1";

function notifyDrafts() {
  window.dispatchEvent(new CustomEvent("order-drafts-changed"));
}

export function loadOrderDrafts(): OrderDraft[] {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as OrderDraft[]) : [];
    return Array.isArray(arr) ? arr.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) : [];
  } catch {
    return [];
  }
}

export function saveOrderDraft(draft: OrderDraft) {
  try {
    const list = loadOrderDrafts().filter((d) => d.id !== draft.id);
    const next = [draft, ...list].slice(0, 20);
    localStorage.setItem(KEY, JSON.stringify(next));
    notifyDrafts();
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function deleteOrderDraft(id: string) {
  try {
    const next = loadOrderDrafts().filter((d) => d.id !== id);
    localStorage.setItem(KEY, JSON.stringify(next));
    notifyDrafts();
  } catch {
    // Ignore storage errors.
  }
}
