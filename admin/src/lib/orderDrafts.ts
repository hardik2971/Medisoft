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
    if (!Array.isArray(arr)) return [];
    const sorted = [...arr].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const seenParties = new Set<string>();
    const deduped: OrderDraft[] = [];
    for (const d of sorted) {
      if (d.partyId) {
        if (seenParties.has(d.partyId)) continue;
        seenParties.add(d.partyId);
      }
      deduped.push(d);
    }
    return deduped;
  } catch {
    return [];
  }
}

export function saveOrderDraft(draft: OrderDraft) {
  try {
    const list = loadOrderDrafts().filter(
      (d) => d.id !== draft.id && !(draft.partyId && d.partyId === draft.partyId),
    );
    const next = [draft, ...list].slice(0, 20);
    localStorage.setItem(KEY, JSON.stringify(next));
    notifyDrafts();
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function deleteOrderDraft(id: string, partyId?: string) {
  try {
    const next = loadOrderDrafts().filter(
      (d) => d.id !== id && !(partyId && d.partyId === partyId),
    );
    localStorage.setItem(KEY, JSON.stringify(next));
    notifyDrafts();
  } catch {
    // Ignore storage errors.
  }
}
