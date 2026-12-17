# Medisoft — Manual Test Plan (Field-Level & Functional Testing)

> **દસ્તાવેજનો હેતુ:** આ મેન્યુઅલ ટેસ્ટ પ્લાન QA / Tester માટે તૈયાર કરેલ છે. તેમાં **Admin Panel** અને **MR Salesman App** ના દરેક પેજ, દરેક મોડલ/ફોર્મની **દરેક Field (ફિલ્ડ-બાય-ફિલ્ડ વેલિડેશન)** તેમજ **સંપૂર્ણ Functionality (બિઝનેસ વર્કફ્લો, સ્ટોક, લેજર, વટાવ, CN, રિપોર્ટ્સ)** ના ટેસ્ટ કેસ સામેલ છે.  
> **ભાષા શૈલી:** સ્પષ્ટ ગુજરાતી સૂચનાઓ + સોફ્ટવેરના એક્ઝેક્ટ English Field/Button નામો (`Backticks` માં).

---

## ૧. Test Scope, Environment & Roles (ટેસ્ટ સ્કોપ અને પૂર્વતૈયારી)

### ૧.૧ In-Scope Modules
1. **Authentication & Shell:** Admin Login (`/login`), Quick Search (`⌘K` / `Ctrl+K`), Global `+ New`, Keyboard Navigation (`Tab`, `Enter`, `Up/Down Arrow`, `Esc`), Floating `Calculator` (`GST Calc` & `Scheme Calc`).
2. **Overview:** Dashboard (`/`), Alerts (`/price-alerts` — 5 alert types), Reports (`/reports` — 27 reports + CSV/Excel/PDF Export).
3. **Sales:** Invoices & Orders (`/invoices` — Order, Bill, Batch Split, Edit Bill, Dispatch, Sale Return `SR-x`), Receipts (`/receipts` — Collection, CN Setup, Vatav, Pending Approvals, WhatsApp), Outstanding (`/outstanding`), Doctor Visits (`/visits`), Sales Targets (`/targets`).
4. **Purchase & Stock:** Purchase Bills (`/purchases` — New/Edit/CSV/History, Purchase Return `PR-x` + Charges), Purchase Parties (`/suppliers` — Payment, Advance, PR CN Setup), Batches (`/batches`), Near Expiry (`/expiry`).
5. **Accounts:** Expense (`/expenses` — Cash Book, Bank Book, Office Expense, Combined, Vatav Section, Categories).
6. **Doctor:** Doctors (`/doctors`), Commission (`/commission`), Reward (`/dr-reward`).
7. **Masters & Backup:** Parties (`/parties`), Products (`/products`), Salesmen & Access (`/team`), Areas (`/areas`), Companies (`/companies`), Invoice Settings (`/settings`), Backup Data (`/data` — 87 tables).
8. **MR Salesman Flutter App:** Login, Catalog Filtering (Company Visibility), Place Order, Add Party, Collection Entry, Doctor Visits, Tour Plan, Near Expiry, Office Expense.

### ૧.૨ Test Environment & Pre-Requisites
| ક્રમ | પૂર્વતૈયારી (Pre-Condition) | ટેસ્ટરની તપાસ |
|---|---|---|
| 1 | Admin Panel URL (Local / Staging) | બ્રાઉઝર (Chrome/Edge Desktop) પર ખુલે છે અને Console Error વગર લોડ થાય છે. |
| 2 | Admin Test Account | `Admin` રોલ ધરાવતું એકાઉન્ટ લોગિન માટે ઉપલબ્ધ છે. |
| 3 | Salesman Test Account (MR App) | `Salesman` રોલ ધરાવતા ઓછામાં ઓછા 2 યુઝર (`Salesmen & Access` માં બનાવેલ Username/Password). |
| 4 | Sample Master Data | ઓછામાં ઓછી 2 Companies, 3 Products (Multiple Batches — 1 Near Expiry, 1 Normal, 1 Zero Stock), 2 Sale Parties (`Net` અને `PTR 10+1` સ્કીમ વાળી), 2 Suppliers, 2 Doctors. |

---

## ૨. Login, Global Header, Keyboard & Floating Calculators

