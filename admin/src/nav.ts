import {
  Banknote, BarChart3, BellRing, Landmark, Building2, CalendarClock, MapPinCheck, Settings2, ShoppingBag, Target, Truck, Wallet as WalletIcon, Database, FileSpreadsheet, HandCoins, LayoutDashboard, MapPinned, Package, Percent, Receipt, Stethoscope, Store, UserCog, Wallet, type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  desc: string;
}

export const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Overview", items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard, desc: "KPIs, charts and data health" }] },
  {
    group: "Sales",
    items: [
      { to: "/invoices", label: "Invoices & Orders", icon: Receipt, desc: "Sales bills, returns and app orders" },
      { to: "/receipts", label: "Receipts", icon: HandCoins, desc: "Cash and bank collections" },
      { to: "/outstanding", label: "Outstanding", icon: Wallet, desc: "Party balances by salesman" },
      { to: "/visits", label: "Doctor Visits", icon: MapPinCheck, desc: "Doctor calls by salesman, add visit" },
      { to: "/targets", label: "Sales Targets", icon: Target, desc: "Monthly target vs achievement per salesman" },
      { to: "/reports", label: "Reports", icon: BarChart3, desc: "9 analytical reports" },
    ],
  },
  {
    group: "Purchase & Stock",
    items: [
      { to: "/purchases", label: "Purchase Bills", icon: ShoppingBag, desc: "Supplier bills, CSV upload, batches" },
      { to: "/suppliers", label: "Purchase Parties", icon: Truck, desc: "Suppliers and payables" },
      { to: "/price-alerts", label: "Price Alerts", icon: BellRing, desc: "Batch-wise rate changes to accept" },
      { to: "/expiry", label: "Near Expiry", icon: CalendarClock, desc: "Expired and 6-month expiry batches" },
    ],
  },
  { group: "Accounts", items: [
      { to: "/cash-book", label: "Cash Book", icon: Banknote, desc: "Cash receipts & payments, cash in hand" },
      { to: "/bank-book", label: "Bank Book", icon: Landmark, desc: "Bank receipts & payments, bank balance" },
      { to: "/expenses", label: "Office Expense", icon: WalletIcon, desc: "+ receipts / − payments by category" }] },
  {
    group: "Masters",
    items: [
      { to: "/parties", label: "Parties", icon: Store, desc: "Customers, GST, DL, rate type" },
      { to: "/products", label: "Products", icon: Package, desc: "Rates, GST, stock and batches" },
      { to: "/doctors", label: "Doctors", icon: Stethoscope, desc: "Doctors and linked parties" },
      { to: "/commission", label: "Doctor Commission", icon: Percent, desc: "Doctor × party × product %" },
      { to: "/team", label: "Salesmen & Users", icon: UserCog, desc: "Logins, roles and territories" },
      { to: "/areas", label: "Areas", icon: MapPinned, desc: "Territories and doctor targets" },
      { to: "/companies", label: "Companies", icon: Building2, desc: "Firms and financial years" },
      { to: "/settings", label: "Invoice Settings", icon: Settings2, desc: "Invoice header, bank and terms" },
    ],
  },
  {
    group: "Backup Data",
    items: [
      { to: "/data", label: "Data Explorer", icon: Database, desc: "All 87 tables from both Excel backups" },
      { to: "/data/NeoSoftMaster", label: "Master DB", icon: FileSpreadsheet, desc: "Master database backup" },
      { to: "/data/MEDI202627", label: "MEDI202627", icon: FileSpreadsheet, desc: "Mediport Pharma FY 2026-27" },
    ],
  },
];

export const ALL_NAV = NAV.flatMap((g) => g.items);
