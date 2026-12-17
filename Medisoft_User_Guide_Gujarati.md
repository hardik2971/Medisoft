# Medisoft — સંપૂર્ણ ઉપયોગ માર્ગદર્શિકા (Full Tool User Guide in Gujarati)

આ ડોક્યુમેન્ટ **Medisoft Admin Panel** અને **MR Salesman App** ના દરેક પેજ, ફીચર અને રોજબરોજના એકાઉન્ટિંગ વર્કફ્લોની સંપૂર્ણ ગુજરાતી ગાઈડ છે.

---

## ૧. Overview (ઝાંખી, એલર્ટ્સ અને રિપોર્ટ્સ)

### 📊 Dashboard (`/`)
- આખા બિઝનેસની ઝાંખી એક જ સ્ક્રીન પર દેખાય છે: **Net Sales**, **Receipts**, **Outstanding**, **Pending Orders**, **Doctors**, **Products**, **Salesmen**, વગેરે.
- કાર્ડ પર ક્લિક કરીને સીધા એ પેજ પર જઈ શકાય છે.

### 🔔 Alerts (`/price-alerts`)
અહીં 5 પ્રકારના એલર્ટ એક જ ટેબલમાં દેખાય છે (ઉપર ફિલ્ટર ચિપ્સ અને **`Pending`** / **`History`** ટૅબ છે):
1. **Order placed:** Salesman કે Admin એ નવો ઓર્ડર મૂક્યો હોય.
2. **Sale return:** નવું Sale Return બિલ બન્યું હોય.
3. **Payment collection:** Salesman એ પેમેન્ટ કલેક્શનની એન્ટ્રી નાખી હોય.
4. **Purchase price change:** ખરીદી વખતે Purchase Rate કે MRP બદલાયા હોય (**`Accept`** કરવાથી માસ્ટર/બેચ રેટ અપડેટ થાય).
5. **Sale price change:** વેચાણ વખતે સ્ટાન્ડર્ડ રેટ કરતા અલગ રેટ આપ્યો હોય.

### 📈 Reports (`/reports`)
અહીં **27 રિપોર્ટ્સ** 7 વિભાગમાં ગોઠવેલા છે:
- **Sales & Party (8):** Salesman wise Sale (with Product), Month wise Sale (Party / Salesman Excl. GST / Unregistered-Retail / Registered), Product + Partywise List, Monthwise Product & Party Sale (FY), No Bill Party List (Last 90 Days).
- **Salesman & Comm. (2):** Salesman Commission Report, Salesman wise Top Selling Product.
- **Returns (3):** Sales-Return Product + Party wise, Party wise Sale-Return, Partywise Purchase Return.
- **Purchase (2):** Partywise Purchase, Party + Product wise Purchase.
- **Stock & Ledger (3):** Stock Report (Product-wise), Stock Report - Batchwise, Product Ledger Report.
- **Books & Outstanding (5):** Ledger Report ListWise, Cash Book Report, Bank Book Report, Partywise Outstanding Report, Salesman - Partywise Outstanding.
- **GST, P&L & Audit (4):** Entry Details Report, Log Report (Changed Bill Entries), GST Report - Govt. Format, P&L A/C + Trial Balance & Balance Sheet.
- દરેક રિપોર્ટમાં **Date Range**, **Salesman / Party / Supplier / Product** ફિલ્ટર્સ અને ઉપર **CSV / Excel (.xlsx) / PDF Export** બટન મળે છે. *(Date-wise sale રિપોર્ટમાં ફક્ત Summary + Chart જ રાખેલું છે.)*


---

## ૨. Sales (વેચાણ, રસીદ અને બાકી હિસાબ)

