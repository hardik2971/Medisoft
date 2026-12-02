# Medisoft — Field force, sales, purchase & accounts platform

Flutter app (Android / iOS / Web) on Firebase (Auth + Firestore + Cloud Functions), built from the
three handwritten requirement sheets and the NeoSoft master database export
(`NeoSoftMedicalInventoryMaster_db_Tables.xlsx`).

Live:
- MR app (light theme): https://neosoftmedicalinventory.web.app
- Admin panel: https://neosoftmedicalinventory-admin.web.app (admin / superadmin roles only)

```
admin/          Admin panel (React 19 + Vite + Tailwind 4 + Framer Motion + Recharts), deployed to hosting target "admin"
app/            Flutter app (Riverpod, go_router with custom animated transitions, premium dark-glass UI)
functions/      Cloud Functions API (TypeScript, region asia-south1)
tools/seed/     Excel → Firestore importer + first admin login
firestore.rules / firestore.indexes.json / firebase.json
```

## Modules (from the requirement notes)

| Area | What it does |
|---|---|
| **Doctor (Dr. visit)** | Add / edit doctor: name, mobile, degree, speciality, address, area, no. of OPD, birthdate, anniversary, location, email, related party + commission %. Birthday/anniversary alerts on dashboard. |
| **Visits** | Add visit (doctor, date, time, note, products detailed), "Other DR" for unlisted doctors, visit history date-to-date (salesman filter for admins). |
| **Tour plan (TP)** | Monthly calendar, day-wise plan. Select one or more areas for a day → that area's doctors are added automatically → untick / add others. Area coverage shows planned vs pending per area (Botad 50, Vinchhiya 15, Paliyad 10, Gadhada 5). Visits auto-tick the plan. |
| **Dashboard** | Today's TP doctors with their related party's outstanding, KPIs, 7-day sales trend, quick actions. |
| **Parties** | Add billing party: name, contact, address, area, discount, GST, PAN, DL 1/2, rate Net/Retail, type (Medical/Doctor/Hospital), related doctor. Edit locks the party name. |
| **Orders** | Place order: party → Net/PTR → products. Adding a product shows the party's last 4–5 purchases of it. Product last-history → tap to re-order. Pending orders can be updated. Rates always come from the product master (server-side), so a master rate change applies automatically. Admin marks billed/cancelled. |
| **Outstanding** | Salesman-wise all parties, receive payment, share per party or whole report (WhatsApp etc.). |
| **Reports** | Date-wise sale (salesman-wise), Product+Party, Salesman+Product, Top selling, Non-billed parties, Doctor commission, Party analysis (monthly), Outstanding, Visit summary — all with chart, table and share. |
| **Masters** | Products (admin), Areas + doctor targets, Users/salesmen (admin creates logins, assigns areas), Companies (imported from Excel). |

