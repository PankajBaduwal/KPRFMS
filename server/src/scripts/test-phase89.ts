// PHASE 89 — CLOSING THE ADDENDUM GAPS (phase 8)
// Funded and seed-money publication classes and partner filters; accreditation coordinators on the
// tracker (read only, no appraisal marks); evidence versions and shared documents; Excel import of
// records and teaching workload; ERP/HRMS API keys; configurable role permissions with fixed floors;
// two-person erasure of a graduated student's personal details.
import "./dev-seed/requireDevEnvironment.js";
import mongoose, { Types } from "mongoose";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import ExcelJS from "exceljs";
import { User } from "../models/User.js";
import { Faculty } from "../models/Faculty.js";
import { Department } from "../models/Department.js";
import { Publication } from "../models/Publication.js";
import { CanonicalPublication } from "../models/CanonicalPublication.js";
import { Project } from "../models/Project.js";
import { Patent } from "../models/Patent.js";
import { ResearchLink } from "../models/ResearchLink.js";
import { PartnerInstitution, normalizeInstitutionName } from "../models/PartnerInstitution.js";
import { DocumentRecord } from "../models/Document.js";
import { FacultyAchievement } from "../models/FacultyAchievement.js";
import { FacultyAllocation } from "../models/FacultyAllocation.js";
import { Subject } from "../models/Subject.js";
import { Program } from "../models/Program.js";
import { Student } from "../models/Student.js";
import { StudentMentoring } from "../models/StudentMentoring.js";
import { Delegation } from "../models/Delegation.js";
import { AccreditationTemplate } from "../models/AccreditationTemplate.js";
import { AuditLog } from "../models/AuditLog.js";
import { ApiKey } from "../models/ApiKey.js";
import { RolePermissionPolicy } from "../models/RolePermissionPolicy.js";
import { ErasureRequest } from "../models/Governance.js";
import { publicationExtras } from "../services/appraisal-metrics.js";
import { passesFilter } from "../services/appraisal-engine.js";
import { runInTenant, type TenantContext } from "../tenancy/context.js";
import { tenantDbName } from "../tenancy/dbNames.js";
import { generateToken } from "../utils/jwt.js";
import { hashPassword } from "../utils/password.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
const ROOT = process.env.TEST_API_ROOT || "http://localhost:5055/api";
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/kpriet-fms";
const AY = "2036-2037";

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
const B: TenantContext = { code: "testb", dbName: tenantDbName("testb"), institutionId: "" };
const inA = <R>(fn: () => Promise<R>) => runInTenant(A, fn);

type Opts = { token?: string; json?: unknown; form?: FormData; headers?: Record<string, string>; tenant?: string };
async function call(p: string, method = "GET", o: Opts = {}) {
  const res = await fetch(`${ROOT}/t/${o.tenant ?? "testa"}${p}`, {
    method,
    headers: {
      ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}),
      ...(o.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(o.headers ?? {}),
    },
    body: o.form ?? (o.json === undefined ? undefined : JSON.stringify(o.json)),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let data: any = buf.toString("utf8");
  try {
    data = JSON.parse(data);
  } catch {
    /* not JSON */
  }
  return { status: res.status, data, type: res.headers.get("content-type") ?? "" };
}
const a = (p: string, method = "GET", token?: string, json?: unknown) => call(p, method, { token, json });
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return {
      user: u,
      token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any),
    };
  });
}

