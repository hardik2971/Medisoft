import { motion } from "framer-motion";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { AuthProvider, isAdminRole, useAuth } from "./auth";
import { FormsProvider } from "./components/Forms";
import Layout, { Brand } from "./components/Layout";
import { Skeleton } from "./components/ui";
import { FyProvider } from "./lib/fy";
import Login from "./pages/Login";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const YearEndClosing = lazy(() => import("./pages/YearEndClosing"));
const DrReward = lazy(() => import("./pages/DrReward"));
const Reports = lazy(() => import("./pages/Reports"));
const Chat = lazy(() => import("./pages/Chat"));
const Sales = import("./pages/Sales");
const Masters = import("./pages/Masters");
const Explorer = import("./pages/Explorer");
const Invoices = lazy(() => Sales.then((m) => ({ default: m.Invoices })));
const DeliveryReport = lazy(() => import("./pages/DeliveryReport").then((m) => ({ default: m.DeliveryReport })));
const SaleReturns = lazy(() => Sales.then((m) => ({ default: m.SaleReturns })));
const Receipts = lazy(() => Sales.then((m) => ({ default: m.Receipts })));
const Samples = lazy(() => import("./pages/Samples").then((m) => ({ default: m.Samples })));
const Outstanding = lazy(() => Sales.then((m) => ({ default: m.Outstanding })));
const Parties = lazy(() => Masters.then((m) => ({ default: m.Parties })));
const Products = lazy(() => Masters.then((m) => ({ default: m.Products })));
const Doctors = lazy(() => Masters.then((m) => ({ default: m.Doctors })));
const Commission = lazy(() => Masters.then((m) => ({ default: m.Commission })));
const Team = lazy(() => Masters.then((m) => ({ default: m.Team })));
const Areas = lazy(() => Masters.then((m) => ({ default: m.Areas })));
const Companies = lazy(() => Masters.then((m) => ({ default: m.Companies })));
const Visits = lazy(() => import("./pages/Visits"));
const PurchaseP = import("./pages/Purchase");
const AccountsP = import("./pages/Accounts");
const Purchases = lazy(() => PurchaseP.then((m) => ({ default: m.Purchases })));
const PurchaseReturns = lazy(() => PurchaseP.then((m) => ({ default: m.PurchaseReturns })));
const PurchaseOrders = lazy(() => import("./pages/PurchaseOrders").then((m) => ({ default: m.PurchaseOrders })));
const Suppliers = lazy(() => PurchaseP.then((m) => ({ default: m.Suppliers })));
const Batches = lazy(() => PurchaseP.then((m) => ({ default: m.Batches })));
const PriceAlerts = lazy(() => PurchaseP.then((m) => ({ default: m.PriceAlerts })));
const Expiry = lazy(() => PurchaseP.then((m) => ({ default: m.Expiry })));
const Expenses = lazy(() => AccountsP.then((m) => ({ default: m.Expenses })));
const Targets = lazy(() => AccountsP.then((m) => ({ default: m.Targets })));
const Settings = lazy(() => AccountsP.then((m) => ({ default: m.Settings })));
const DataExplorer = lazy(() => Explorer.then((m) => ({ default: m.Explorer })));
const TableView = lazy(() => Explorer.then((m) => ({ default: m.TableView })));

function Splash() {
  return (
    <div className="grid h-full place-items-center">
      <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="flex flex-col items-center gap-5">
        <Brand />
        <div className="h-1 w-40 overflow-hidden rounded-full bg-slate-200">
          <motion.div className="h-full w-1/3 rounded-full bg-gradient-to-r from-emerald-500 to-sky-500" animate={{ x: ["-100%", "300%"] }} transition={{ repeat: Infinity, duration: 1.1, ease: "easeInOut" }} />
        </div>
      </motion.div>
    </div>
  );
}

function Guard() {
  const { ready, user, profile } = useAuth();
  if (!ready) return <Splash />;
  if (!user || !isAdminRole(profile?.role)) return <Navigate to="/login" replace />;
  return <FyProvider><FormsProvider><Layout /></FormsProvider></FyProvider>;
}

const page = (el: React.ReactNode) => <Suspense fallback={<div className="space-y-4"><Skeleton className="h-14 w-72" /><Skeleton className="h-40" /><Skeleton className="h-96" /></div>}>{el}</Suspense>;

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Guard />}>
            <Route index element={page(<Dashboard />)} />
            <Route path="invoices" element={page(<Invoices />)} />
            <Route path="delivery-report" element={page(<DeliveryReport />)} />
            <Route path="sale-returns" element={page(<SaleReturns />)} />
            <Route path="samples" element={page(<Samples />)} />
            <Route path="receipts" element={page(<Receipts />)} />
            <Route path="outstanding" element={page(<Outstanding />)} />
            <Route path="reports" element={page(<Reports />)} />
            <Route path="chat" element={page(<Chat />)} />
            <Route path="parties" element={page(<Parties />)} />
            <Route path="products" element={page(<Products />)} />
            <Route path="batches" element={page(<Batches />)} />
            <Route path="doctors" element={page(<Doctors />)} />
            <Route path="commission" element={page(<Commission />)} />
            <Route path="dr-reward" element={page(<DrReward />)} />
            <Route path="team" element={page(<Team />)} />
            <Route path="areas" element={page(<Areas />)} />
            <Route path="companies" element={page(<Companies />)} />
            <Route path="year-end" element={page(<YearEndClosing />)} />
            <Route path="visits" element={page(<Visits />)} />
            <Route path="purchase-orders" element={page(<PurchaseOrders />)} />
            <Route path="purchases" element={page(<Purchases />)} />
            <Route path="purchase-returns" element={page(<PurchaseReturns />)} />
            <Route path="suppliers" element={page(<Suppliers />)} />
            <Route path="price-alerts" element={page(<PriceAlerts />)} />
            <Route path="expiry" element={page(<Expiry />)} />
            <Route path="cash-book" element={<Navigate to="/expenses" replace />} />
            <Route path="bank-book" element={<Navigate to="/expenses" replace />} />
            <Route path="expenses" element={page(<Expenses />)} />
            <Route path="targets" element={page(<Targets />)} />
            <Route path="settings" element={page(<Settings />)} />
            <Route path="data" element={page(<DataExplorer />)} />
            <Route path="data/:dbId" element={page(<DataExplorer />)} />
            <Route path="data/:dbId/:table" element={page(<TableView />)} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