### 🧾 Invoices & Orders (`/invoices`)
1. **નવો Order મૂકવો (`+ Place order`):**
   - **Party** પસંદ કરો — પાર્ટીનો કાયમી **Salesman**, **Rate Type** (`Net` / `PTR` / `PTS`), **Outstanding**, અને **Product last history** (છેલ્લા 5 બિલના રેટ) આપમેળે દેખાશે.
   - **Rate નિયમો:**
     - `Net` / `PTR` / `PTS` પસંદ કરી શકાય. જો PTR વાળી પાર્ટીમાં સ્કીમ (દા.ત. `10+1`) હોય તો **`Convert PTR + scheme → Net`** ચાલુ કરી Net રેટમાં ફેરવી શકાય.
     - કોઈ ખાસ પ્રોડક્ટમાં પાર્ટીનો જૂનો રેટ કે કસ્ટમ રેટ આપવા બાજુનું **`Prev rate`** દબાવો.
     - **Scheme નિયમ:** જો પાર્ટીમાં સ્કીમ (`10+1`) હોય અને Qty `< 10` હોય તો Rate સ્કીમ પ્રમાણે ઓટો ઘટી જશે (`Free = 0`); Qty `>= 10` હોય તો પૂરો Rate અને Free Qty ઉમેરાશે.
   - પ્રોડક્ટ ઉમેરતી વખતે બધા બેચનો **કુલ સ્ટોક** દેખાશે. નીચે **Saved Drafts** માં અધૂરો ઓર્ડર સેવ થઈ શકે છે.
2. **Bill બનાવવું (`Generate bill`):**
   - `pending` ઓર્ડર ખોલી **`Generate bill`** દબાવો.
   - **Batch Selection** પોપ-અપમાં આપમેળે **સૌથી નજીકની એક્સપાયરી** વાળા બેચમાંથી ક્વોન્ટિટી સિલેક્ટ થશે (અને એક બેચમાં ખૂટે તો બાકીની ક્વોન્ટિટી આગલા બેચમાં વહેંચાશે; તમે જાતે પણ બદલી શકો છો).
   - **`Confirm & generate bill`** દબાવતા **`A-1, A-2...`** બિલ બની જશે અને સ્ટોક + પાર્ટી Outstanding અપડેટ થશે.
3. **Order આગળ વધારવું અને Print:**
   - **`Print invoice`** થી A4 લેન્ડસ્કેપ GST બિલ પ્રિન્ટ થાય છે.
   - આગળના સ્ટેજ: **`Mark product ready` → `Dispatch` (Transport & LR No) → `Mark delivered`**.
4. **બનેલું Bill Edit કરવું (`Edit bill`):**
   - Admin ગમે ત્યારે કોઈપણ બિલ Edit કરી શકે છે. બનેલા બિલમાં દરેક પ્રોડક્ટની નીચે **Batch dropdown** અને **`Split batches`** વિકલ્પ પણ મળે છે — જેનાથી બેચ અને ક્વોન્ટિટી બદલી શકાય છે.
5. **Sale Return (`Sale return` → Manual Credit Note `SR-x`):**
   - **`Sale return`** બટન દબાવો → **Party** પસંદ કરો → **Product** પસંદ કરો → એ પ્રોડક્ટ જે બિલમાં ગઈ હોય તે ખૂલશે (સાથે બીજી પ્રોડક્ટ પણ પસંદ કરી શકો છો).
   - દરેક આઈટમ સામે **`Normal`** (સ્ટોકમાં પાછો ઉમેરાશે), **`Expired`**, અથવા **`Damaged`** (સ્ટોકમાં નહીં ઉમેરાય) પસંદ કરો.
   - સેવ કરતા **`SR-1, SR-2...`** Credit Note બનશે (સીધું Outstanding માંથી બાદ નહીં થાય — નીચે **CN Setup** મુજબ રસીદમાં એડજસ્ટ થશે). `Print invoice` થી `-` વગર પોઝિટિવ પ્રિન્ટ કરી શકાય.

### 💰 Receipts (`/receipts`)
1. **`+ Bill-wise receipt` (નવી રસીદ):**
   - **Party** પસંદ કરો (છેલ્લી એન્ટ્રી Cash/Bank મુજબ બુક ઓટો સિલેક્ટ થશે).
   - **`Bill-wise sale bills`** માં નવા બિલ **`New`** બેજ સાથે સૌથી ઉપર દેખાશે (શોધવા **`Filter bill no…`** અથવા **`Auto-allocate oldest`** વાપરો). બિલ સામે **`Settle Bill`** ટિક કરો.
2. **Manual CN Setup (Sale Return `SR-x` એડજસ્ટ કરવું):**
   - જો પાર્ટીની ખુલ્લી Sale Return (`SR-x`) હશે તો બિલોની નીચે **`Credit Notes · Sale Return (CN Setup)`** દેખાશે.
   - CN ટિક કરવાથી Net Cash/Bank અમાઉન્ટ ઓટો ઘટી જશે (અને ૧૦૦% CN હોય તો Cash `₹0` થી પણ બિલ સેટલ થશે).