### ૨.૧ Field-Level Testing — Login & Floating Calculator
| ID | સ્ક્રીન / વિભાગ | Field / Control | પ્રકાર & જરૂરિયાત | ટેસ્ટ ઇનપુટ / એક્શન | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|---|
| FL-01 | Login (`/login`) | `Username` / Email | Required Text | ખાલી છોડી `Sign in` દબાવો | વેલિડેશન એરર બતાવવી જોઈએ, લોગિન ન થવું જોઈએ. | ☐ |
| FL-02 | Login (`/login`) | `Password` | Required Masked | ખોટો પાસવર્ડ નાખો | યોગ્ય Auth Error મેસેજ આવવો જોઈએ, `/` ડેશબોર્ડ ન ખૂલે. | ☐ |
| FL-03 | Login (`/login`) | Role Guard | Access Control | MR `Salesman` યુઝરથી Admin Login કરો | Admin Panel માં પ્રવેશ અટકાવવો (`isAdminRole` check). | ☐ |
| FL-04 | Header | `Quick search` (`⌘K` / `Ctrl+K`) | Search Input | `⌘K` દબાવી `Parties` કે ટેબલ નામ લખો | તુરંત મેચિંગ પેજ/ટેબલ લિસ્ટ દેખાય, `Arrow` + `Enter` થી પેજ ખૂલે. | ☐ |
| FL-05 | Global Keyboard | `Tab` / `Enter` / `Up-Down Arrow` / `Esc` | Navigation | કોઈપણ ફોર્મમાં `Tab` થી આગળ જાઓ, ડ્રોપડાઉનમાં `↑/↓` વાપરો, `Esc` દબાવો | ફોકસ ક્રમબદ્ધ આગળ વધે; ડ્રોપડાઉન સિલેક્શન `↑/↓` + `Enter` થી થાય; `Esc` થી Modal બંધ થાય. | ☐ |
| FL-06 | Floating Calc | `GST Calc (5% / 18%)` Input & Slab | Number + Toggle | `105` નાખી `5%` પસંદ કરો; પછી `118` નાખી `18%` પસંદ કરો | `105` (5%) -> Taxable `₹100.00`, GST `₹5.00`; `118` (18%) -> Taxable `₹100.00`, GST `₹18.00`. | ☐ |
| FL-07 | Floating Calc | `Scheme Calc` — `MRP (₹)` | Numeric | `100` દાખલ કરો | `PTR (-23.81%)` = `76.19`, `PTS (-10%)` = `₹68.57` ઓટો અપડેટ થાય. | ☐ |
| FL-08 | Floating Calc | `Agency Margin (10% fix)` | Yes / No Toggle | `Yes (-10% PTR)` vs `No (0)` બદલો | `Yes` પર PTR ના 10% (`₹7.62`) બાદ થાય; `No` પર `₹0`. | ☐ |
| FL-09 | Floating Calc | `DR. CUT % (on PTR)` | Chips (`10%`,`20%`,`30%`) + Custom | `30%` પસંદ કરો અને `Custom DR Cut %` માં `15` નાખો | `76.19 * 30% = ₹22.86`; UI ની બહાર ન જવું જોઈએ. | ☐ |
| FL-10 | Floating Calc | `Scheme` (`MRP Disc %`, `Buy Qty`, `Free Qty`) | Preset (`10+1`, `10+2`, `10+3`) + Inputs | MRP `100`, Disc `20%`, Buy `10`, Free `1`, Cut `30%`, Agency `Yes` | `A=80`, `B=800`, `Scheme=72.73`, `Final = 72.73 - 22.86 - 7.62 = ₹42.25`. | ☐ |
| FL-11 | Floating Calc | Outside Click & Drag | Window Behavior | પોપ-અપની બહાર ક્લિક કરો / બટન ડ્રેગ કરો | બહાર ક્લિક કરતા Calc આપમેળે બંધ થાય; ફ્લોટિંગ બટન પેજિનેશન ન ઢાંકે. | ☐ |

---

## ૩. Overview (`Dashboard`, `Alerts`, `Reports`)

### ૩.૧ Functional & Field Testing — Alerts & Reports
| ID | પેજ / ફીચર | ટેસ્ટ કેસ / ફિલ્ડ | ટેસ્ટ સ્ટેપ્સ | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|
| OV-01 | Dashboard (`/`) | KPI Cards & Navigation | બધા KPI કાર્ડ (`Net Sales`, `Receipts`, `Outstanding`, `Pending Orders`, વગેરે) ના આંકડા તપાસો અને ક્લિક કરો | આંકડા વાસ્તવિક ડેટા સાથે મેચ થાય અને ક્લિક કરવાથી સંબંધિત પેજ ખૂલે. | ☐ |
| OV-02 | Alerts (`/price-alerts`) | 5 Alert Types & Filter Chips | Order, Sale Return, Payment Collection, Purchase Rate Change અને Sale Rate Change ની એન્ટ્રી બનાવી અહીં ચેક કરો | પાંચેય પ્રકારના એલર્ટ અહીં દેખાવા જોઈએ; ફિલ્ટર ચિપ્સ અને `Pending` / `History` ટૅબ સાચું ફિલ્ટર કરે. | ☐ |
| OV-03 | Alerts (`/price-alerts`) | `Accept` Purchase Price Change | Purchase Bill માં અલગ Rate/MRP નાખીને બનેલ એલર્ટ પર `Accept` દબાવો | તે Product/Batch ના માસ્ટર MRP/Rate અપડેટ થાય અને એલર્ટ `History` માં જાય. | ☐ |
| OV-04 | Reports (`/reports`) | Report Catalog (27 Reports) & Numbering | સાત વિભાગોમાં બધા 27 રિપોર્ટ્સ જુઓ અને `Search report name...` વાપરો | કોઈપણ રિપોર્ટના નામ આગળ `#1`, `#2` નંબર ન હોવા જોઈએ; સર્ચ તરત મેચિંગ રિપોર્ટ ફિલ્ટર કરે. | ☐ |
| OV-05 | Reports (`/reports`) | Filters (`From`, `To`, `Salesman`, `Party`, `Supplier`, `Product`, `Manufacturer`, `Book Type`, `Account`) | અલગ-અલગ રિપોર્ટમાં લાગુ પડતા ફિલ્ટર બદલીને `Run` / રિફ્રેશ કરો | ડેટા પસંદ કરેલ તારીખ અને ફિલ્ટર પ્રમાણે જ આવવો જોઈએ; Date-wise Sale માં ટેબલ ન હોવું જોઈએ (ફક્ત Chart + Summary). | ☐ |
| OV-06 | Reports (`/reports`) | `CSV`, `Excel (.xlsx)`, `PDF` Export | કોઈપણ રિપોર્ટમાં ત્રણેય Export બટન દબાવો | ડાઉનલોડ થયેલ CSV/Excel/PDF ફાઇલ ખૂલે અને સ્ક્રીન પરના આંકડા સાથે 100% મેચ થાય. | ☐ |

---

## ૪. Sales (`Invoices & Orders`, `Sale Return`, `Receipts`, `Outstanding`, `Visits`, `Targets`)

