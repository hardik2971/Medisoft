import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Award,
  BadgePercent,
  BookOpen,
  Building2,
  ClipboardCheck,
  FileCheck2,
  FileSpreadsheet,
  FileWarning,
  History,
  Landmark,
  Layers,
  ListChecks,
  Medal,
  PackageSearch,
  ReceiptIndianRupee,
  RotateCcw,
  Scale,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  UserCheck,
  Users,
  UserX,
  Wallet,
} from "lucide-react";

export type ReportCategoryId =
  | "sales"
  | "salesman"
  | "returns"
  | "purchase"
  | "stock"
  | "books"
  | "finance";

export type FilterKey =
  | "mr"
  | "party"
  | "supplier"
  | "product"
  | "mfg"
  | "bookType"
  | "returnType"
  | "isCash"
  | "cashBook"
  | "bankBook"
  | "ledger"
  | "vouchType"
  | "inactiveDays"
  | "nonMovingOnly"
  | "hideZeroStock"
  | "includeReturns"
  | "includeStockInPnl"
  | "commOverride"
  | "gstJson";

export interface ReportDef {
  num: number;
  type: string;
  title: string;
  desc: string;
  category: ReportCategoryId;
  icon: LucideIcon;
  tone: string;
  adminOnly?: boolean;
  salesmanScoped?: boolean;
  filters: FilterKey[];
  subTabs?: Array<{ id: string; label: string }>;
}

export const REPORT_CATEGORIES: Array<{ id: "all" | ReportCategoryId; label: string }> = [
  { id: "all", label: "All (27)" },
  { id: "sales", label: "Sales & Party" },
  { id: "salesman", label: "Salesman & Comm." },
  { id: "returns", label: "Returns" },
  { id: "purchase", label: "Purchase" },
  { id: "stock", label: "Stock & Ledger" },
  { id: "books", label: "Books & Outstanding" },
  { id: "finance", label: "GST, P&L & Audit" },
];

