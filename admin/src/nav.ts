import {
  Award, BarChart3, BellRing, Building2, CalendarCheck2, CalendarClock, ClipboardList, FlaskConical, Layers, MapPinCheck, MessageSquare, RotateCcw, Settings2, ShoppingBag, Target, Truck, Wallet as WalletIcon, Database, FileSpreadsheet, HandCoins, LayoutDashboard, MapPinned, Package, Percent, Receipt, Stethoscope, Store, UserCog, Wallet, type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  desc: string;
}

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Overview",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, desc: "KPIs, charts and data health" },
      { to: "/price-alerts", label: "Alerts", icon: BellRing, desc: "Orders, returns, collections & price changes" },
      { to: "/chat", label: "Team Chat", icon: MessageSquare, desc: "Chat with all salesmen & groups" },
      { to: "/reports", label: "Reports", icon: BarChart3, desc: "9 analytical reports" },
    ],
  },
  {
    group: "Sales",
    items: [
      { to: "/invoices", label: "Invoices & Orders", icon: Receipt, desc: "Sales bills and app orders" },
      { to: "/delivery-report", label: "Delivery Report", icon: Truck, desc: "Select delivery person, pending & delivered bills" },
      { to: "/sale-returns", label: "Sale Returns", icon: RotateCcw, desc: "Customer credit notes & return bills" },
      { to: "/samples", label: "Sample", icon: FlaskConical, desc: "MR-wise sample vouchers (stock & profit cost only)" },
      { to: "/receipts", label: "Receipts", icon: HandCoins, desc: "Cash and bank collections" },
      { to: "/outstanding", label: "Outstanding", icon: Wallet, desc: "Party balances by salesman" },
      { to: "/visits", label: "Doctor Visits", icon: MapPinCheck, desc: "Doctor calls by salesman, add visit" },
      { to: "/targets", label: "Sales Targets", icon: Target, desc: "Monthly target vs achievement per salesman" },
    ],
  },
  {
    group: "Purchase & Stock",
    items: [
      { to: "/purchase-orders", label: "Purchase Orders", icon: ClipboardList, desc: "A→B stock/sale matrix, Draft/Confirm & PDF/Excel" },
      { to: "/purchases", label: "Purchase Bills", icon: ShoppingBag, desc: "Supplier bills, CSV upload, batches" },
      { to: "/purchase-returns", label: "Purchase Returns", icon: RotateCcw, desc: "Supplier debit notes, expired & damaged returns" },
      { to: "/suppliers", label: "Purchase Parties", icon: Truck, desc: "Suppliers and payables" },
      { to: "/expiry", label: "Near Expiry", icon: CalendarClock, desc: "Expired and 6-month expiry batches" },
    ],
  },
  {
    group: "Accounts",
    items: [
      { to: "/expenses", label: "Expense", icon: WalletIcon, desc: "Cash & bank receipts, expenses, transfers and balances" },
    ],
  },
  {
    group: "Doctor",
    items: [
      { to: "/doctors", label: "Doctors", icon: Stethoscope, desc: "Doctors and linked parties" },
      { to: "/commission", label: "Commission", icon: Percent, desc: "Doctor × party × product %" },
      { to: "/dr-reward", label: "Reward", icon: Award, desc: "Final doctor commission across all linked parties" },
    ],
  },
  {
    group: "Masters",
    items: [
      { to: "/parties", label: "Parties", icon: Store, desc: "Customers, GST, DL, rate type" },
      { to: "/products", label: "Products", icon: Package, desc: "Product master, rates & sale control" },
      { to: "/batches", label: "Batches", icon: Layers, desc: "Batch-wise MRP, rates, landing cost & stock" },
      { to: "/team", label: "Salesmen & Access", icon: UserCog, desc: "Logins, companies allowed & bill permissions" },
      { to: "/areas", label: "Areas", icon: MapPinned, desc: "Territories and doctor targets" },
      { to: "/companies", label: "Companies", icon: Building2, desc: "Firms and financial years" },
      { to: "/year-end", label: "Year-End Closing", icon: CalendarCheck2, desc: "Stock tally, freeze & new FY rollover" },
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