### ૪.૧ Field-Level Testing — `+ Place order`, `Edit bill`, `Generate bill` (`/invoices`)
| ID | મોડલ / ફોર્મ | Field Name | પ્રકાર & નિયમ | ટેસ્ટ ઇનપુટ / ચેક | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|---|
| SL-F01 | Place Order | `Party *` | Required Autocomplete | પાર્ટી વગર Save કરો; પછી કાયમી `Salesman` વાળી પાર્ટી પસંદ કરો | પાર્ટી વગર એરર આવે; પાર્ટી પસંદ કરતા તેનો `Salesman`, `Rate type`, `Outstanding` ઓટો ભરાય. | ☐ |
| SL-F02 | Place Order | `Salesman` | Auto + Dropdown | Admin App માંથી નવો ઓર્ડર મૂકો | Default `Admin` ને બદલે પાર્ટીનો કાયમી `Salesman` ઓટો સિલેક્ટ થવો જોઈએ (જરૂર હોય તો બદલી શકાય). | ☐ |
| SL-F03 | Place Order | `Bill date` | Date Input (`DD/MM/YY`) | આજની અને જૂની તારીખ નાખો | પસંદ કરેલ તારીખ બિલ/ઓર્ડરમાં સેવ થાય અને પ્રિન્ટમાં દેખાય. | ☐ |
| SL-F04 | Place Order | `Rate type` (`Net`/`PTR`/`PTS`) & `Convert PTR + scheme → Net` | Toggle / Switch | PTR (`10+1`) વાળી પાર્ટીમાં ટોગલ ON/OFF કરો | ON કરતા PTR + સ્કીમ મુજબ Net રેટમાં ફેરવાય. | ☐ |
| SL-F05 | Place Order | `Product` Search | Autocomplete | પ્રોડક્ટ ટાઇપ/પસંદ કરો | ડ્રોપડાઉનમાં બધા બેચનો **કુલ સ્ટોક** દેખાય; નીચે **Last 5 bills history** દેખાય. | ☐ |
| SL-F06 | Place Order | `Qty` & `Free` (Scheme Rule) | Numeric (`Qty >= 1`) | પાર્ટીમાં `10+1` સ્કીમ રાખી `Qty = 5` નાખો; પછી `Qty = 15` નાખો | `Qty = 5` (<10): `Free = 0` અને Rate સ્કીમ મુજબ ઓટો ઘટે (`Rate × 10/11`). `Qty = 15` (>=10): પૂરો Rate અને `Free = 1` અલગ કોલમમાં (Qty માં પ્લસ ન થાય!). | ☐ |
| SL-F07 | Place Order | `Rate ₹` & `Prev rate` | Numeric + Action | (1) પાર્ટીને પહેલી વાર પ્રોડક્ટ આપો; (2) જૂની પ્રોડક્ટ ફરી ઉમેરો; (3) `Prev rate` દબાવો | પહેલી વાર Master/MRP મુજબ રેટ આવે; જૂની પ્રોડક્ટમાં છેલ્લા બિલનો રેટ ઓટો આવે (`₹37.5` હોય તો એ જ); `Prev rate` થી કસ્ટમ/જૂનો રેટ સેટ થાય. | ☐ |
| SL-F08 | Place Order | `Disc %` & `Remarks` | Numeric (0–100) + Text | `Disc %` = `5` અને નેગેટિવ `-5` ચકાસો | `5%` થી લાઈન ટોટલ યોગ્ય ઘટે; નેગેટિવ કે >100% અટકે. | ☐ |
| SL-F09 | Generate Bill | Batch Selection (`All Batches`) | Modal Stock Table | `Generate bill` દબાવી બેચ લિસ્ટ જુઓ | Available બેચ **Green** અને 0 સ્ટોક બેચ **Red** દેખાય; **Nearest Expiry** બેચ ઓટો સિલેક્ટ થાય; ખૂટતી Qty આગલા બેચમાં જાય; મેન્યુઅલ Split શક્ય હોય. | ☐ |
| SL-F10 | Edit Bill | Complete Edit & `Split batches` | Modal Form | બનેલું `A-x` બિલ Edit કરો — Date બદલો, આઈટમ Delete/Add કરો, Batch બદલો કે Split કરો | પૂરી આઈટમ/નંબર ડિલીટ થાય; બેચ બદલતા જૂના બેચનો સ્ટોક પાછો પ્લસ અને નવા બેચનો માઈનસ થાય. | ☐ |
| SL-F11 | Dispatch | `Transport / courier / delivery person`, `LR / docket no.`, `Note` | Text Inputs | ઓર્ડર `Mark product ready` → `Dispatch` → `Mark delivered` કરો | બધી વિગતો સેવ થાય અને સ્ટેટસ બદલાય. | ☐ |
| SL-F12 | Place Order / Invoice | `Saved Drafts` (`Resume` / `Discard`) & `Delete invoice` | Drafts + Delete | અધૂરો ઓર્ડર Draft માં સેવ કરી ફરી ખોલો; પછી બનેલું બિલ Delete કરો | Draft ફરી પૂરા ફોર્મ સાથે ખૂલે; બિલ Delete કરતા બેચ સ્ટોક પાછો પ્લસ અને Outstanding રિવેર્સ થાય. | ☐ |

