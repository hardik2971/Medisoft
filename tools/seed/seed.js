/**
 * Imports the NeoSoft master Excel (NeoSoftMedicalInventoryMaster_db_Tables.xlsx) into Firestore
 * and bootstraps the first admin login.
 *
 *   # credentials: a service-account key for the Firebase project
 *   set GOOGLE_APPLICATION_CREDENTIALS=serviceAccount.json        (PowerShell: $env:GOOGLE_APPLICATION_CREDENTIALS="serviceAccount.json")
 *   node seed.js --admin-email you@company.com --admin-password "S3cret!" [--legacy-password "Temp@123"] [--demo]
 *
 *   # or against the local emulators (no credentials needed):
 *   set FIRESTORE_EMULATOR_HOST=localhost:8080 & set FIREBASE_AUTH_EMULATOR_HOST=localhost:9099
 *   node seed.js --project neosoft-mr --admin-email admin@test.com --admin-password admin123 --demo
 *
 * What is imported:
 *   CompanyMaster   → companies/{COMP_NO}          (credential columns are skipped)
 *   StateMaster     → states/{StateCode}
 *   ProductCategory → productCategories/{name}
 *   USERS           → legacyUsers/{USER_NAME}       (no passwords); with --legacy-password also creates
 *                     Auth logins  <username>@<--legacy-domain>  so they can sign in with their username.
 * Always seeded: areas from the requirement notes (Botad 50, Vinchhiya 15, Paliyad 10, Gadhada 5).
 * --demo adds sample products, doctors and parties to try the app.
 */
const path = require("path");
const XLSX = require("xlsx");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, Timestamp, FieldValue } = require("firebase-admin/firestore");

// ------------------------------------------------------------------ args
const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true) : d;
};
const excelPath = arg("excel", path.resolve(__dirname, "../../NeoSoftMedicalInventoryMaster_db_Tables.xlsx"));
const adminEmail = arg("admin-email");
const adminPassword = arg("admin-password");
const legacyPassword = arg("legacy-password");
const legacyDomain = arg("legacy-domain", "mediport.neosoft.app");
const demo = !!arg("demo", false);
const projectId = arg("project");

initializeApp(projectId ? { projectId } : undefined);
const db = getFirestore();
const auth = getAuth();

// ------------------------------------------------------------------ helpers
const wb = XLSX.readFile(excelPath);
const sheet = (name) => (wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: null }) : []);
const s = (v) => (v == null ? "" : String(v).trim());
const excelDate = (v) => (typeof v === "number" && v > 0 ? Timestamp.fromMillis(Math.round((v - 25569) * 864e5)) : null);
const slug = (v) => s(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

async function writeAll(col, docs) {
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    for (const [id, data] of docs.slice(i, i + 400)) batch.set(db.collection(col).doc(id), data, { merge: true });
    await batch.commit();
  }
  console.log(`  ✓ ${col}: ${docs.length}`);
}