3. **Vatav (`વટાવ`) ની એન્ટ્રી:**
   - જો બિલ ₹1,000 નું હોય અને પાર્ટી ₹980 આપે, તો **`Amount ₹`** માં `980` રાખી બિલમાં પૂરા `1000` ટિક કરો અને નીચે આવતું **`Set bill diff ₹20.00 as Vatav`** બટન દબાવો (અથવા **`Vatav (bill diff ₹)`** માં લખો). વટાવ Cash/Bank બેલેન્સમાંથી નહીં કપાય.
4. **Pending Payment Approvals (Salesman ની એન્ટ્રી Approve કરવી):**
   - Salesman App માંથી આવેલી પેમેન્ટ એન્ટ્રી ઉપર **`Pending payment approvals`** કાર્ડમાં દેખાશે (Salesman ફિલ્ટર અને WhatsApp શેર સાથે).
   - **`Approve`** દબાવીને `Deposit in Cash / Bank`, `Bills to clear`, `CN Setup`, અને **`Vatav (bill diff ₹)`** નાખી **`Confirm & clear bills`** કરો *(Vatav ફક્ત Admin માટે છે)*.
5. **Edit / Delete Receipt & WhatsApp:**
   - કોઈ પણ રસીદ પર ક્લિક કરીને **Amount**, **Vatav**, **Bills**, **CN Adjustment** સુધારી કે Delete કરી શકાય, અને WhatsApp બટનથી રસીદ મોકલી શકાય.

### 📒 Outstanding (`/outstanding`)
- Salesman પ્રમાણે બાકી રકમનો ચાર્ટ અને પાર્ટી ટેબલ દેખાય છે.
- કોઈ પણ પાર્ટી સર્ચ કરીને તેના પર **ક્લિક** કરશો એટલે **`Pending bills`** ડ્રોઅર ખૂલશે — જ્યાં તેના બધા બાકી બિલ દેખાશે અને ત્યાંથી સીધું **`Receive payment`** કરી શકાશે.

### 🩺 Doctor Visits (`/visits`)
- Salesman અને તારીખ મુજબ Doctor calls નો ચાર્ટ અને વિગત દેખાય છે. **`+ Add visit`** થી Admin પણ વિઝિટ નોંધી શકે છે.

### 🎯 Sales Targets (`/targets`)
- મહિના મુજબ દરેક Salesman ના ટાર્ગેટ સેટ કરવા, **`Copy last month`** થી આગલા મહિનાના ટાર્ગેટ કોપી કરવા, અને Target vs Achieved ગ્રાફ જોવા માટે.

---

## ૩. Purchase & Stock (ખરીદી અને સ્ટોક)

### 🛍️ Purchase Bills (`/purchases`)
1. **`+ New purchase` (નવું Purchase Bill):**
   - **Purchase party** (`+` બટનથી નવી Supplier), **`Bill no.`**, અને **`Bill date`** નાખો.
   - **CSV Upload (`Template` / `Choose CSV`)** અથવા નીચે પ્રોડક્ટ ઉમેરો (`+` થી નવી પ્રોડક્ટ).
   - પ્રોડક્ટ ઉમેરતા નીચે **`Batch-wise last history`** દેખાશે — ક્લિક કરતા **Batch, Expiry, Rate, MRP, Disc% અને GST%** ઓટો ભરાઈ જશે.
   - જો Supplier નું **Advance** જમા હોય તો નીચે **Adjust Advance** માં એડજસ્ટ કરી શકાય; **`Round off`** ટિક કરી **`Save purchase`** કરો.
2. **Purchase Return (`PR-1, PR-2...` Debit Note):**
   - **`+ Purchase return`** બટનથી અથવા કોઈપણ જૂનું Purchase Bill ખોલીને અંદરના **`Purchase return`** બટનથી રિટર્ન બનાવો.
   - **`Damaged Return`** / **`Expired Return`** પસંદ કરો; દરેક બેચનો **Rate ₹**, **GST %**, અને **Return Qty** નાખો.
   - પ્રોડક્ટ વગરના ચાર્જ માટે **`+ Transport`**, **`+ Other charge`**, કે **`+ Custom`** ઉમેરી શકાય.
   - સેવ કરતા **`PR-x`** Debit Note બનશે (સીધું Supplier balance માંથી બાદ નહીં થાય — Payment વખતે **CN Setup** થી એડજસ્ટ થશે). બિલ ખોલી **`Print purchase return bill`** થી `-` વગર પોઝિટિવ પ્રિન્ટ થાય છે.