### ૪.૨ Field-Level Testing — `Sale return` (`/invoices` → `SR-x`)
| ID | Field Name | પ્રકાર & નિયમ | ટેસ્ટ ઇનપુટ / ચેક | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|
| SR-F01 | `Party *` | Required Search | પાર્ટી પસંદ કરો | ફક્ત બિલ બનેલી આઈટમો જ આવવી જોઈએ (જે ઓર્ડરના બિલ નથી બન્યા તે ન દેખાય!). | ☐ |
| SR-F02 | `Product` + Expandable Bills + 2nd Product | Multi-select Flow | 1લી પ્રોડક્ટ પસંદ કરો -> જે બિલમાં ગઈ હોય તે ખૂલે -> 2જી પ્રોડક્ટ ઉમેરો | એક્સપાન્ડેબલ બિલ લિસ્ટ ખૂલે અને એક જ રિટર્નમાં એકથી વધુ પ્રોડક્ટ ઉમેરી શકાય. | ☐ |
| SR-F03 | `Return Type` (`Normal` / `Expired` / `Damaged`) | Per-row + Default | આઈટમ-1 ને `Normal`, આઈટમ-2 ને `Damaged`/`Expired` આપો | `Normal` બેચ સ્ટોકમાં પાછું પ્લસ થાય; `Expired`/`Damaged` સ્ટોકમાં પ્લસ **ન** થાય. | ☐ |
| SR-F04 | `Return Qty` & `Rate ₹` & `Return date` | Numeric + Date | Sold Qty કરતા વધુ Return Qty નાખો; બરાબર/ઓછી નાખો | Sold કરતા વધુ Qty અટકે; સેવ કરતા **`SR-1, SR-2...`** બને. | ☐ |
| SR-F05 | Outstanding & Print Check | Ledger + PDF | સેવ કર્યા પછી Party Outstanding અને `Print invoice` જુઓ | `SR-x` સીધું Outstanding માંથી માઈનસ ન થાય (CN Setup માટે રહે); પ્રિન્ટમાં `-` વગર પોઝિટિવ રકમ આવે. | ☐ |

### ૪.૩ Field-Level Testing — `Receipts` & `Pending approvals` (`/receipts`)
| ID | Field Name | પ્રકાર & નિયમ | ટેસ્ટ ઇનપુટ / ચેક | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|
| RC-F01 | `Party *` & `Mode` Auto-Select | Autocomplete + Mode | જે પાર્ટીની છેલ્લી એન્ટ્રી Bank માં કરી હોય તેને પસંદ કરો | `Mode` આપમેળે Bank (કે Cash) ઓટો સિલેક્ટ થવો જોઈએ. | ☐ |
| RC-F02 | `Date`, `Amount ₹`, `Reference / cheque no.`, `Cash/Bank Account` | Date, Number, Text | તારીખ, રકમ, UTR/Cheque નોંધો | બધા ખાના યોગ્ય રીતે સેવ થાય અને Cash/Bank બુકમાં દેખાય. | ☐ |
| RC-F03 | `Bill-wise sale bills` (`New` badge, `Filter bill no…`, `Settle Bill`, `Settled ₹`) | Bill Allocation Table | નવું `A-12`/`A-15` જેવું બિલ બનાવી Receipts માં જુઓ | દરેક પાર્ટીના બધા નવા `A-x` બિલ અહીં `New` બેજ સાથે સૌથી ઉપર દેખાવા જોઈએ (ખોવાઈ ન જાય). | ☐ |
| RC-F04 | `Vatav (bill diff ₹)` & `Set bill diff as Vatav` | Numeric + Helper Button | ₹1000 ના બિલ સામે Amount `980` નાખી બિલમાં `1000` ટિક કરો → `Set bill diff ₹20 as Vatav` દબાવો | `Vatav = 20` ભરાય, બિલ `0` બાકી (Settled) થાય, અને ₹20 Cash/Bank બેલેન્સમાંથી **ન** કપાય. | ☐ |
| RC-F05 | `Credit Notes · Sale Return (CN Setup)` (`Adjust ₹`) | CN Allocation Table | પાર્ટીનું ₹500 નું `SR-1` હોય અને ₹500 નું બિલ હોય ત્યારે `Amount = 0` રાખી CN ટિક કરો | `₹0` Cash/Bank સાથે પણ માત્ર CN એડજસ્ટ કરીને બિલ સેટલ થાય; CN બેલેન્સ `0` થાય. | ☐ |
| RC-F06 | `Pending payment approvals` (`Approve` / `Reject` / `Salesman Filter` / `WhatsApp`) | Approval Card | MR App માંથી ₹1000 ની પેમેન્ટ એન્ટ્રી નાખી Admin માં `Approve` કરો (Vatav + CN + Bills સહિત) | Approve થયા પછી તે બિલ Paid થઈને Open Bills લિસ્ટમાંથી **નીકળી જવું** જોઈએ; WhatsApp મેસેજ ફોર્મેટ સાચું ખુલે. | ☐ |
| RC-F07 | `Edit receipt` & `Delete` | Modal Actions | સેવ થયેલ રસીદ Edit કરી Amount/Vatav/Mode બદલો અથવા Delete કરો | Bill Due, Outstanding અને Book Balance ફરી સાચા ગણાય (`Edit` માં Vatav અને બિલ સિલેક્શન ખાસ ચેક કરવું). | ☐ |

### ૪.૪ Functional Testing — `Outstanding`, `Visits`, `Targets`
| ID | પેજ | ટેસ્ટ કેસ | સ્ટેપ્સ | અપેક્ષિત પરિણામ | Status |
|---|---|---|---|---|---|
| OT-01 | Outstanding (`/outstanding`) | Party Search + Pending Bills Drawer | પાર્ટી સર્ચ કરી તેના નામ પર ક્લિક કરો; ઉપરના Salesman બાર પર ક્લિક કરો | બાર ક્લિકથી Salesman ફિલ્ટર થાય; પાર્ટી ક્લિક પર `Pending bills` ડ્રોઅર ખૂલી બધા બાકી બિલ + `Receive payment` બતાવે. | ☐ |
| OT-02 | Doctor Visits (`/visits`) | `+ Add visit` (`Salesman *`, `Doctor *`, `Date & time`, `Products detailed`, `Note`) | જરૂરી ફિલ્ડ વગર Save કરો; પછી બધી વિગત ભરીને Save કરો | Required validation ચાલે; સેવ કરતા ચાર્ટ અને લિસ્ટમાં વિઝિટ તરત દેખાય. | ☐ |
| OT-03 | Sales Targets (`/targets`) | `Target ₹` & `Copy last month` | મહિનો પસંદ કરી `Target ₹` સેટ કરો; આગલા મહિનામાં `Copy last month` દબાવો | Target સેવ થાય, `Copy last month` થી આગલા મહિનાના બધા Salesman ના ટાર્ગેટ કોપી થાય, Achieved = Billed Sales મેચ થાય. | ☐ |