async function ensureUser({ email, password, name, username, role, companyList = [] }) {
  let user;
  try {
    user = await auth.getUserByEmail(email);
    console.log(`  • auth user exists: ${email}`);
  } catch {
    user = await auth.createUser({ email, password, displayName: name });
    console.log(`  ✓ auth user created: ${email}`);
  }
  await db.doc(`users/${user.uid}`).set(
    { name, username: username.toLowerCase(), email, mobile: "", role, areaIds: [], companyList, active: true, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return user.uid;
}

// ------------------------------------------------------------------ main
(async () => {
  console.log(`Reading ${excelPath}`);

  // Companies
  await writeAll(
    "companies",
    sheet("CompanyMaster").filter((r) => s(r.COMP_NO)).map((r) => [
      s(r.COMP_NO),
      {
        name: s(r.COMP_NAME),
        address: [r.COMP_ADD1, r.COMP_ADD2, r.COMP_ADD3].map(s).filter(Boolean).join(" "),
        city: s(r.COMP_CITY),
        state: s(r.COMP_STATE),
        pin: s(r.COMP_PIN),
        stateCode: s(r.StateCode),
        gstin: s(r.GSTInNumber) || s(r.COMP_GST),
        phone: s(r.COMP_TELE1) || s(r.COMP_MobileNo),
        email: s(r.COMP_EMAIL),
        dlNo1: s(r.COMP_DLNO1),
        dlNo2: s(r.COMP_DLNO2),
        bankName: s(r.BANK_NAME),
        bankAcNo: s(r.BANK_ACNO),
        ifsc: s(r.RTGS_NO),
        yearGroup: s(r.YEAR_GROUP),
        fromDate: excelDate(r.COMP_FDT),
        toDate: excelDate(r.COMP_EDT),
        source: "NeoSoft CompanyMaster",
      },
    ]),
  );

  // States
  await writeAll("states", sheet("StateMaster").filter((r) => s(r.StateCode)).map((r) => [s(r.StateCode), { code: s(r.StateCode), name: s(r.NAME) }]));

  // Product categories
  await writeAll("productCategories", sheet("ProductCategory").filter((r) => s(r.CategoryName)).map((r) => [slug(r.CategoryName), { name: s(r.CategoryName) }]));

  // Legacy users (profiles only — never import passwords)
  const legacy = sheet("USERS").filter((r) => s(r.USER_NAME));
  await writeAll(
    "legacyUsers",
    legacy.map((r) => [s(r.USER_NAME).toLowerCase(), { username: s(r.USER_NAME).toLowerCase(), type: s(r.USER_TYPE), email: s(r.EMAIL_ID), mobile: s(r.MOBILE_NO), companyList: s(r.CompanyList).split(",").map(s).filter(Boolean), approved: r.IsApproved === true }]),
  );

  // Areas from the handwritten requirement (target doctors per area)
  const areas = [["Botad", 50], ["Vinchhiya", 15], ["Paliyad", 10], ["Gadhada", 5]];
  await writeAll("areas", areas.map(([name, t]) => [slug(name), { name, nameLower: name.toLowerCase(), targetDoctors: t, active: true }]));

  // Admin login
  let adminUid;
  if (adminEmail && adminPassword) {
    adminUid = await ensureUser({ email: adminEmail, password: adminPassword, name: "Administrator", username: "admin", role: "admin" });
  } else {
    console.log("  ! --admin-email/--admin-password not given: no admin login created");
  }

  // Optional: logins for legacy NeoSoft users (username sign-in)
  if (legacyPassword) {
    const roleMap = { admin: "admin", superadmin: "admin", user: "mr" };
    for (const r of legacy) {
      const username = s(r.USER_NAME).toLowerCase();
      if (username === "admin" && adminUid) continue;
      await ensureUser({
        email: s(r.EMAIL_ID) || `${username}@${legacyDomain}`,
        password: legacyPassword,
        name: username.charAt(0).toUpperCase() + username.slice(1),
        username,
        role: roleMap[s(r.USER_TYPE).toLowerCase()] || "mr",
        companyList: s(r.CompanyList).split(",").map(s).filter(Boolean),
      });
    }
  }

  if (demo) await seedDemo(adminUid);
  console.log("Done.");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

// ------------------------------------------------------------------ demo data
async function seedDemo(mrUid) {
  const products = [
    ["CEFIPORT-O TAB", "10x10", 145, 104, 96, 12],
    ["MEDIPOD 200 TAB", "10x10", 210, 150, 138, 12],
    ["PANTOMED-DSR CAP", "10x15", 175, 125, 115, 12],
    ["ACEPORT-P TAB", "10x10", 89, 64, 58, 12],
    ["MONTIPORT-LC TAB", "10x10", 195, 139, 128, 12],
    ["CALCIPORT D3 SYRUP", "200ML", 160, 114, 105, 12],
    ["AZIPORT 500 TAB", "10x3", 120, 86, 79, 12],
    ["DOLOPORT 650 TAB", "10x15", 32, 23, 21, 12],
    ["MULTIPORT-Z CAP", "10x10", 135, 96, 89, 18],
    ["COFPORT-DX SYRUP", "100ML", 110, 79, 72, 12],
  ];
  await writeAll(
    "products",
    products.map(([name, packing, mrp, ptr, net, gst]) => [slug(name), { name, nameLower: name.toLowerCase(), packing, mrp, ptr, netRate: net, gstPct: gst, category: "Allopathic", company: "MEDIPORT PHARMA", stock: 500, active: true }]),
  );

  const doctors = [
    ["Dr. Ramesh Patel", "MBBS, MD", "botad", "Botad"],
    ["Dr. Kiran Shah", "MBBS", "botad", "Botad"],
    ["Dr. Nilesh Mehta", "MD (Med)", "botad", "Botad"],
    ["Dr. Hetal Joshi", "MS (Gyn)", "vinchhiya", "Vinchhiya"],
    ["Dr. Bharat Vaghela", "BAMS", "vinchhiya", "Vinchhiya"],
    ["Dr. Jignesh Rathod", "MBBS", "paliyad", "Paliyad"],
    ["Dr. Paresh Dave", "MD (Ped)", "gadhada", "Gadhada"],
    ["Dr. Mehul Trivedi", "BHMS", "gadhada", "Gadhada"],
  ];
  await writeAll(
    "doctors",
    doctors.map(([name, degree, areaId, areaName], i) => [`demo-doc-${i + 1}`, { name, nameLower: name.toLowerCase(), degree, areaId, areaName, opdCount: 20 + i * 5, mobile: `98250${String(10000 + i).slice(-5)}`, active: true, visitCount: 0, createdBy: mrUid || "seed", commissionPct: i % 3 === 0 ? 5 : 0 }]),
  );

  const parties = [
    ["SHREE MEDICAL STORES", "botad", "Botad", "net"],
    ["KRISHNA PHARMACY", "botad", "Botad", "retail"],
    ["JALARAM MEDICAL", "vinchhiya", "Vinchhiya", "net"],
    ["OM CHEMIST", "paliyad", "Paliyad", "retail"],
    ["SWAMINARAYAN MEDICAL", "gadhada", "Gadhada", "net"],
    ["DR VIVEK CLINIC", "botad", "Botad", "net"],
  ];
  await writeAll(
    "parties",
    parties.map(([name, areaId, areaName, rateType], i) => [`demo-party-${i + 1}`, { name, nameLower: name.toLowerCase(), areaId, areaName, rateType, partyType: name.includes("CLINIC") ? "Doctor" : "Medical", discountPct: i % 2 ? 2 : 0, outstanding: 0, mrId: mrUid || "", mrName: mrUid ? "Administrator" : "", active: true, gstNo: "", panNo: "", dlNo1: "", dlNo2: "" }]),
  );
  // Link doctor ↔ party for the commission report.
  await db.doc("doctors/demo-doc-1").set({ relatedPartyId: "demo-party-6", relatedPartyName: "DR VIVEK CLINIC" }, { merge: true });
}