export const REPORTS: ReportDef[] = [
  // A. Sales & Party
  {
    num: 1,
    type: "salesmanProductSale",
    title: "Salesman wise Sale (with Product)",
    desc: "Bill-by-bill product lines grouped by salesman",
    category: "sales",
    icon: Users,
    tone: "emerald",
    salesmanScoped: true,
    filters: ["mr", "party", "product", "mfg", "bookType"],
  },
  {
    num: 2,
    type: "monthPartySale",
    title: "Month wise Sale - Party wise",
    desc: "Monthly sale totals grouped by party (salesman filtered)",
    category: "sales",
    icon: Building2,
    tone: "sky",
    salesmanScoped: true,
    filters: ["mr", "party", "bookType"],
  },
  {
    num: 3,
    type: "monthSalesmanSale",
    title: "Month wise Sale - Salesman (Excl. GST)",
    desc: "Monthly pre-GST gross sale totals per salesman",
    category: "sales",
    icon: TrendingUp,
    tone: "teal",
    salesmanScoped: true,
    filters: ["mr", "bookType", "includeReturns"],
  },
  {
    num: 4,
    type: "unregPartySale",
    title: "Monthwise Sale - Unregistered / Retail Party",
    desc: "Invoice & challan sales to retail/unregistered parties",
    category: "sales",
    icon: ShoppingBag,
    tone: "amber",
    adminOnly: true,
    filters: ["party", "bookType"],
  },
  {
    num: 5,
    type: "regPartySale",
    title: "Monthwise Sale - Registered Party",
    desc: "Tax invoices to GSTIN-registered tax parties",
    category: "sales",
    icon: ShieldCheck,
    tone: "blue",
    adminOnly: true,
    filters: ["party", "bookType"],
  },
  {
    num: 11,
    type: "prodPartyList",
    title: "Product + Partywise List Report",
    desc: "Detailed item purchase history per party & rate",
    category: "sales",
    icon: ListChecks,
    tone: "violet",
    filters: ["mr", "party", "product", "mfg"],
  },
  {
    num: 12,
    type: "monthProdPartyFY",
    title: "Monthwise Product & Party Sale (FY)",
    desc: "Manufacturer → Product → Party × Month full FY breakdown",
    category: "sales",
    icon: FileSpreadsheet,
    tone: "indigo",
    filters: ["mfg", "product", "party", "mr"],
  },
  {
    num: 15,
    type: "noBillParties",
    title: "No Bill Party List (Last 90 Days)",
    desc: "Inactive parties with zero billing over N days",
    category: "sales",
    icon: UserX,
    tone: "slate",
    filters: ["mr", "inactiveDays"],
  },

  // B. Salesman & Commission
  {
    num: 13,
    type: "salesmanCommission",
    title: "Salesman Commission Report",
    desc: "Pre-GST bill totals × configured salesman %",
    category: "salesman",
    icon: BadgePercent,
    tone: "violet",
    salesmanScoped: true,
    filters: ["mr", "isCash", "includeReturns", "commOverride"],
  },
  {
    num: 14,
    type: "salesmanTopProducts",
    title: "Salesman wise Top Selling Product",
    desc: "Highest moving products by Qty & pre-GST value",
    category: "salesman",
    icon: Medal,
    tone: "rose",
    salesmanScoped: true,
    filters: ["mr", "mfg"],
  },

  // C. Returns
  {
    num: 6,
    type: "saleReturnProdParty",
    title: "Sales-Return Product + Party wise",
    desc: "Credit notes with batch, normal/expired/damaged & salesman",
    category: "returns",
    icon: RotateCcw,
    tone: "amber",
    salesmanScoped: true,
    filters: ["mr", "party", "product", "mfg", "returnType"],
  },
  {
    num: 7,
    type: "saleReturnParty",
    title: "Party wise Sale-Return Report",
    desc: "Credit note summary per party with GST & Net amount",
    category: "returns",
    icon: FileWarning,
    tone: "orange",
    filters: ["mr", "party", "returnType"],
  },
  {
    num: 10,
    type: "purchaseReturnParty",
    title: "Partywise Purchase Return Report",
    desc: "Debit notes & expired/damaged returns to suppliers",
    category: "returns",
    icon: RotateCcw,
    tone: "rose",
    adminOnly: true,
    filters: ["supplier"],
  },

  // D. Purchase
  {
    num: 8,
    type: "purchaseParty",
    title: "Partywise Purchase Report",
    desc: "Supplier bills with GSTIN, CGST, SGST, IGST & Round Off",
    category: "purchase",
    icon: ShoppingCart,
    tone: "sky",
    adminOnly: true,
    filters: ["supplier"],
  },
  {
    num: 9,
    type: "purchaseProdParty",
    title: "Party + Product wise Purchase Report",
    desc: "Batch-level purchase items grouped by supplier",
    category: "purchase",
    icon: Award,
    tone: "cyan",
    adminOnly: true,
    filters: ["supplier", "product", "mfg"],
  },

  // E. Stock & Product Ledger
  {
    num: 19,
    type: "stockSummary",
    title: "Stock Report (Product-wise)",
    desc: "Opening, Purchase, Sales, Returns & Closing + 90d Non-Moving",
    category: "stock",
    icon: PackageSearch,
    tone: "emerald",
    filters: ["mfg", "product", "inactiveDays", "nonMovingOnly", "hideZeroStock"],
  },
  {
    num: 20,
    type: "stockBatchwise",
    title: "Stock Report - Batchwise",
    desc: "Batch & expiry stock statement + 90d Non-Moving yellow highlight",
    category: "stock",
    icon: Layers,
    tone: "teal",
    filters: ["mfg", "product", "inactiveDays", "nonMovingOnly", "hideZeroStock"],
  },
  {
    num: 21,
    type: "productLedger",
    title: "Product Ledger Report",
    desc: "Chronological inward/outward stock movements per product",
    category: "stock",
    icon: Activity,
    tone: "blue",
    filters: ["product"],
  },

  // F. Books, Ledger & Outstanding
  {
    num: 16,
    type: "ledgerListwise",
    title: "Ledger Report ListWise",
    desc: "Full Dr/Cr statement with Opening Balance, PAN & GSTIN",
    category: "books",
    icon: BookOpen,
    tone: "indigo",
    filters: ["ledger"],
  },
  {
    num: 17,
    type: "cashBook",
    title: "Cash Book Report",
    desc: "Cash receipts & withdrawals with running balance",
    category: "books",
    icon: Wallet,
    tone: "emerald",
    adminOnly: true,
    filters: ["cashBook"],
  },
  {
    num: 18,
    type: "bankBook",
    title: "Bank Book Report",
    desc: "Bank deposits & payments with cheque/UTR ref & running balance",
    category: "books",
    icon: Landmark,
    tone: "sky",
    adminOnly: true,
    filters: ["bankBook"],
  },
  {
    num: 22,
    type: "partyOutstanding",
    title: "Partywise Outstanding Report",
    desc: "Unpaid bills per party with aging days & running balance",
    category: "books",
    icon: ReceiptIndianRupee,
    tone: "rose",
    filters: ["mr", "party", "inactiveDays"],
  },
  {
    num: 23,
    type: "salesmanOutstanding",
    title: "Salesman - Partywise Outstanding",
    desc: "Salesman → Party hierarchy with aging & grand totals",
    category: "books",
    icon: UserCheck,
    tone: "orange",
    salesmanScoped: true,
    filters: ["mr", "party", "inactiveDays"],
  },

  // G. Audit Logs, Govt GST & Financial Statements
  {
    num: 24,
    type: "entryDetails",
    title: "Entry Details Report",
    desc: "All Add / Edit / Delete voucher log with user & machine",
    category: "finance",
    icon: History,
    tone: "slate",
    adminOnly: true,
    filters: ["vouchType", "mr"],
  },
  {
    num: 25,
    type: "billEditLog",
    title: "Log Report (Changed Bill Entries)",
    desc: "Only edited & deleted bills with previous vs new amount",
    category: "finance",
    icon: ClipboardCheck,
    tone: "amber",
    adminOnly: true,
    filters: ["vouchType", "mr"],
  },
  {
    num: 26,
    type: "gstGovt",
    title: "GST Report - Govt. Format",
    desc: "GSTR-1 (B2B/B2CS/CDNR/HSN), Purchase ITC, GSTR-3B + JSON",
    category: "finance",
    icon: FileCheck2,
    tone: "blue",
    adminOnly: true,
    filters: ["gstJson"],
    subTabs: [
      { id: "b2b", label: "GSTR-1 B2B" },
      { id: "b2cs", label: "GSTR-1 B2CS" },
      { id: "cdnr", label: "GSTR-1 CDNR (Returns)" },
      { id: "hsn", label: "HSN Summary" },
      { id: "purchaseItc", label: "Purchase ITC" },
      { id: "gstr3b", label: "GSTR-3B Summary" },
    ],
  },
  {
    num: 27,
    type: "financialStatements",
    title: "P&L A/C, Trial Balance & Balance Sheet",
    desc: "Two-sided Trading & P&L, Trial Balance & Balance Sheet",
    category: "finance",
    icon: Scale,
    tone: "violet",
    adminOnly: true,
    filters: ["includeStockInPnl"],
    subTabs: [
      { id: "tradingPnl", label: "Trading & P&L A/C" },
      { id: "trialBalance", label: "Trial Balance" },
      { id: "balanceSheet", label: "Balance Sheet" },
    ],
  },
];