---

## ૫. Purchase & Stock (`Purchase Bills`, `Purchase Return`, `Suppliers`, `Batches`, `Near Expiry`)

### ૫.૧ Field-Level Testing — `+ New purchase`, `Batches`, `Purchase Return`
| ID | મોડલ / પેજ | Field Name | પ્રકાર & નિયમ | ટેસ્ટ ઇનપુટ / ચેક | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|---|
| PR-F01 | New Purchase | `Purchase party *`, `Bill no. *`, `Bill date` | Required + Date | `+` થી નવી Supplier ઉમેરો; `Bill no.` ખાલી રાખી Save કરો | Bill no. વગર એરર આવે (Supplier Bill No મેન્યુઅલ જળવાય); પાર્ટી બનતા જ સિલેક્ટ થાય. | ☐ |
| PR-F02 | New Purchase | `Product *` + `Batch-wise last history` | Search + Click-to-Fill | પ્રોડક્ટ ઉમેરી નીચે દેખાતી જૂની બેચ હિસ્ટ્રી લાઈન પર ક્લિક કરો | **Batch no., Expiry, Rate, MRP, Disc% અને GST%** બધું ઓટો ભરાઈ જવું જોઈએ (બાદમાં એડિટ શક્ય). | ☐ |
| PR-F03 | New Purchase | `Batch no. *`, `Expiry (MM/YY) *`, `Qty`, `Free`, `MRP ₹ *`, `Retail margin %`, `PTR ₹`, `Wholesale margin %`, `PTS ₹`, `Net rate ₹`, `Purchase rate ₹`, `Pur. disc %`, `Pur. GST %`, `Landing cost ₹` | Item Grid Inputs | Margin/Rate બદલો; Invalid Expiry (`15/27`) નાખો; Rate Master કરતા અલગ નાખો | PTR/PTS/Landing cost ઓટો ગણાય; ખોટી Expiry અટકે; Rate/MRP તફાવત પર `Purchase price change` Alert જનરેટ થાય. | ☐ |
| PR-F04 | New Purchase | `CSV Upload` (`Template` / `Choose CSV`) & `Round off` & `Adjust Advance` | File + Checkbox + Advance | Template ડાઉનલોડ કરી CSV અપલોડ કરો; Supplier પાસે Advance હોય ત્યારે `Adjust Advance` કરો | CSV માંથી બધી આઈટમો લોડ થાય; Round off ટોટલ પૂર્ણાંક કરે; Advance રકમ બિલમાંથી બાદ થાય. | ☐ |
| PR-F05 | Purchase Return | `Purchase party *`, `Return date`, `Debit note / Bill no.`, `Return type` (`Damaged Return`/`Expired Return`) | Modal / Inside Bill | `+ Purchase return` થી અને જૂના Purchase Bill ની અંદર `Purchase return` બટનથી ખોલો | જો `Debit note / Bill no.` ખાલી હોય તો **`PR-1, PR-2...`** ઓટો જનરેટ થાય; બંને જગ્યાએથી બરાબર કામ કરે. | ☐ |
| PR-F06 | Purchase Return | Batch Line Items (`Rate ₹`, `GST %`, `Return Qty`) & `Extra Charges` (`+ Transport`, `+ Other charge`, `+ Custom`) | Mixed / Charge-only | ફક્ત Transport ચાર્જ (`₹500`, `GST 18%`) ઉમેરીને અથવા Product + Transport સાથે Save કરો | પ્રોડક્ટ વગર પણ Rate/Charge એડ થવો જોઈએ; ટોટલ GST સાથે સાચું ગણાય; સ્ટોક માત્ર પ્રોડક્ટ રિટર્ન પર જ ઘટે. | ☐ |
| PR-F07 | Purchase Return | Supplier Balance & `Print purchase return bill` | Ledger + Print | સેવ કર્યા પછી Supplier Payable અને Debit Note પ્રિન્ટ જુઓ | `PR-x` સીધું Supplier balance માંથી માઈનસ **ન** થાય (Payment માં CN Setup માટે રહે); પ્રિન્ટમાં `-` વગર પોઝિટિવ બિલ આવે. | ☐ |
| PR-F08 | Suppliers (`/suppliers`) | `Pay` Modal (`Bill-wise`, `Debit Notes PR-x CN Setup`, `Advance Payment`, `Vatav`) | Payment Modal | Supplier ને Advance ચૂકવો; બીજી વાર `PR-x` CN એડજસ્ટ કરી બિલ ચૂકવો | Advance જમા દેખાય (નવા બિલમાં adjust થાય); `PR-x` ટિક કરવાથી Net Payment ઓટો ઘટે. | ☐ |
| PR-F09 | Batches (`/batches`) & Near Expiry (`/expiry`) | Color Rule + `+ New batch` + Expiry Tabs | List + Modal | 0 સ્ટોક બેચ vs Stock > 0 બેચ જુઓ; Near (<6M) / Expired / All ટૅબ ચેક કરો | Available = **Green**, Out of Stock = **Red**; Near Expiry ની તારીખો અને PTR વેલ્યુ સાચી ગણાય. | ☐ |
| PR-F10 | Purchase Bills (`/purchases`) | `Edit purchase` & `Delete purchase` | Row Actions | સેવ થયેલ Purchase Bill Edit કરી Qty/Rate બદલો; પછી એક ટેસ્ટ બિલ Delete કરો | Edit/Delete પછી તે બેચનો સ્ટોક અને Supplier Payable અપડેટ થાય. | ☐ |

