// PHASE 91 — CLOSING THE LAST THREE GAPS
// (1) required custom fields are enforced when a record is submitted for verification;
// (2) draft period reports are prepared automatically once a period ends (never approved
//     automatically); (3) uploaded files are encrypted at rest, older plain files still open,
//     and a tampered file is refused rather than served.
import "./dev-seed/requireDevEnvironment.js";
import mongoose, { Types } from "mongoose";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { User } from "../models/User.js";
import { Faculty } from "../models/Faculty.js";
import { Department } from "../models/Department.js";
import { Publication } from "../models/Publication.js";
import { CanonicalPublication } from "../models/CanonicalPublication.js";
import ExcelJS from "exceljs";
import { DocumentRecord } from "../models/Document.js";
import { CustomField, CustomFieldValues, ReportSchedule } from "../models/Governance.js";
import { ReportingPeriod } from "../models/ReportingPeriod.js";
import { ReportSnapshot } from "../models/ReportSnapshot.js";
import { AuditLog } from "../models/AuditLog.js";
import { reportScheduleService } from "../services/report-schedule.service.js";
import { encryptFile, decryptFile, isEncryptedFile } from "../utils/fileCrypto.js";
import { runInTenant, type TenantContext } from "../tenancy/context.js";
import { tenantDbName } from "../tenancy/dbNames.js";
import { ensureDir, tenantSecureRoot, tenantUploadsRoot } from "../tenancy/files.js";
import { generateToken } from "../utils/jwt.js";
import { hashPassword } from "../utils/password.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
const ROOT = process.env.TEST_API_ROOT || "http://localhost:5055/api";
const ORIGIN = new URL(ROOT).origin;
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/kpriet-fms";
const AY = "2036-2037";
const DAY = 86_400_000;

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: unknown) {
  if (ok) {
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 700)}` : ""}`);
    failed++;
  }
}

const A: TenantContext = { code: "testa", dbName: tenantDbName("testa"), institutionId: "" };
const inA = <R>(fn: () => Promise<R> | R) => runInTenant(A, async () => fn());