async function xlsx(headers: string[], rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const sh = wb.addWorksheet("Data");
  sh.addRow(headers);
  for (const r of rows) sh.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const fileForm = (buf: Buffer, name: string, type: string, extra: Record<string, string> = {}) => {
  const f = new FormData();
  f.append("file", new Blob([new Uint8Array(buf)], { type }), name);
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  return f;
};
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const pdf = (tag: string) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj << >> endobj\n%%EOF`);

async function run() {
  console.log("================================================================");
  console.log("  PHASE 89 — CLOSING THE ADDENDUM GAPS");
  console.log("================================================================");

  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[] };
  const templateIds: string[] = [];

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: "CSE" }).lean();
    const ece = await Department.findOne({ code: "ECE" }).lean();
    if (!cse || !ece) throw new Error("Seed departments CSE/ECE missing");
    const pw = await hashPassword(`P89#Pw${stamp}!`);
    const mk = async (code: string, name: string, dept: typeof cse) => {
      const u = await User.create({
        employeeId: `P89${code}${stamp}`,
        name,
        email: `p89.${code.toLowerCase()}.${stamp}@college.edu`,
        phone: "9876543210",
        role: "FACULTY",
        status: "ACTIVE",
        departmentId: dept!._id,
        passwordHash: pw,
        lastLogin: new Date(),
        emailVerified: true,
      } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: dept!._id, employeeId: u.employeeId, name, designation: "Assistant Professor", employment: { joiningDate: new Date("2030-06-01") } } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    const x = await mk("X", `Dr. P89 Xena ${stamp}`, cse);
    const y = await mk("Y", `Dr. P89 Yusuf ${stamp}`, cse);
    const z = await mk("Z", `Dr. P89 Zara ${stamp}`, ece);
    const partner = await PartnerInstitution.create({
      name: `P89 University of Testing ${stamp}`,
      normalizedName: normalizeInstitutionName(`P89 University of Testing ${stamp}`),
      type: "FOREIGN_UNIVERSITY",
      country: "GB",
      qsRankings: [{ edition: 2025, rank: 140 }],
    } as any);
    const project = (title: string, extra: Record<string, unknown>) =>
      Project.create({ userId: x.u._id, facultyId: x.f._id, departmentId: cse._id, title: `${title} ${stamp}`, fundingAgency: "Institution", piName: x.u.name, requestedAmount: 0, receivedAmount: 0, sanctionedAmount: 100000, academicYear: AY, ...extra } as any);
    const seed = await project("P89 Seed grant", { status: "SANCTIONED", grantCategory: "SEED", verificationStatus: "VERIFIED" });
    const pending = await project("P89 Pending grant", { status: "SUBMITTED", grantCategory: "SPONSORED", verificationStatus: "SUBMITTED" });
    const canonFunded = new Types.ObjectId();
    const canonPending = new Types.ObjectId();
    await ResearchLink.create({ sourceKind: "PROJECT", sourceId: seed._id, outcomeKind: "PUBLICATION", outcomeId: canonFunded, createdBy: x.u._id } as any);
    await ResearchLink.create({ sourceKind: "PROJECT", sourceId: pending._id, outcomeKind: "PUBLICATION", outcomeId: canonPending, createdBy: x.u._id } as any);
    const submittedPub = await Publication.create({
      facultyId: x.f._id,
      userId: x.u._id,
      departmentId: cse._id,
      title: `P89 Awaiting check ${stamp}`,
      journalOrConference: "Journal of Tests",
      publicationDate: new Date("2036-08-10"),
      academicYear: AY,
      publicationType: "JOURNAL",
      indexing: "SCOPUS",
      authorPosition: "FIRST_AUTHOR",
      verificationStatus: "SUBMITTED",
    } as any);
    const prog = await Program.create({ name: "P89 B.E. CSE", code: `P89CSE${stamp}`, departmentId: cse._id, departmentCode: "CSE", degreeLevel: "UG", durationYears: 4, totalSemesters: 8 } as any);
    const grad = await Student.create({ registerNumber: `P89G${stamp}`, name: `P89 Graduate ${stamp}`, email: `p89.grad.${stamp}@student.edu`, programId: prog._id, programCode: prog.code, departmentId: cse._id, batch: "2026-2030", admissionYear: 2026, section: "B", status: "GRADUATED" } as any);
    const active = await Student.create({ registerNumber: `P89A${stamp}`, name: `P89 Current ${stamp}`, programId: prog._id, programCode: prog.code, departmentId: cse._id, batch: "2032-2036", admissionYear: 2032, status: "ACTIVE" } as any);
    await StudentMentoring.create({
      facultyId: x.f._id,
      userId: x.u._id,
      departmentId: cse._id,
      academicYear: AY,
      studentName: grad.name,
      registerNumber: grad.registerNumber,
      department: "CSE",
      batch: grad.batch,
      section: "B",
      mentorRole: "Faculty Mentor",
      startDate: new Date("2036-07-01"),
      academicConcerns: `P89 private concern ${stamp}`,
      interactionRecords: [{ interactionDate: new Date("2036-08-01"), interactionType: "PERSONAL", discussionPoints: `P89 personal matter ${stamp}`, actionPlan: "Follow up", outcome: "Better" }],
    } as any);
    const subject = await Subject.create({
      subjectCode: `P89S${stamp}`,
      subjectName: `P89 Compilers ${stamp}`,
      department: "CSE",
      departmentId: cse._id,
      program: "B.E. CSE",
      semester: 5,
      academicYear: AY,
      credits: 4,
      lectureHours: 3,
      tutorialHours: 1,
      practicalHours: 0,
      totalContactHours: 4,
      batch: "2034-2038",
    } as any);
    return { cse, ece, x, y, z, partner, seed, pending, canonFunded, canonPending, submittedPub, prog, grad, active, subject };
  });
  const CSE = String(fx.cse._id);

  const admin = await tokenIn(A, { email: "admin@college.edu" });
  const principal = await tokenIn(A, { email: "principal@college.edu" });
  const dean = await tokenIn(A, { email: "dean.acad@college.edu" });
  const hod = await tokenIn(A, { email: "hod.cse@college.edu" });
  const facX = await tokenIn(A, { _id: fx.x.u._id });
  const facY = await tokenIn(A, { _id: fx.y.u._id });

  try {
    // ------------------------------------------------------------------
    console.log("\n--- 1. Funded and seed-money classes, partner filters ---");
    const extras = await inA(() =>
      publicationExtras([
        { _id: fx.canonFunded, partnerInstitutionIds: [fx.partner._id], authors: [{ kind: "EXTERNAL", affiliations: [{ country: "DE" }] }] },
        { _id: fx.canonPending, partnerInstitutionIds: [], authors: [] },
      ]),
    );
    const ef = extras.get(String(fx.canonFunded));
    const ep = extras.get(String(fx.canonPending));
    assert(!!ef && ef.fundingClasses.includes("FUNDED") && ef.fundingClasses.includes("SEED_FUNDED") && !ef.fundingClasses.includes("NOT_FUNDED"), "A paper from a verified, sanctioned seed grant counts as funded and seed-funded", ef?.fundingClasses);
    assert(!!ep && ep.fundingClasses.length === 1 && ep.fundingClasses[0] === "NOT_FUNDED", "A paper linked only to an unverified proposal is not funded", ep?.fundingClasses);
    assert(!!ef && ef.qsBands.includes("TOP_200") && ef.qsBands.includes("TOP_1000") && !ef.qsBands.includes("TOP_100"), "A partner ranked 140 falls in the top-200 band and above, not the top 100", ef?.qsBands);
    assert(!!ef && ef.partnerCountries.includes("GB") && ef.partnerCountries.includes("DE") && ef.partnerTypes.includes("FOREIGN_UNIVERSITY") && ef.partnerIds.includes(String(fx.partner._id)), "Countries come from partners and external co-authors; type and partner are recorded", ef);
    const attrs = { ...ef } as any;
    assert(passesFilter({ filter: { fundingClasses: ["SEED_FUNDED"] } } as any, { attrs } as any) && !passesFilter({ filter: { qsBands: ["TOP_100"] } } as any, { attrs } as any), "Report filters use the funding class and QS band");
    const opts = await a("/accreditation/options", "GET", dean.token);
    assert(opts.status === 200 && opts.data?.data?.filters?.fundingClasses?.includes("SEED_FUNDED") && opts.data?.data?.filterValueLabels?.partnerIds?.[String(fx.partner._id)] === fx.partner.name, "Report options list the funding classes and partners by name", opts.data?.data?.filterValueLabels);
    const tpl = (filter: Record<string, unknown>) => ({
      framework: "NBA",
      name: `P89 partner report ${stamp}`,
      edition: "P89 edition",
      items: [{ key: "INTL", code: "9.1", label: "Papers with foreign partners", metric: "PUBLICATIONS", filter, aggregate: "COUNT_UNIQUE", years: 1, required: true, owner: { kind: "HOD" } }],
    });
    const badCountry = await a("/accreditation/templates", "POST", principal.token, tpl({ partnerCountries: ["india"] }));
    assert(bad(badCountry), "A country filter that is not a two-letter code is refused", badCountry.status);
    const goodTpl = await a("/accreditation/templates", "POST", principal.token, tpl({ partnerCountries: ["GB"], qsBands: ["TOP_200"], fundingClasses: ["FUNDED"] }));
    assert(goodTpl.status === 201, "Country, QS-band and funding filters can be used in reports", goodTpl.data?.message);
    if (goodTpl.data?.data?._id) templateIds.push(goodTpl.data.data._id);
    const summary = await a(`/research-records/summary?academicYear=${AY}&departmentId=${CSE}`, "GET", dean.token);
    const bf = summary.data?.data?.publications?.byFunding;
    assert(summary.status === 200 && !!bf && ["FUNDED", "SEED_FUNDED", "SPONSORED_FUNDED", "NOT_FUNDED"].every((k) => typeof bf[k] === "number"), "The research summary counts papers by funding class", [summary.status, bf]);

    // ------------------------------------------------------------------
    console.log("\n--- 2. Accreditation coordinators follow the tracker, read only ---");
    const before = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, "GET", facY.token);
    assert(before.status === 403, "A faculty member without a role cannot open the tracker", before.status);
    const grant = await a("/delegations", "POST", dean.token, { delegateUserId: String(fx.y.u._id), departmentIds: [CSE], recordTypes: [], endsAt: new Date(Date.now() + 20 * 86400000).toISOString(), reason: "P89 NBA coordinator", capability: "ACCREDITATION_REPORTS" });
    assert(grant.status === 201, "The Dean names an accreditation coordinator", grant.data?.message);
    const coord = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, "GET", facY.token);
    assert(coord.status === 200 && coord.data?.data?.appraisalVisible === false, "The coordinator sees the department tracker without appraisal marks", [coord.status, coord.data?.data?.appraisalVisible]);
    const coordEce = await a(`/performance/tracker?academicYear=${AY}&departmentId=${String(fx.ece._id)}`, "GET", facY.token);
    assert(coordEce.status === 403, "Only for the departments named", coordEce.status);
    const coordTarget = await a("/performance/targets", "POST", facY.token, { academicYear: AY, departmentId: CSE, label: "Scopus papers", metric: "PUBLICATIONS", filter: {}, aggregate: "COUNT_UNIQUE", target: 3 });
    assert(coordTarget.status === 403, "but cannot set targets", coordTarget.status);

    // ------------------------------------------------------------------
    console.log("\n--- 3. Evidence versions and shared documents ---");
    const up = await call("/documents/upload", "POST", { token: facX.token, form: fileForm(pdf(`v1 ${stamp}`), "order.pdf", "application/pdf", { title: `P89 Appointment order ${stamp}`, documentType: "CERTIFICATE" }) });
    assert(up.status === 201, "Faculty upload evidence to their vault", up.data?.message);
    const docId = up.data?.data?._id as string;
    const ach = await inA(async () => {
      const base = { facultyId: fx.x.f._id, userId: fx.x.u._id, departmentId: fx.cse._id, facultyName: fx.x.u.name, academicYear: AY, category: "AWARD", body: "P89 Society", date: new Date("2036-09-01"), documentIds: [new Types.ObjectId(docId)] };
      const draft = await FacultyAchievement.create({ ...base, title: `P89 Draft award ${stamp}`, status: "DRAFT" } as any);
      const verified = await FacultyAchievement.create({ ...base, title: `P89 Verified award ${stamp}`, status: "VERIFIED" } as any);
      return { draft, verified };
    });
    const usage1 = await a(`/documents/${docId}/usage`, "GET", facX.token);
    assert(usage1.status === 200 && usage1.data?.data?.length === 2, "One document can serve several records, and the vault shows which", usage1.data?.data);
    const otherVersion = await call(`/documents/${docId}/versions`, "POST", { token: facY.token, form: fileForm(pdf(`y ${stamp}`), "order.pdf", "application/pdf") });
    assert(otherVersion.status === 403 || otherVersion.status === 404, "Nobody else can replace someone's evidence", otherVersion.status);
    const v2 = await call(`/documents/${docId}/versions`, "POST", { token: facX.token, form: fileForm(pdf(`v2 ${stamp}`), "order-corrected.pdf", "application/pdf", { note: "Signed copy" }) });
    assert(v2.status === 201 && v2.data?.data?.document?.version === 2 && v2.data?.data?.recordsMoved?.length === 1 && v2.data?.data?.verifiedRecordsKept?.length === 1, "A new version moves records still being prepared and leaves verified ones on the version they were verified with", v2.data?.data && { v: v2.data.data.document?.version, moved: v2.data.data.recordsMoved, kept: v2.data.data.verifiedRecordsKept });
    const v2Id = v2.data?.data?.document?._id as string;
    const now = await inA(async () => ({
      draft: await FacultyAchievement.findById(ach.draft._id).lean(),
      verified: await FacultyAchievement.findById(ach.verified._id).lean(),
    }));
    assert(String(now.draft?.documentIds?.[0]) === v2Id && String(now.verified?.documentIds?.[0]) === docId, "The draft points at version 2; the verified record still at version 1", [now.draft?.documentIds, now.verified?.documentIds]);
    const hist = await a(`/documents/${v2Id}/versions`, "GET", facX.token);
    assert(hist.status === 200 && hist.data?.data?.length === 2 && hist.data.data[0].version === 2 && hist.data.data[1].isLatest === false, "The history lists both versions, newest first", hist.data?.data?.map((d: any) => [d.version, d.isLatest]));
    const oldStill = await call(`/documents/${docId}/download`, "GET", { token: facX.token });
    assert(oldStill.status === 200, "The earlier version can still be downloaded", oldStill.status);
    const list = await a(`/documents?search=${encodeURIComponent(`P89 Appointment order ${stamp}`)}`, "GET", facX.token);
    const listed = (list.data?.data?.items ?? []).map((d: any) => d._id);
    assert(list.status === 200 && listed.includes(v2Id) && !listed.includes(docId), "The vault lists only the latest version", listed);
    const stale = await call(`/documents/${docId}/versions`, "POST", { token: facX.token, form: fileForm(pdf(`v3 ${stamp}`), "x.pdf", "application/pdf") });
    assert(stale.status === 409, "A new version must be added to the latest one", stale.status);
    const usage2 = await a(`/documents/${v2Id}/usage`, "GET", facX.token);
    assert(usage2.data?.data?.some((u: any) => u.version === 1 && u.status === "VERIFIED") && usage2.data?.data?.some((u: any) => u.version === 2), "Usage shows which version each record uses", usage2.data?.data);

    // ------------------------------------------------------------------
    console.log("\n--- 4. Excel import of records and teaching workload ---");
    const templates = await a("/records-import/templates", "GET", facX.token);
    assert(templates.status === 200 && templates.data?.data?.length === 7, "Templates exist for publications, projects, patents, copyrights, consultancy, events and workload", templates.data?.data?.map((t: any) => t.kind));
    const tplFile = await call("/records-import/PUBLICATION/template", "GET", { token: facX.token });
    assert(tplFile.status === 200 && tplFile.type.includes("spreadsheetml"), "The publication template downloads as Excel", tplFile.type);
    const doi = `10.5555/p89.${stamp}`;
    const pubHeaders = ["Employee ID", "Title", "Type", "Journal or Conference", "DOI", "Publication Date", "Academic Year", "Indexing", "Quartile", "Author Position"];
    const pubRow = (emp: string, title: string, d = doi, journal = "Journal of Imports", date = "2036-09-15") => [emp, title, "Journal", journal, d, date, AY, "Scopus", "Q1", "First Author"];
    const pubFile = await xlsx(pubHeaders, [
      pubRow(fx.x.u.employeeId, `P89 Imported paper ${stamp}`),
      pubRow(fx.x.u.employeeId, `P89 Imported paper again ${stamp}`),
      pubRow(`NOPE${stamp}`, `P89 Unknown author ${stamp}`, `10.5555/p89.none.${stamp}`),
      pubRow(fx.z.u.employeeId, `P89 ECE paper ${stamp}`, `10.5555/p89.ece.${stamp}`),
      pubRow(fx.y.u.employeeId, `P89 Bad row ${stamp}`, "", "", "not a date"),
    ]);
    const prev = await call("/records-import/PUBLICATION/preview", "POST", { token: hod.token, form: fileForm(pubFile, "pubs.xlsx", XLSX) });
    const rows = prev.data?.data?.rows ?? [];
    assert(prev.status === 200 && prev.data?.data?.committed === false && prev.data?.data?.summary?.valid === 1 && prev.data?.data?.summary?.errors === 4, "Checking the file reports one good row and four problems, saving nothing", prev.data?.data?.summary ?? prev.data);
    assert(rows[1]?.errors?.some((e: string) => /more than once/.test(e)) && rows[2]?.errors?.some((e: string) => /No faculty member/.test(e)) && rows[3]?.errors?.some((e: string) => /not in your department/.test(e)) && rows[4]?.errors?.length >= 2, "Duplicates, unknown staff, other departments and bad values are each explained", rows.map((r: any) => r.errors));
    const nothingYet = await inA(() => Publication.countDocuments({ title: `P89 Imported paper ${stamp}` }));
    assert(nothingYet === 0, "Nothing is saved by the check", nothingYet);
    const commit = await call("/records-import/PUBLICATION/commit", "POST", { token: hod.token, form: fileForm(pubFile, "pubs.xlsx", XLSX) });
    assert(commit.status === 200 && commit.data?.data?.summary?.saved === 1, "Importing saves the valid row only", commit.data?.data?.summary ?? commit.data);
    const imported = await inA(() => Publication.findOne({ title: `P89 Imported paper ${stamp}` }).lean());
    assert(!!imported && String(imported.facultyId) === String(fx.x.f._id) && imported.verificationStatus === "SUBMITTED" && !!(imported as any).canonicalId, "The paper belongs to the faculty member, joins the shared record and waits for verification", imported && { s: imported.verificationStatus, c: (imported as any).canonicalId });
    const again = await call("/records-import/PUBLICATION/preview", "POST", { token: hod.token, form: fileForm(await xlsx(pubHeaders, [pubRow(fx.x.u.employeeId, `P89 Imported paper ${stamp}`)]), "pubs.xlsx", XLSX) });
    assert(again.data?.data?.rows?.[0]?.errors?.some((e: string) => /already recorded/.test(e)), "Importing the same DOI again for the same person is refused", again.data?.data?.rows?.[0]?.errors);
    const yForX = await call("/records-import/PUBLICATION/preview", "POST", { token: facY.token, form: fileForm(await xlsx(pubHeaders, [pubRow(fx.x.u.employeeId, `P89 Someone else ${stamp}`, `10.5555/p89.y.${stamp}`)]), "pubs.xlsx", XLSX) });
    assert(yForX.data?.data?.rows?.[0]?.errors?.some((e: string) => /only your own/.test(e)), "Faculty can import only their own records", yForX.data?.data?.rows?.[0]?.errors);

    const projHeaders = ["Employee ID", "Title", "Funding Agency", "Grant Category", "Requested Amount", "Sanctioned Amount", "Academic Year", "Status"];
    const projFile = await xlsx(projHeaders, [
      [fx.x.u.employeeId, `P89 Imported grant ${stamp}`, "DST", "Sponsored", 900000, 800000, AY, "Sanctioned"],
      [fx.x.u.employeeId, `P89 Draft grant ${stamp}`, "DST", "Seed", 10000, 0, AY, "Draft"],
    ]);
    const projCommit = await call("/records-import/PROJECT/commit", "POST", { token: facX.token, form: fileForm(projFile, "projects.xlsx", XLSX) });
    const projSaved = await inA(() => Project.findOne({ title: `P89 Imported grant ${stamp}` }).lean());
    assert(projCommit.status === 200 && projCommit.data?.data?.summary?.saved === 1 && projCommit.data?.data?.rows?.[1]?.errors?.some((e: string) => /drafts/i.test(e)) && projSaved?.verificationStatus === "SUBMITTED" && projSaved?.grantCategory === "SPONSORED", "Projects import as submitted for verification; drafts are refused", [projCommit.data?.data?.summary, projSaved?.verificationStatus]);
    const patFile = await xlsx(["Employee ID", "Title", "Application Number", "Inventors", "Filing Date", "Status", "Academic Year"], [
      [fx.x.u.employeeId, `P89 Imported patent ${stamp}`, `APP${stamp}`, "Xena, R. Kumar", "2036-07-20", "Filed", AY],
      [fx.x.u.employeeId, `P89 No inventor patent ${stamp}`, `APPN${stamp}`, "", "2036-07-21", "Filed", AY],
    ]);
    const patPrev = await call("/records-import/PATENT/preview", "POST", { token: facX.token, form: fileForm(patFile, "patents.xlsx", XLSX) });
    assert(patPrev.data?.data?.rows?.[1]?.errors?.some((e: string) => /Inventors is required/.test(e)), "A missing required value is caught when the file is checked", patPrev.data?.data?.rows?.[1]?.errors);
    const patCommit = await call("/records-import/PATENT/commit", "POST", { token: facX.token, form: fileForm(patFile, "patents.xlsx", XLSX) });
    const patSaved = await inA(() => Patent.findOne({ title: `P89 Imported patent ${stamp}` }).lean());
    assert(patCommit.data?.data?.summary?.saved === 1 && (patSaved as any)?.verificationStatus === "SUBMITTED", "Patents import and wait for verification", [patCommit.data?.data?.rows?.[0]?.errors, (patSaved as any)?.verificationStatus]);

    const wlHeaders = ["Employee ID", "Subject Code", "Section", "Semester", "Academic Year", "Lecture Hours", "Tutorial Hours", "Practical Hours"];
    const wlFile = await xlsx(wlHeaders, [
      [fx.x.u.employeeId, `P89S${stamp}`, "A", 5, AY, 3, 1, 0],
      [fx.y.u.employeeId, `NOSUBJ${stamp}`, "A", 5, AY, 3, 0, 0],
    ]);
    const wlFac = await call("/records-import/WORKLOAD/preview", "POST", { token: facX.token, form: fileForm(wlFile, "wl.xlsx", XLSX) });
    assert(wlFac.status === 403, "Faculty cannot import teaching workload", wlFac.status);
    const wl = await call("/records-import/WORKLOAD/commit", "POST", { token: hod.token, form: fileForm(wlFile, "wl.xlsx", XLSX) });
    const alloc = await inA(() => FacultyAllocation.findOne({ subjectCode: `P89S${stamp}` }).lean());
    assert(wl.status === 200 && wl.data?.data?.summary?.saved === 1 && wl.data?.data?.rows?.[1]?.errors?.some((e: string) => /not set up/.test(e)) && alloc?.totalHours === 4 && /Imported from/.test(alloc?.remarks ?? ""), "The HOD imports workload as subject allocations, marked as imported; unknown subjects are refused", [wl.data?.data?.summary ?? wl.data, alloc?.totalHours, alloc?.remarks]);
    const wlAgain = await call("/records-import/WORKLOAD/preview", "POST", { token: hod.token, form: fileForm(wlFile, "wl.xlsx", XLSX) });
    assert(wlAgain.data?.data?.rows?.[0]?.errors?.some((e: string) => /already exists/.test(e)), "Importing the same allocation again is refused", wlAgain.data?.data?.rows?.[0]);

    // ------------------------------------------------------------------
    console.log("\n--- 5. ERP / HRMS API keys ---");
    const hodKey = await a("/governance/api-keys", "POST", hod.token, { name: `P89 HOD key ${stamp}`, scopes: ["WORKLOAD"] });
    assert(hodKey.status === 403, "Only the Administrator or Principal can create keys", hodKey.status);
    const mkKey = await a("/governance/api-keys", "POST", principal.token, { name: `P89 Campus ERP ${stamp}`, scopes: ["WORKLOAD"], expiresInDays: 30 });
    const key = mkKey.data?.data?.key as string;
    assert(mkKey.status === 201 && /^fck_/.test(key ?? "") && !mkKey.data?.data?.record?.hash, "The key is shown once, and its hash is never sent back", mkKey.status);
    const keys = await a("/governance/api-keys", "GET", principal.token);
    const raw = JSON.stringify(keys.data);
    assert(keys.status === 200 && !raw.includes(key) && !raw.includes('"hash"') && keys.data?.data?.some((k: any) => k.prefix === key.slice(0, 12)), "The key list shows only the first characters", keys.status);
    const stored = await inA(() => ApiKey.findOne({ prefix: key.slice(0, 12) }).select("+hash").lean());
    assert(!!stored && stored.hash !== key && stored.hash.length === 64, "Only a hash of the key is stored");
    const noKey = await call("/erp/v1/ping", "GET");
    assert(noKey.status === 401, "ERP endpoints need a key", noKey.status);
    const ping = await call("/erp/v1/ping", "GET", { headers: { "X-API-Key": key } });
    assert(ping.status === 200 && ping.data?.data?.role === "PRINCIPAL", "A valid key is accepted and acts with its creator's role", ping.data);
    const wrongScope = await call("/erp/v1/feedback/preview", "POST", { headers: { "X-API-Key": key }, json: { rows: [{ "Employee ID": "X" }] } });
    assert(wrongScope.status === 403, "A key can only send the kinds of data it was made for", wrongScope.status);
    const viaApi = await call("/erp/v1/workload/preview", "POST", { headers: { "X-API-Key": key }, json: { rows: [{ "Employee ID": fx.y.u.employeeId, "Subject Code": `P89S${stamp}`, Section: "B", Semester: 5, "Academic Year": AY, "Lecture Hours": 2 }] } });
    assert(viaApi.status === 200 && viaApi.data?.data?.committed === false && viaApi.data?.data?.summary?.total === 1, "The ERP sends JSON rows with the template's column headings", viaApi.data?.data?.summary ?? viaApi.data);
    const otherTenant = await call("/erp/v1/ping", "GET", { tenant: "testb", headers: { "X-API-Key": key } });
    assert(otherTenant.status === 401, "A key works only at its own institution", otherTenant.status);
    let used = 0;
    for (let i = 0; i < 20 && used < 3; i++) {
      used = await inA(() => AuditLog.countDocuments({ action: "API_KEY_USED", resourceId: String(stored?._id) } as any));
      if (used < 3) await new Promise((r) => setTimeout(r, 100));
    }
    assert(used >= 3, "Every call with the key is in the audit log, refused ones included", used);
    const revoke = await a(`/governance/api-keys/${String(stored?._id)}`, "DELETE", principal.token);
    const afterRevoke = await call("/erp/v1/ping", "GET", { headers: { "X-API-Key": key } });
    assert(revoke.status === 200 && afterRevoke.status === 401, "A revoked key stops working at once", [revoke.status, afterRevoke.status]);

    // ------------------------------------------------------------------
    console.log("\n--- 6. Configurable role permissions ---");
    const hodView = await a("/governance/permissions", "GET", hod.token);
    assert(hodView.status === 403, "Only the Administrator or Principal see role permissions", hodView.status);
    const view = await a("/governance/permissions", "GET", principal.token);
    assert(view.status === 200 && view.data?.data?.grants?.MANAGE_TARGETS?.includes("HOD") && view.data?.data?.fixedRules?.length >= 3, "By default HODs manage targets; the fixed rules are listed", view.data?.data?.grants?.MANAGE_TARGETS);
    const badGrant = await a("/governance/permissions", "PUT", principal.token, { grants: { VERIFY_RESEARCH: ["FACULTY"] } });
    assert(bad(badGrant), "A permission cannot be given to a role it is not meant for", badGrant.status);
    const dropPrincipal = await a("/governance/permissions", "PUT", principal.token, { grants: { MANAGE_TARGETS: ["ADMIN", "DEAN"], VERIFY_RESEARCH: ["ADMIN", "DEAN"], REPORTS_OWN_DEPARTMENT: ["HOD", "FACULTY"] } });
    assert(dropPrincipal.status === 200 && dropPrincipal.data?.data?.grants?.MANAGE_TARGETS?.includes("PRINCIPAL") && !dropPrincipal.data?.data?.grants?.MANAGE_TARGETS?.includes("HOD"), "The Principal always keeps a permission; HODs lose target setting", dropPrincipal.data?.data?.grants?.MANAGE_TARGETS);
    const hodTarget = await a("/performance/targets", "POST", hod.token, { academicYear: AY, departmentId: CSE, label: "Scopus papers", metric: "PUBLICATIONS", filter: {}, aggregate: "COUNT_UNIQUE", target: 3 });
    assert(hodTarget.status === 403 && hodTarget.data?.code === "PERMISSION_NOT_GRANTED", "An HOD without the permission cannot set targets", [hodTarget.status, hodTarget.data?.code]);
    const hodVerify = await a(`/approvals/PUBLICATION/${String(fx.submittedPub._id)}/approve`, "POST", hod.token, { comments: "ok" });
    assert(hodVerify.status === 403 && hodVerify.data?.code === "PERMISSION_NOT_GRANTED", "An HOD not set to verify publications cannot approve one", [hodVerify.status, hodVerify.data?.code]);
    const stillSubmitted = await inA(() => Publication.findById(fx.submittedPub._id).select("verificationStatus").lean());
    assert(stillSubmitted?.verificationStatus === "SUBMITTED", "and the record is unchanged", stillSubmitted?.verificationStatus);
    const facTracker = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, "GET", facX.token);
    assert(facTracker.status === 200 && facTracker.data?.data?.appraisalVisible === false, "Faculty given own-department reports see the tracker, never appraisal marks", [facTracker.status, facTracker.data?.data?.appraisalVisible]);
    const facOther = await a(`/performance/tracker?academicYear=${AY}&departmentId=${String(fx.ece._id)}`, "GET", facX.token);
    assert(facOther.status === 403, "but only for their own department", facOther.status);
    const changedLog = await inA(() => AuditLog.countDocuments({ action: "ROLE_PERMISSIONS_CHANGED" } as any));
    assert(changedLog >= 1, "Permission changes are in the audit log", changedLog);
    const restore = await a("/governance/permissions", "PUT", principal.token, { grants: { MANAGE_TARGETS: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"], VERIFY_RESEARCH: ["ADMIN", "PRINCIPAL", "DEAN", "HOD"], REPORTS_OWN_DEPARTMENT: ["HOD"] } });
    const facAfter = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, "GET", facX.token);
    assert(restore.status === 200 && facAfter.status === 403, "Restoring the defaults takes effect at once", [restore.status, facAfter.status]);

    // ------------------------------------------------------------------
    console.log("\n--- 7. Erasing a graduated student's personal details ---");
    const cand = await a("/governance/erasure/students", "GET", principal.token);
    const ids = (cand.data?.data ?? []).map((c: any) => c.studentId);
    assert(cand.status === 200 && ids.includes(String(fx.grad._id)) && !ids.includes(String(fx.active._id)), "Graduated students are listed; current students are not", cand.status);
    const hodCand = await a("/governance/erasure/students", "GET", hod.token);
    assert(hodCand.status === 403, "Only the Principal or Administrator handle erasure", hodCand.status);
    const activeReq = await a("/governance/erasure/students", "POST", principal.token, { studentId: String(fx.active._id), reason: `P89 test request ${stamp}` });
    assert(activeReq.status === 409, "A current student's details cannot be erased", activeReq.status);
    // A published paper that lists the student as an author
    const gradName = fx.grad.name;
    const paper = await inA(() => CanonicalPublication.collection.insertOne({ title: `P89 Paper with a student ${stamp}`, publicationDate: new Date("2036-08-01"), year: 2036, authors: [{ order: 1, name: gradName, kind: "STUDENT", studentId: fx.grad._id, registerNumber: fx.grad.registerNumber, isCorresponding: false, affiliations: [] }] } as any));
    const req = await a("/governance/erasure/students", "POST", principal.token, { studentId: String(fx.grad._id), reason: `P89 graduate asked ${stamp}` });
    const reqId = req.data?.data?._id as string;
    assert(req.status === 201 && req.data?.data?.subjectType === "STUDENT" && !JSON.stringify(req.data?.data).includes(`P89 Graduate ${stamp}`), "The request is recorded without copying the student's name", req.data?.data);
    const self = await a(`/governance/erasure/${reqId}/decide`, "POST", principal.token, { approve: true });
    assert(self.status === 403, "The person who asked cannot approve it", self.status);
    const ok = await a(`/governance/erasure/${reqId}/decide`, "POST", admin.token, { approve: true });
    assert(ok.status === 200 && ok.data?.data?.status === "APPLIED", "A second person approves and the details are erased", ok.data?.message);
    const after = await inA(async () => ({
      s: await Student.findById(fx.grad._id).lean(),
      m: await StudentMentoring.findOne({ registerNumber: fx.grad.registerNumber }).lean(),
    }));
    assert(after.s?.name === `Former student (…${fx.grad.registerNumber.slice(-4)})` && !after.s?.email && !after.s?.section && !!after.s?.personalDataErasedAt && after.s?.registerNumber === fx.grad.registerNumber, "Name, email and section are cleared; the register number stays so records stay linked", after.s && { n: after.s.name, e: after.s.email, r: after.s.registerNumber });
    const paperAfter = await inA(() => CanonicalPublication.collection.findOne({ _id: paper.insertedId }));
    assert((paperAfter as any)?.authors?.[0]?.name === gradName, "The student's name stays on work already published", (paperAfter as any)?.authors?.[0]?.name);
    await inA(() => CanonicalPublication.collection.deleteOne({ _id: paper.insertedId }));
    const mJson = JSON.stringify(after.m ?? {});
    assert(!!after.m && !mJson.includes(`P89 private concern ${stamp}`) && !mJson.includes(`P89 personal matter ${stamp}`) && !mJson.includes(`P89 Graduate ${stamp}`), "Mentoring notes about the student are cleared too", after.m?.studentName);
    const listed2 = await a(`/students?search=${encodeURIComponent(fx.grad.registerNumber)}`, "GET", principal.token);
    const row = (listed2.data?.data?.data ?? listed2.data?.data ?? []).find?.((s: any) => String(s._id) === String(fx.grad._id));
    assert(listed2.status === 200 && !!row && row.registerNumber !== fx.grad.registerNumber && row.registerNumber.endsWith(fx.grad.registerNumber.slice(-4)), "The student list shows the register number masked", row?.registerNumber);
    const look = await a(`/students/lookup?search=${encodeURIComponent(fx.grad.registerNumber)}`, "GET", facX.token);
    assert(look.status === 200 && !(look.data?.data ?? []).some((s: any) => String(s._id) === String(fx.grad._id)), "An erased student can no longer be linked to new records", look.data?.data);
  } finally {
    await inA(async () => {
      await Delegation.deleteMany({ delegateUserId: fx.y.u._id });
      for (const t of templateIds) await AccreditationTemplate.deleteOne({ _id: t });
      const docs = await DocumentRecord.find({ ownerId: { $in: created.users } }).lean();
      for (const d of docs) if (d.storagePath) fs.rmSync(d.storagePath, { force: true });
      await DocumentRecord.deleteMany({ ownerId: { $in: created.users } });
      await FacultyAchievement.deleteMany({ facultyId: { $in: created.faculty } });
      await FacultyAllocation.deleteMany({ subjectCode: `P89S${stamp}` });
      await Subject.deleteMany({ _id: fx.subject._id });
      await StudentMentoring.deleteMany({ facultyId: { $in: created.faculty } });
      await ErasureRequest.deleteMany({ studentId: { $in: [fx.grad._id, fx.active._id] } });
      await Student.deleteMany({ _id: { $in: [fx.grad._id, fx.active._id] } });
      await Program.deleteMany({ _id: fx.prog._id });
      await ApiKey.deleteMany({ name: { $regex: stamp } });
      await RolePermissionPolicy.deleteMany({});
      await ResearchLink.deleteMany({ sourceId: { $in: [fx.seed._id, fx.pending._id] } });
      await PartnerInstitution.deleteOne({ _id: fx.partner._id });
      await CanonicalPublication.deleteMany({ title: { $regex: stamp } });
      await Publication.deleteMany({ facultyId: { $in: created.faculty } });
      await Project.deleteMany({ facultyId: { $in: created.faculty } });
      await Patent.deleteMany({ title: { $regex: stamp } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
    });
    await runInTenant(B, async () => undefined);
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