---

## ૬. Accounts (`Expense` — Cash Book, Bank Book, Office Expense, Vatav) (`/expenses`)

### ૬.૧ Field & Functional Testing
| ID | Field / વિભાગ | પ્રકાર & નિયમ | ટેસ્ટ ઇનપુટ / ચેક | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|
| AC-F01 | Book Filter Tabs | `Cash Book` / `Bank Book` / `Office Expense` / `Combined (Cash + Bank)` | દરેક ટૅબ સ્વિચ કરીને ચેક કરો | Cash + Bank બંને Combined મોડમાં એક સાથે દેખાય; ઓપનિંગ/ક્લોઝિંગ બેલેન્સ સાચું રહે. | ☐ |
| AC-F02 | Voucher Type (`Expense` / `Party Receipt` / `Supplier Payment` / `Cash ↔ Bank Contra`) | Type Switch | ચારેય પ્રકારની એક-એક એન્ટ્રી બનાવો | `Contra` માં એક બુક માઈનસ અને બીજી બુક પ્લસ થાય; `Party Receipt`/`Supplier Payment` માં `Settle Bill` + `CN Setup` + `Vatav` કામ કરે. | ☐ |
| AC-F03 | `Paid To` & `Category / Account` (`Primary name` + `Second name (બીજું નામ)`) | Text + Autocomplete | નવી Category બનાવી Second Name (`ચા-પાણી`) આપો; `Paid To` નાખી Save કરો | સેવ કર્યા પછી લિસ્ટમાં `Paid To` દેખાય (ખાલી ન રહે!); `ચા-પાણી`, `Primary name` કે `Narration` થી સર્ચ કરતા એન્ટ્રી મળે. | ☐ |
| AC-F04 | Multi-Category Total (`Total Receipt`, `Total Expense`, `Net`) | Category Chips | એકથી વધુ Category પસંદ કરો | ઉપરના બારમાં પસંદ કરેલ કેટેગરીનો કુલ Receipt, Expense અને Net સાચો ગણાય. | ☐ |
| AC-F05 | `Vatav (Bill Diff)` Section | Separate Section | ₹20 વટાવ વાળી Receipt બનાવ્યા પછી Accounts માં જુઓ | `Vatav` સેક્શનમાં ₹20 દેખાય, પરંતુ Cash કે Bank બેલેન્સમાં ₹20 ની અસર **ન** થાય. | ☐ |
| AC-F06 | Edit / Delete & Export | Row Actions | એન્ટ્રી Edit / Delete કરો અને Excel/CSV Export લો | Edit/Delete પછી બુક બેલેન્સ તરત અપડેટ થાય. | ☐ |

---

## ૭. Doctor (`Doctors`, `Commission`, `Reward`)

### ૭.૧ Field & Functional Testing
| ID | પેજ / મોડલ | Field Name | ટેસ્ટ ઇનપુટ / ચેક | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|
| DR-F01 | Doctors (`/doctors`) | `Doctor name *`, `Mobile`, `Email`, `Degree`, `Speciality`, `No. of OPD / day`, `Location`, `Address`, `Area`, `Default commission %`, `Birth date`, `Anniversary`, `Related parties` | નામ વગર Save કરો; પછી 2 પાર્ટીઓ લિંક કરી Save કરો; અંદરથી **`Add new party`** કરો | Doctor name * ફરજિયાત છે; અંદરથી બનાવેલ નવી પાર્ટી આપમેળે આ ડોક્ટર સાથે લિંક થાય. | ☐ |
| DR-F02 | Commission (`/commission`) | `Doctor` × `Party` × `Product` + `Commission %` | કોઈ ખાસ ડોક્ટર-પાર્ટી-પ્રોડક્ટ માટે `15%` નિયમ ઉમેરો અને Edit/Delete કરો | નિયમ સેવ થાય અને `Dr Reward` ગણતરીમાં Default % ને બદલે આ `15%` પ્રાથમિકતાથી લાગે. | ☐ |
| DR-F03 | Reward (`/dr-reward`) | `Dr − Party` vs `Doctor Total`, `Billed only`, `Show ₹0 parties`, Doctor/Salesman Filter, Inline `%` Edit | ₹10,000 (Taxable) + ₹500 GST = ₹10,500 બિલ પર 10% Reward ચેક કરો; લાઈન પર ક્લિક કરી `%` બદલો | Reward હંમેશા **Without Tax (`₹10,000 × 10% = ₹1,000`)** પર જ ગણાય, GST પર નહીં; `Doctor Total` માં બધી લિંક પાર્ટીઓનો સરવાળો દેખાય. | ☐ |

---

## ૮. Masters & Backup Data (`Parties`, `Products`, `Salesmen & Access`, `Areas`, `Companies`, `Settings`, `Data Explorer`)