**Admin panel create/edit:** the "+ New" menu in the top bar (and buttons on Invoices, Parties, Doctors and Doctor Visits) opens
Place order (with party product history; can be placed for a chosen salesman), New / edit party (name locked after creation),
Add / edit doctor, and Add visit (for a salesman; ticks that day's tour plan).

**Round 3 (purchase, stock & accounts):**
- **Order flow** — Order placed → Bill (invoice no. `A-n`, stock allocated batch-wise, nearest expiry first, expired skipped) → Product ready → Dispatched (transport / LR no.) → Delivered, with a timeline. Cancel reverses stock and outstanding.
- **Invoice print / PDF** — tax invoice in the Mediport format (HSN, Mfg, Pack, Exp, Batch, MRP, Qty, Free, Rate, Disc, Taxable, GST, outstanding bills, bank, terms). Header/bank/terms from `settings/invoice` (Admin → Invoice Settings).
- **Rates** — PTR = MRP − retail margin (default 23.81 %), PTS = PTR − wholesale margin (default 10 %). Party rate type Net / PTR / PTS, party scheme (10+1 …) auto-adds free qty. Parties added (or rate/scheme changed) by a salesman need admin approval before ordering.
- **Purchase** — purchase parties (`suppliers`), purchase bills (`savePurchase`, manual or CSV upload), batches only created from purchase bills, batch-wise price-change alerts (`decidePriceAlert` → accept updates the product master). Product master has purchase rate, margins, landing cost, sale / purchase GST (0/5/12/18/28), discount.
- **Near expiry** — all batches with stock expiring within 6 months, and expired stock.
- **Office expense** — + receipt / − payment entries by category (Doctor activity, Doctor CUT, Donation, Interest, Office expense, Salary, Transport, + add new).
- **Sales targets** — admin sets a monthly amount per salesman (`targets/{mrId}_{yyyy-MM}`); `getTargets` / dashboard show achievement (billed sales).
- Import: `node --max-old-space-size=4096 tools/seed/import_inventory.js --patch-invoices` (FAPRD batches, FAPAR-11 suppliers, FAPURCOD/FAPUR purchase bills, COMP invoice settings, expense categories).

**Cash Book & Bank Book** (Admin → Accounts): two separate books in `bookEntries` (book = cash | bank, type = receipt | payment),
each with its own opening balance (`cashBankAccounts`), receipts and payments shown separately, day book with running balance, closing balance.
Imported from NeoSoft FACB (`tools/seed/import_books.js`). New entries: manual receipt / payment (`postBookEntry` — sale party adjusts
outstanding, purchase party adjusts payable, expense also lands in Office Expense), contra cash ↔ bank (posts in both books),
party receipts from the app (`recordPayment`: Cash → Cash Book, other modes → Bank Book) and Office Expense entries (trigger `onExpenseCreated`).

Roles: **admin / superadmin** (everything), **manager** (sees all salesmen), **mr** (own orders/plans; reports auto-scoped to self).

## Cloud Functions API

| Callable | Purpose |
|---|---|
| `resolveLogin` | Sign in with legacy NeoSoft username (dakshil, manish, …) |
| `createUser`, `updateUser` | Admin user management |
| `placeOrder` | Create/update order, server pricing, order numbering, last-5 product history |
| `setOrderStatus` | Billed (adds outstanding) / cancelled (reverses) |
| `recordPayment` | Receipt, reduces outstanding |
| `getReport` | 9 report types (see above) |
| `getDashboard` | KPIs + trend |

Orders, payments, history, counters and user profiles are **write-protected** in `firestore.rules` — only the functions write them.

## Excel import — what maps where

The workbook is the NeoSoft *master/config* DB (companies, users, states, categories, parameters).
It does **not** contain products, parties or doctors (those live in each company DB), so they are created in the app
(or use `--demo` for sample data).

| Sheet | Firestore |
|---|---|
| CompanyMaster | `companies/{COMP_NO}` (password/credential columns skipped) |
| StateMaster | `states/{code}` |
| ProductCategory | `productCategories` (used in product master) |
| USERS | `legacyUsers` (no passwords); optional logins with `--legacy-password` |

## Setup

1. **Create the Firebase project** (Blaze plan is required for Cloud Functions), enable *Authentication → Email/Password* and *Firestore* (region `asia-south1`).
2. Point the repo at it: edit `.firebaserc` (`neosoft-mr` → your project id) or run `firebase use --add`.
3. **Configure the app** (replaces the placeholder `app/lib/firebase_options.dart`):
   ```bash
   dart pub global activate flutterfire_cli
   cd app && flutterfire configure --project=<project-id>
   ```
4. **Deploy backend**:
   ```bash
   cd functions && npm install && cd ..
   firebase deploy --only firestore,functions
   ```
5. **Import Excel + create admin** (service-account key from *Project settings → Service accounts*):
   ```powershell
   cd tools/seed; npm install
   $env:GOOGLE_APPLICATION_CREDENTIALS="serviceAccount.json"
   node seed.js --admin-email you@company.com --admin-password "ChangeMe!123" --demo
   # optional: also create logins for the legacy NeoSoft users with a temporary password
   node seed.js --legacy-password "Temp@123"
   ```
6. **Import a company database export** (e.g. `MEDI202627.xlsx` — areas, salesmen, doctors, products + rates,
   parties + outstanding, invoices, receipts, doctor commission rules; replaces the demo data; safe to re-run):
   ```powershell
   cd tools/seed
   $env:GOOGLE_APPLICATION_CREDENTIALS="..\..\secret\neosoftmedicalinventory-firebase.json"
   node --max-old-space-size=4096 import_company.js --excel ..\..\MEDI202627.xlsx   # add --dry-run to preview
   ```
7. **Full Excel backup for the Admin Data Explorer** (every sheet of both workbooks, row for row; password columns masked):
   ```powershell
   node --max-old-space-size=6144 import_raw.js            # or --only MEDI202627
   ```
8. **Admin panel**: `cd admin && npm install && npm run dev` (local) · deploy: `npm run build && firebase deploy --only hosting:admin`
9. **Run**: `cd app && flutter run` (or `flutter build web && firebase deploy --only hosting`).

## Not yet done / next steps
- No automated tests yet, and the backend has not been run end-to-end (the emulators need Java, which is not installed on this machine).
- Product/party/doctor data from the per-company NeoSoft SQL databases is not imported; a sync from the desktop app (e.g. scheduled export → Firestore) is the natural next step.
- GPS capture for visits, push notifications for TP/order approval, and PDF invoice export are not included.