### 🚚 Purchase Parties (`/suppliers`)
- બધા Suppliers, તેમનો Payable / Advance હિસાબ, અને દરેક સામે **`Pay`** બટન (`Bill-wise purchase payment` + **`Debit Notes PR-x` CN Setup** + **`Advance Payment`** વિકલ્પ).
- અગાઉ આપેલું એડવાન્સ નવા બિલ પર એડજસ્ટ કરવા **`Adjust Advance`** વિકલ્પ મળે છે.

### ⏳ Near Expiry (`/expiry`)
- **Near (6 મહિનામાં એક્સપાયર થતી)**, **Expired**, અને **All** સ્ટોક વાળી બેચની યાદી અને PTR વેલ્યુ દેખાય છે.

---

## ૪. Accounts (`Expense` — Cash Book, Bank Book & Office Expense) (`/expenses`)
- **Cash Book**, **Bank Book**, **Office Expense** અને **Combined (Cash + Bank)** બધા વ્યવહાર એક જ જગ્યાએ છે.
- **`+ Receipt / Expense`** થી **Expense**, **Party Receipt** (Bill + CN + Vatav), **Supplier Payment** (Bill + CN + Advance + Vatav), અથવા **Cash ↔ Bank (Contra Transfer)** એન્ટ્રી કરી શકાય છે.
- **`Vatav (Bill Diff)`** અલગ સેક્શનમાં દેખાય છે (Cash/Bank બેલેન્સમાંથી બાદ થતો નથી).
- **Categories:** દરેક Expense Category ને મુખ્ય નામ સાથે **બીજું નામ (Second name / Gujarati)** આપી શકાય છે; Narration અને બંને નામો પરથી સર્ચ થાય છે.
- કોઈપણ એન્ટ્રી Edit / Delete કરી શકાય છે અને Excel / CSV Export ઉપલબ્ધ છે.

---

## ૫. Doctor (ડોક્ટર, કમિશન અને રિવોર્ડ)

### 👨‍⚕️ Doctors (`/doctors`)
- ડોક્ટરની યાદી, **Linked Parties** (એક ડોક્ટર સાથે એકથી વધુ પાર્ટી જોડી શકાય), Default Commission %, Product Rules, અને Visits.
- **`+ Add doctor`** ની અંદરથી જ **Add new party** નો વિકલ્પ પણ મળે છે.

### ٪ Commission (`/commission`)
- **Doctor × Party × Product** મુજબ નક્કી કરેલા કમિશન % ના નિયમો જોવા માટે.

### 🏆 Reward (`/dr-reward`)
- દરેક **Dr − Party** જોડી અને **Doctor Total** મુજબ **Without Tax (GST વગરની Taxable Sales)** પર Final Reward ગણતરી દેખાય છે.
- **View toggle:** `Dr − Party` અથવા `Doctor Total`, **`Billed only`** ફિલ્ટર, **`Show ₹0 parties`**, Doctor / Salesman ફિલ્ટર.
- કોઈ પણ લાઈન પર ક્લિક કરીને ત્યાંથી જ તે પાર્ટી-ડોક્ટરનો default % કે product-wise % edit કરી શકાય છે.

---

## ૬. Masters (માસ્ટર સેટઅપ)