### ૮.૧ Field & Functional Testing
| ID | પેજ | Fields to Test | ટેસ્ટ ઇનપુટ / ચેક | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|
| MS-F01 | Parties (`/parties`) | `Party name *`, `Party type`, `Contact person`, `Mobile`, `Email`, `Address`, `Area`, `Salesman`, `Related doctor`, `Billing category (Admin)` (`Retail` / `Tax` / `Retail with bank transfer`), `Rate type`, `Scheme type`, `Custom scheme`, `Discount %`, `Credit limit ₹`, `Due days`, `GSTIN`, `PAN`, `DL no. 1/2` | (1) 15-digit `GSTIN` (`24AATCM0989Q1ZE`) નાખો; (2) પાર્ટી ખોલી `Bills` / `Product history` / `Receipts` જુઓ; (3) App થી આવેલ પાર્ટી Approve કરો | GSTIN નાખતા `PAN` (ચોથો-થી-૧૩મો અક્ષર) ઓટો ભરાય અને `Tax Party` ઓટો સેટ થાય; ડ્રોઅરમાં બધા બિલ અને હિસ્ટ્રી દેખાય. | ☐ |
| MS-F02 | Products (`/products`) | `Product name *`, `Manufacturer`, `Packing`, `Category`, `HSN code`, `Composition`, `Min stock alert`, `MRP/PTR/PTS/Net/Purchase/Landing/GST`, `Sale visibility / block` | કોઈ પ્રોડક્ટ/કંપની `Blocked` કરો અથવા પસંદ કરેલ Salesman પૂરતી ચાલુ રાખો; પ્રોડક્ટ પર ક્લિક કરો | નીચે તેના બધા **Batches** દેખાય; બ્લોક કરેલી પ્રોડક્ટ/કંપની MR App માં અદૃશ્ય થાય. | ☐ |
| MS-F03 | Salesmen & Access (`/team`) | `+ New salesman / user` (`Full name *`, `Username *`, `Mobile`, `Password * min 6 chars`, `Role`, `Email optional`, `Commission %`) | Email ખાલી રાખી પાસવર્ડ <6 અક્ષર નાખો; પછી 6+ અક્ષર નાખી Save કરો | <6 અક્ષર પર એરર આવે; Email ખાલી રાખતા `username@mediport.neosoft.app` ઓટો બને અને નવા Login થી MR App લોગિન થાય. | ☐ |
| MS-F04 | Salesmen & Access (`/team`) | `Login / Set login` (Change Username, Password, Enable/Disable) | જૂના Salesman નો Username કે Password બદલો; પછી એકાઉન્ટ `Disable` કરો | નવા પાસવર્ડથી જ MR App લોગિન થાય (જૂનો પાસવર્ડ ફેલ થાય); Disable કરતા એપ લોગિન અટકે. | ☐ |
| MS-F05 | Salesmen & Access (`/team`) | `Configure` (`Manufacturer Visibility`, `Generate Bill`, `Next Stage`, `Commission %`) | Salesman માટે 1 કંપની Allowed રાખી `Generate Bill = OFF`, `Next Stage = OFF` કરો | MR App માં ફક્ત એ 1 કંપનીની પ્રોડક્ટ દેખાય અને Bill Generate / Next Stage બટન બંધ થાય. | ☐ |
| MS-F06 | Areas (`/areas`), Companies (`/companies`), Settings (`/settings`) | Area `Doctors to cover per month`, Firm/FY, Invoice Header, GSTIN, DL No, Bank Details, `Terms & conditions` | Settings માં કંપનીનું નામ/બેંક/ટર્મ્સ બદલી Save કરો → કોઈપણ બિલ પ્રિન્ટ કરો | પ્રિન્ટ થતા GST Invoice માં નવું Company Name, Bank Details અને Terms દેખાવા જોઈએ. | ☐ |
| MS-F07 | Backup Data (`/data`) | `Find a table…`, `exact value`, `Search this page…`, Export | કોઈપણ જૂનું ટેબલ (87 માંથી) ખોલી સર્ચ અને Export કરો | ડેટા ઝડપથી લોડ થાય અને Exact value ફિલ્ટર સાચા રો બતાવે. | ☐ |

---

## ૯. MR Salesman Flutter App — Field & Functional Testing

| ID | એપ સ્ક્રીન | Fields / Functionality | ટેસ્ટ સ્ટેપ્સ | અપેક્ષિત પરિણામ (Expected Result) | Status |
|---|---|---|---|---|---|
| AP-01 | Login & Splash | `Username`, `Password` | Admin માં બનાવેલ Username/Password થી લોગિન કરો (સાચું, ખોટું, Disabled યુઝર) | સાચા credential પર Dashboard ખૂલે; ખોટા/Disabled પર સ્પષ્ટ મેસેજ સાથે રોકાય. | ☐ |
| AP-02 | Products & Place Order | Company Filter, Product Stock, `Rate`, `Qty`, `Free` (NO `Disc` field) | ઓર્ડર મૂકતી વખતે પ્રોડક્ટ લિસ્ટ અને લાઈન આઈટમ ફીલ્ડ્સ તપાસો | Admin માં સેટ કરેલ Company ની જ પ્રોડક્ટ દેખાય; `Disc` વિકલ્પ ન દેખાય; Prev Rate & Total Stock દેખાય. | ☐ |
| AP-03 | Order Detail | `Generate Bill` / `Next Stage` / `Cancel` / `Invoice PDF` | પરમિશન ON vs OFF રાખીને Order Detail ખોલો | પરમિશન OFF હોય તો બટન ન દેખાય/ન ચાલે; ON હોય તો જ બિલ જનરેટ/સ્ટેજ ચેન્જ થાય. | ☐ |
| AP-04 | Party Form | `Party name`, `Area`, `Rate type`, `Scheme`, `Related doctor` (Billing Category Admin-only) | Salesman App માંથી નવી પાર્ટી ઉમેરો | `Billing category` ફક્ત Admin પૂરતું સીમિત રહે (અથવા default); પાર્ટી Admin Approval માં દેખાય. | ☐ |
| AP-05 | Collection / Receipt Entry | `Party`, `Amount`, `Mode`, `Reference` (NO `Vatav`) | App માંથી પાર્ટી પેમેન્ટ એન્ટ્રી કરો | `Vatav` ફિલ્ડ App માં ન હોવું જોઈએ; એન્ટ્રી Admin ના `Pending payment approvals` અને `Alerts` માં દેખાય. | ☐ |
| AP-06 | Visits, Tour Plan, Near Expiry, Office Expense, Targets, Reports | બધા ઇનપુટ અને સિંક | Tour plan, Doctor visit અને Office Expense ઉમેરી Admin Panel માં ચેક કરો | બધી એન્ટ્રી રિયલ-ટાઈમ Firestore દ્વારા Admin Panel માં યોગ્ય પેજ પર દેખાય. | ☐ |