async function call(p: string, method = "GET", token?: string, json?: unknown, form?: FormData) {
  const res = await fetch(p.startsWith("http") ? p : `${ROOT}/t/testa${p}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let data: any = buf.toString("utf8");
  try {
    data = JSON.parse(data);
  } catch {
    /* binary or text */
  }
  return { status: res.status, data, buf };
}
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function tokenIn(filter: Record<string, unknown>) {
  return inA(async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}

async function run() {
  console.log("================================================================");
  console.log("  PHASE 91 — REQUIRED FIELDS, SCHEDULED REPORTS, ENCRYPTED FILES");
  console.log("================================================================");

  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[] };

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: "CSE" }).lean();
    if (!cse) throw new Error("Seed department CSE missing");
    const u = await User.create({
      employeeId: `P91X${stamp}`,
      name: `Dr. P91 Xena ${stamp}`,
      email: `p91.x.${stamp}@college.edu`,
      phone: "9876543210",
      role: "FACULTY",
      status: "ACTIVE",
      departmentId: cse._id,
      passwordHash: await hashPassword(`P91#Pw${stamp}!`),
      lastLogin: new Date(),
      emailVerified: true,
    } as any);
    const f = await Faculty.create({ userId: u._id, departmentId: cse._id, employeeId: u.employeeId, name: u.name, designation: "Assistant Professor", employment: { joiningDate: new Date("2030-06-01") } } as any);
    created.users.push(u._id);
    created.faculty.push(f._id);
    const pub = await Publication.create({
      facultyId: f._id,
      userId: u._id,
      departmentId: cse._id,
      title: `P91 Draft paper ${stamp}`,
      journalOrConference: "Journal of Tests",
      publicationDate: new Date("2036-08-10"),
      academicYear: AY,
      publicationType: "JOURNAL",
      indexing: "SCOPUS",
      authorPosition: "FIRST_AUTHOR",
      verificationStatus: "DRAFT",
    } as any);
    // An ended quarter, inside the look-back window and away from real calendar quarters
    const end = new Date(Date.now() - 10 * DAY);
    const period = await ReportingPeriod.create({ name: `P91 Quarter ${stamp}`, type: "QUARTER", startDate: new Date(end.getTime() - 89 * DAY + Number(stamp.slice(-3)) * 1000), endDate: end, academicYear: AY, status: "OPEN" } as any);
    return { cse, u, f, pub, period };
  });

  const admin = await tokenIn({ email: "admin@college.edu" });
  const principal = await tokenIn({ email: "principal@college.edu" });
  const dean = await tokenIn({ email: "dean.acad@college.edu" });
  const facX = await tokenIn({ _id: fx.u._id });

  let settingsBefore: any = null;
  let fieldId = "";
  const plainName = `p91_plain_${stamp}.pdf`;
  try {
    // ------------------------------------------------------------------
    console.log("\n--- 1. Required custom fields at submission ---");
    settingsBefore = (await call("/admin/settings", "GET", admin.token)).data?.data;
    await call("/admin/settings", "PUT", admin.token, { ...settingsBefore, enabledModules: [...new Set([...(settingsBefore?.enabledModules ?? []), "customBuilder"])] });
    const field = await call("/custom-fields", "POST", admin.token, { recordType: "PUBLICATION", label: `Grant acknowledged ${stamp}`, key: `grant_ack_${stamp}`, type: "SELECT", options: ["Yes", "No"], required: true });
    fieldId = field.data?.data?._id;
    assert(field.status === 201, "An administrator adds a required extra field to publications", field.data?.message);
    const blocked = await call(`/publications/${fx.pub._id}/submit`, "POST", facX.token, {});
    assert(bad(blocked) && blocked.data?.message?.includes(`Grant acknowledged ${stamp}`), "Submitting without the required extra field is refused, naming it", blocked.data?.message);
    const still = await inA(() => Publication.findById(fx.pub._id).select("verificationStatus").lean());
    assert(still?.verificationStatus === "DRAFT", "The record stays a draft", still?.verificationStatus);
    // Imports are not blocked: an imported paper waits for verification even with the field empty
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet("Data");
    sh.addRow(["Employee ID", "Title", "Type", "Journal or Conference", "DOI", "Publication Date", "Academic Year", "Indexing", "Quartile", "Author Position"]);
    sh.addRow([fx.u.employeeId, `P91 Imported paper ${stamp}`, "Journal", "Journal of Imports", `10.5555/p91.${stamp}`, "2036-09-15", AY, "Scopus", "Q1", "First Author"]);
    const importForm = new FormData();
    importForm.append("file", new Blob([Buffer.from(await wb.xlsx.writeBuffer())], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "pubs.xlsx");
    const imp = await call("/records-import/PUBLICATION/commit", "POST", facX.token, undefined, importForm);
    const impPub = await inA(() => Publication.findOne({ title: `P91 Imported paper ${stamp}` }).lean());
    assert(imp.status === 200 && impPub?.verificationStatus === "SUBMITTED", "An Excel import is not blocked by the empty required field; the paper waits for verification", imp.data?.data?.summary ?? imp.data?.message);
    if (impPub) await inA(async () => {
      await Publication.deleteOne({ _id: impPub._id });
      if ((impPub as any).canonicalId) await CanonicalPublication.deleteOne({ _id: (impPub as any).canonicalId });
    });
    const saved = await call(`/custom-fields/values/PUBLICATION/${fx.pub._id}`, "PUT", facX.token, { values: { [`grant_ack_${stamp}`]: "Yes" } });
    const ok = await call(`/publications/${fx.pub._id}/submit`, "POST", facX.token, {});
    assert(saved.status === 200 && ok.status === 200, "Once it is filled in, the record is submitted", [saved.data?.message, ok.data?.message]);
    await inA(() => Publication.updateOne({ _id: fx.pub._id }, { $set: { verificationStatus: "DRAFT" } }));
    await call("/admin/settings", "PUT", admin.token, { ...settingsBefore, enabledModules: (settingsBefore?.enabledModules ?? []).filter((m: string) => m !== "customBuilder") });
    await inA(() => CustomFieldValues.deleteMany({ recordId: fx.pub._id }));
    const moduleOff = await call(`/publications/${fx.pub._id}/submit`, "POST", facX.token, {});
    assert(moduleOff.status === 200, "With the builder module off, extra fields do not block submission", moduleOff.data?.message);
    await call("/admin/settings", "PUT", admin.token, { ...settingsBefore, enabledModules: [...new Set([...(settingsBefore?.enabledModules ?? []), "customBuilder"])] });

    // ------------------------------------------------------------------
    console.log("\n--- 2. Draft reports prepared when a period ends ---");
    const byFaculty = await call("/reminders/report-schedule", "PUT", facX.token, { enabled: true, periodTypes: ["QUARTER"], scope: "EACH_DEPARTMENT", daysAfterEnd: 7 });
    assert(byFaculty.status === 403, "Faculty cannot schedule report preparation", byFaculty.status);
    const none = await call("/reminders/report-schedule", "PUT", dean.token, { enabled: true, periodTypes: [], scope: "INSTITUTION", daysAfterEnd: 7 });
    assert(bad(none), "At least one kind of period must be chosen", none.status);
    const off = await inA(() => reportScheduleService.run({ user: null }));
    assert(off.planned.length === 0 && off.prepared === 0, "While switched off, the daily run prepares nothing", off);
    const later = await call("/reminders/report-schedule", "PUT", dean.token, { enabled: true, periodTypes: ["QUARTER"], scope: "EACH_DEPARTMENT", daysAfterEnd: 30 });
    const notYet = await call("/reminders/report-schedule/preview", "POST", dean.token, {});
    const mine = (r: any) => (r.data?.data?.planned ?? []).filter((p: any) => p.periodId === String(fx.period._id));
    assert(later.status === 200 && mine(notYet).length === 0, "A period is not prepared before the days allowed for late entries", mine(notYet));
    await call("/reminders/report-schedule", "PUT", dean.token, { enabled: true, periodTypes: ["QUARTER"], scope: "EACH_DEPARTMENT", daysAfterEnd: 7 });
    const preview = await call("/reminders/report-schedule/preview", "POST", dean.token, {});
    const planned = mine(preview);
    const deptCount = await inA(() => Department.countDocuments({ isActive: { $ne: false } }));
    assert(preview.status === 200 && planned.length === deptCount + 1 && planned.some((p: any) => !p.departmentId), "The ended quarter is due for the institution and each department", [planned.length, deptCount + 1]);
    const auto = await inA(() => reportScheduleService.run({ user: null }));
    const drafts = await inA(() => ReportSnapshot.find({ periodId: fx.period._id }).lean());
    assert(auto.prepared >= planned.length && drafts.length === planned.length && drafts.every((d) => d.status === "DRAFT" && d.generatedByName === "Scheduled preparation"), "The daily run prepares them as drafts, marked as scheduled", [auto.prepared, drafts.length, drafts[0]?.generatedByName]);
    const again = await call("/reminders/report-schedule/preview", "POST", dean.token, {});
    assert(mine(again).length === 0, "A period with a draft is not prepared twice", mine(again).length);
    const inst = drafts.find((d) => !d.departmentId)!;
    const approve = await call(`/report-snapshots/${inst._id}/approve`, "POST", principal.token, { comment: "Checked" });
    assert(approve.status === 200 && approve.data?.data?.status === "APPROVED", "The Principal reviews and approves the prepared draft (nothing was approved automatically)", approve.data?.message);
    const told = await inA(() => mongoose.connection.useDb(A.dbName).collection("notifications").countDocuments({ recipientId: principal.user._id, title: `Draft report ready: P91 Quarter ${stamp}` }));
    assert(told >= 1, "The approvers were told a draft is ready", told);
    const audit = await inA(() => AuditLog.exists({ action: "REPORTS_PREPARED" }));
    assert(!!audit, "Preparation is audited");

    // ------------------------------------------------------------------
    console.log("\n--- 3. Uploaded files are encrypted at rest ---");
    const sample = Buffer.from(`%PDF-1.4\n% P91 secret evidence ${stamp}\n1 0 obj << >> endobj\n%%EOF`);
    const sealed = encryptFile(sample);
    assert(isEncryptedFile(sealed) && !sealed.includes(Buffer.from(`secret evidence ${stamp}`)) && decryptFile(sealed).equals(sample), "Encryption round-trips and hides the content");
    assert(!encryptFile(sample).equals(sealed), "Each file gets its own random IV");
    const f = new FormData();
    f.append("file", new Blob([new Uint8Array(sample)], { type: "application/pdf" }), "evidence.pdf");
    f.append("title", `P91 Evidence ${stamp}`);
    f.append("documentType", "CERTIFICATE");
    const up = await call("/documents/upload", "POST", facX.token, undefined, f);
    const docId = up.data?.data?._id;
    const doc = await inA(() => DocumentRecord.findById(docId).lean());
    const onDisk = await inA(() => fs.readFileSync(path.resolve(tenantSecureRoot(), doc!.storagePath)));
    assert(up.status === 201 && isEncryptedFile(onDisk) && !onDisk.includes(Buffer.from(`secret evidence ${stamp}`)), "A vault upload is stored encrypted", up.status);
    const dl = await call(`/documents/${docId}/download`, "GET", facX.token);
    assert(dl.status === 200 && dl.buf.equals(sample), "Downloading returns the original file", [dl.status, dl.buf.length]);
    const legacy = new FormData();
    legacy.append("file", new Blob([new Uint8Array(sample)], { type: "application/pdf" }), "cert.pdf");
    const cert = await call("/activities/upload-certificate", "POST", facX.token, undefined, legacy);
    const url = cert.data?.data?.fileUrl as string;
    const certDisk = await inA(() => fs.readFileSync(path.join(tenantUploadsRoot(), url.replace(/^\/uploads\//, ""))));
    const certGet = await call(`${ORIGIN}${url}`, "GET", facX.token);
    assert(cert.status === 200 && isEncryptedFile(certDisk) && certGet.status === 200 && certGet.buf.equals(sample), "Certificate uploads are stored encrypted and open normally", [cert.status, certGet.status]);
    const plainPath = await inA(() => path.join(ensureDir(path.join(tenantUploadsRoot(), "documents")), plainName));
    fs.writeFileSync(plainPath, sample);
    const plainGet = await call(`${ORIGIN}/uploads/documents/${plainName}`, "GET", admin.token);
    assert(plainGet.status === 200 && plainGet.buf.equals(sample), "Files stored before encryption still open", plainGet.status);
    const tampered = Buffer.from(onDisk);
    tampered[tampered.length - 5] ^= 0xff;
    await inA(() => fs.writeFileSync(path.resolve(tenantSecureRoot(), doc!.storagePath), tampered));
    const tdl = await call(`/documents/${docId}/download`, "GET", facX.token);
    assert(tdl.status >= 400 && !tdl.buf.includes(Buffer.from(`secret evidence`)), "A tampered file is refused, not served", tdl.status);
    const dotfile = await call(`${ORIGIN}/uploads/documents/.hidden`, "GET", admin.token);
    assert(dotfile.status === 404, "Hidden files are never served", dotfile.status);
  } finally {
    if (settingsBefore) await call("/admin/settings", "PUT", admin.token, settingsBefore).catch(() => undefined);
    await inA(async () => {
      fs.rmSync(path.join(tenantUploadsRoot(), "documents", plainName), { force: true });
      const docs = await DocumentRecord.find({ ownerId: { $in: created.users } }).lean();
      for (const d of docs) if (d.storagePath) fs.rmSync(path.resolve(tenantSecureRoot(), d.storagePath), { force: true });
      await DocumentRecord.deleteMany({ ownerId: { $in: created.users } });
      if (fieldId) await CustomField.deleteOne({ _id: fieldId });
      await CustomFieldValues.deleteMany({ recordId: fx.pub._id });
      await ReportSnapshot.collection.deleteMany({ periodId: fx.period._id });
      await ReportingPeriod.deleteOne({ _id: fx.period._id });
      await ReportSchedule.deleteMany({});
      await mongoose.connection.useDb(A.dbName).collection("notifications").deleteMany({ title: `Draft report ready: P91 Quarter ${stamp}` });
      await Publication.deleteMany({ facultyId: { $in: created.faculty } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
    });
    await mongoose.disconnect();
  }

  console.log("\n================================================================");
  console.log(`  RESULTS: ${passed} passed, ${failed} failed`);
  console.log("================================================================");
  if (failed > 0) process.exit(1);
}

run().catch(async (e) => {
  console.error("Test run crashed:", e);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