- **Parties (`/parties`):** Customers ની વિગતો, GSTIN/PAN/DL, Tax Category (`Retail`, `Tax`, `Retail with bank transfer`), Rate Type, Scheme, Bill Stop, અને App માંથી ઉમેરેલી નવી પાર્ટીનું Approval. પાર્ટી ખોલી **`Bills`**, **`Product history`**, **`Receipts`**, `Place order`, `Receive payment` કરી શકાય.
- **Products (`/products`):** MRP, PTR, PTS, Net, Purchase, Landing, GST, અને **`Sale visibility / block`** (ગ્લોબલ કે Salesman-wise પ્રોડક્ટ/કંપની ચાલુ-બંધ કરવા). પ્રોડક્ટ ખોલી નીચે તેના બધા **Batches** દેખાશે.
- **Batches (`/batches`):** Product થી અલગ દરેક બેચના MRP, Rate, Landing Cost, Expiry, Supplier અને Stock (`Green` = Available, `Red` = Out of Stock). **`+ New batch`** અથવા બેચ Edit કરી શકાય.
- **Salesmen & Access (`/team`):**
  - **`+ New salesman / user`:** નવા Salesman નું Name, Username, Password બનાવવું (Email ખાલી રાખો તો આપમેળે બની જશે).
  - **`Login` / `Set login`:** કોઈ પણ Salesman/User નો **Username**, **Password** બદલવો, નવો લોગિન એક્ટિવેટ કરવો, અથવા એકાઉન્ટ Enable/Disable કરવું.
  - **`Configure`:** Salesman ને કઈ **Companies** ની પ્રોડક્ટ બતાવવી, **`Generate Bill`** અને **`Next Stage`** પરમિશન આપવી, તથા **Commission %** સેટ કરવો.
- **Areas (`/areas`):** એરિયા વાઈઝ પાર્ટી/ડોક્ટર સંખ્યા, Outstanding, અને Monthly Doctor Target.
- **Companies (`/companies`):** ફર્મ અને નાણાકીય વર્ષની માહિતી.
- **Invoice Settings (`/settings`):** બિલ પર પ્રિન્ટ થતું Company Name, Address, GSTIN, DL No, Bank Details અને Terms & Conditions અહીંથી સેટ થાય છે.

---

## ૭. Backup Data (`Data Explorer` / `Master DB` / `MEDI202627`)
- **`/data`:** જૂના NeoSoft / Excel ડેટાબેઝના બધા **87 ટેબલ્સ** જોવા, સર્ચ કરવા અને Export કરવા માટે.

---

## ૮. Global Tools, Keyboard Shortcuts અને Salesman App

### 🛠️ Floating Tools & Quick Search
- **Quick Search (`⌘K` / `Ctrl+K`):** કોઈપણ પેજ કે બેકઅપ ટેબલ પર તરત જમ્પ કરવા.
- **Header `+ New`:** ગમે તે પેજ પરથી ઝડપી Order, Party, Doctor, Product, Visit વગેરે ઉમેરવા.
- **Floating `Calculator` (નીચેનું બટન):** **`GST Calc (5% / 18%)`** અને **`Scheme Calc`** (`MRP`, `PTR -23.81%`, `PTS -10%`, `Agency Margin 10%`, `DR. CUT %`, `Scheme 10+1/10+2/10+3`) — બહાર ક્લિક કરવાથી આપમેળે બંધ થાય છે.

### ⌨️ Keyboard Navigation
- આખા સોફ્ટવેરમાં **`Tab`** અને **`Enter`** થી આગળના ખાનામાં જઈ શકાય છે.
- પાર્ટી/પ્રોડક્ટ સર્ચ ડ્રોપડાઉનમાં **`Up / Down Arrow`** થી સિલેક્શન બદલી **`Enter` / `Tab`** થી પસંદ કરી શકાય છે, અને Modal/Drawer **`Esc`** થી બંધ થાય છે.

### 📱 Salesman Mobile App (`MR App`) — ટૂંકી નોંધ
- Salesman પોતાના **Username** અને **Password** થી લોગિન કરી શકે છે (Admin એ `Salesmen & Access` માં સેટ કરેલ કંપનીઓ અને પરમિશન મુજબ).
- **Orders:** નવો ઓર્ડર મૂકી શકે (પરમિશન હોય તો Bill generate / Next stage કરી શકે).
- **Doctor Visits:** ટૂર પ્લાન / ડોક્ટર વિઝિટ લોગ કરી શકે.
- **Receipts:** પાર્ટી પાસેથી પેમેન્ટ નાખે એટલે **WhatsApp** મેસેજ મોકલી શકાય અને તે એન્ટ્રી Admin પાસે **Pending payment approvals** માં જાય છે (Admin Approve કરે પછી જ પાર્ટીના ખાતા અને બિલમાંથી રકમ બાદ થાય છે).