---

## ૧૦. End-to-End Integration Flows (ફુલ બિઝનેસ ફ્લો ટેસ્ટિંગ)

### Flow 1: Purchase → Alert → Stock → Order (MR App) → Bill Split → Payment Approval + Vatav → Reports
1. Admin માં `+ New purchase` થી `Prod-A` ના `100 Qty` (`Batch B1, Exp 03/27, Rate ₹50 -> ₹55`) ખરીદો → **Verify:** `Batches` માં Green સ્ટોક `100`, `Alerts` માં `Purchase price change` એલર્ટ.
2. `Alerts` માં `Accept` દબાવો → **Verify:** `Products` માં Rate અપડેટ.
3. MR App માં Salesman `Pradip` લોગિન કરી `Party-X` (`10+1` સ્કીમ) માટે `Prod-A` નો `Qty=10` ઓર્ડર મૂકો (`Free=1`) → **Verify:** Admin `Alerts` માં `Order placed` અને `Invoices` માં `pending`.
4. Admin માં `Generate bill` દબાવી Batch `B1` (`Nearest Expiry`) માંથી બિલ `A-xx` બનાવો → **Verify:** `B1` સ્ટોક `100 - 11 = 89`, `Outstanding` માં બિલ દેખાય, `Receipts` માં બિલ `New` બેજ સાથે દેખાય.
5. MR App થી `Party-X` ની અડધી રકમનું પેમેન્ટ નાખો → Admin `Receipts → Pending payment approvals` માં જઈ બાકીનો તફાવત `Vatav` માં નાખી `Approve` કરો → **Verify:** બિલ પૂરું Clear થઈ Open Bills માંથી નીકળે, `Expense → Vatav` માં રકમ દેખાય (Cash/Bank માંથી ન કપાય), `Doctor Reward` માં Without-Tax ગણતરી થાય, `Reports (GST, Ledger, Cash/Bank Book)` બધે ડેટા 100% મેચ થાય.

### Flow 2: Sale Return (`Normal` vs `Damaged`/`Expired`) + `₹0 Cash` CN Settlement
1. `A-xx` બિલની 1 પ્રોડક્ટ `Normal Return` (Qty 2) અને 1 પ્રોડક્ટ `Damaged` (Qty 1) તરીકે `Sale Return` (`SR-1`) બનાવો.
2. **Verify:** `Normal` ની Qty 2 બેચ સ્ટોકમાં પાછી પ્લસ થાય; `Damaged` ની Qty 1 સ્ટોકમાં ન ઉમેરાય; `Party Outstanding` તરત માઈનસ ન થાય.
3. `Receipts → + Bill-wise receipt` માં નવું બિલ અને નીચે `CN Setup` માં `SR-1` ટિક કરી `Amount ₹0` સાથે સેવ કરો → **Verify:** બિલ `SR-1` દ્વારા સેટલ થાય અને `SR-1` નું બેલેન્સ 0 થાય.

### Flow 3: Purchase Advance → Purchase Bill Adjust → Purchase Return (`PR-x`) + Transport Charge → Supplier Payment
1. `Purchase Parties` માં Supplier-1 ને `₹5,000 Advance Payment` આપો → **Verify:** Advance બેલેન્સ `₹5,000`.
2. Supplier-1 નું `₹12,000` નું નવું Purchase Bill બનાવતી વખતે `Adjust Advance` માં `₹5,000` વાપરો → **Verify:** બિલનું Payable `₹7,000`.
3. `Purchase Return` (`PR-1`) માં ₹1,000 ની પ્રોડક્ટ + `+ Transport ₹200 (18% GST)` ઉમેરી Save કરો → **Verify:** `Print purchase return bill` પોઝિટિવ રકમ સાથે પ્રિન્ટ થાય.
4. `Suppliers → Pay` માં જઈ બિલ + `PR-1` CN Setup ટિક કરીને બાકી રકમ ચૂકવો → **Verify:** Ledger & Cash/Bank બેલેન્સ બરાબર ક્લોઝ થાય.

### Flow 4: Salesman Auth Lifecycle & Permissions
1. `Salesmen & Access` માં `+ New salesman / user` થી નવો Salesman (`testmr`, pass `123456`) બનાવો + ફક્ત 1 Company Allow રાખી `Generate Bill = OFF`, `Next Stage = OFF` કરો.
2. MR App માં `testmr / 123456` થી લોગિન કરી કંપની ફિલ્ટર અને બટન રિસ્ટ્રિક્શન વેરિફાય કરો.
3. Admin માં `Set login` થી પાસવર્ડ `654321` બદલો → **Verify:** જૂનો પાસવર્ડ ફેલ, નવો પાસવર્ડ લોગિન થાય.
4. Admin માં એકાઉન્ટ `Disable` કરો → **Verify:** App એક્સેસ બંધ થાય.
