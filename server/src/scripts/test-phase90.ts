// PHASE 90 — ACTIVITY FORMS DESIGNED BY THE INSTITUTION (addendum 5.1, A12)
// The Principal, Dean or an administrator designs a new kind of activity with its own fields;
// faculty fill it in once; the HOD, Dean or Principal verifies it in the approval queue (never the
// owner); a published form keeps its fields so earlier entries still read; verified and pending
// entries are counted by appraisal rules and saved reports; tenants stay apart.
import "./dev-seed/requireDevEnvironment.js";
import mongoose, { Types } from "mongoose";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { User } from "../models/User.js";
import { Faculty } from "../models/Faculty.js";
import { Department } from "../models/Department.js";
import { DocumentRecord } from "../models/Document.js";
import { AuditLog } from "../models/AuditLog.js";
import { ActivityForm, ActivityEntry } from "../models/ActivityForm.js";
import { SavedReport } from "../models/Governance.js";
import { RolePermissionPolicy } from "../models/RolePermissionPolicy.js";
import { loadMetric } from "../services/appraisal-metrics.js";
import { passesFilter } from "../services/appraisal-engine.js";
import { filterProblems } from "../services/appraisal-policy.service.js";
import { runInTenant, type TenantContext } from "../tenancy/context.js";
import { tenantDbName } from "../tenancy/dbNames.js";
import { generateToken } from "../utils/jwt.js";
import { hashPassword } from "../utils/password.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
const ROOT = process.env.TEST_API_ROOT || "http://localhost:5055/api";
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/kpriet-fms";
const AY = "2036-2037";
const DAY = "2036-09-15";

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

type Opts = { token?: string; json?: unknown; form?: FormData; tenant?: string };
async function call(p: string, method = "GET", o: Opts = {}) {
  const res = await fetch(`${ROOT}/t/${o.tenant ?? "testa"}${p}`, {
    method,
    headers: { ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}), ...(o.json !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: o.form ?? (o.json === undefined ? undefined : JSON.stringify(o.json)),
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, data };
}
const a = (p: string, method = "GET", token?: string, json?: unknown) => call(p, method, { token, json });
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}
const pdfForm = (tag: string, title: string) => {
  const f = new FormData();
  f.append("file", new Blob([new Uint8Array(Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj << >> endobj\n%%EOF`))], { type: "application/pdf" }), "evidence.pdf");
  f.append("title", title);
  f.append("documentType", "CERTIFICATE");
  return f;
};

async function run() {
  console.log("================================================================");
  console.log("  PHASE 90 — ACTIVITY FORMS DESIGNED BY THE INSTITUTION");
  console.log("================================================================");

  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[] };
  const formName = `P90 Industry visit ${stamp}`;

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: "CSE" }).lean();
    if (!cse) throw new Error("Seed department CSE missing");
    const pw = await hashPassword(`P90#Pw${stamp}!`);
    const mk = async (code: string, name: string) => {
      const u = await User.create({
        employeeId: `P90${code}${stamp}`,
        name,
        email: `p90.${code.toLowerCase()}.${stamp}@college.edu`,
        phone: "9876543210",
        role: "FACULTY",
        status: "ACTIVE",
        departmentId: cse._id,
        passwordHash: pw,
        lastLogin: new Date(),
        emailVerified: true,
      } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: cse._id, employeeId: u.employeeId, name, designation: "Assistant Professor", employment: { joiningDate: new Date("2030-06-01") } } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    return { cse, x: await mk("X", `Dr. P90 Xena ${stamp}`), y: await mk("Y", `Dr. P90 Yusuf ${stamp}`) };
  });

  const admin = await tokenIn(A, { email: "admin@college.edu" });
  const principal = await tokenIn(A, { email: "principal@college.edu" });
  const dean = await tokenIn(A, { email: "dean.acad@college.edu" });
  const hod = await tokenIn(A, { email: "hod.cse@college.edu" });
  const hodEce = await tokenIn(A, { role: "HOD", departmentId: { $ne: null }, email: { $ne: "hod.cse@college.edu" } }).catch(() => null);
  const facX = await tokenIn(A, { _id: fx.x.u._id });
  const facY = await tokenIn(A, { _id: fx.y.u._id });

  let settingsBefore: any = null;
  let formId = "";
  let entryId = "";
  try {
    // ------------------------------------------------------------------
    console.log("\n--- 1. An optional module ---");
    settingsBefore = (await a("/admin/settings", "GET", admin.token)).data?.data;
    await a("/admin/settings", "PUT", admin.token, { ...settingsBefore, enabledModules: (settingsBefore?.enabledModules ?? []).filter((m: string) => m !== "customBuilder") });
    const off = await a("/custom-activities/forms", "GET", facX.token);
    assert(off.status === 403 && off.data?.code === "MODULE_DISABLED", "With the builder module off, activity forms are closed", off.status);
    await a("/admin/settings", "PUT", admin.token, { ...settingsBefore, enabledModules: [...new Set([...(settingsBefore?.enabledModules ?? []), "customBuilder"])] });

    // ------------------------------------------------------------------
    console.log("\n--- 2. Designing a form ---");
    const design = {
      name: formName,
      description: "Visits to industry with students",
      category: "TEACHING",
      evidenceRequired: true,
      amountFieldKey: "sponsorship",
      hoursFieldKey: "hours",
      fields: [
        { key: "company", label: "Company visited", type: "TEXT", required: true },
        { key: "hours", label: "Hours on site", type: "NUMBER", required: true },
        { key: "sponsorship", label: "Sponsorship received", type: "NUMBER" },
        { key: "mode", label: "Mode", type: "SELECT", options: ["On site", "Virtual"], required: true },
      ],
    };
    const byFaculty = await a("/custom-activities/forms", "POST", facX.token, design);
    const byHod = await a("/custom-activities/forms", "POST", hod.token, design);
    assert(byFaculty.status === 403 && byHod.status === 403, "Faculty and HODs cannot design forms", [byFaculty.status, byHod.status]);
    const badMap = await a("/custom-activities/forms", "POST", dean.token, { ...design, name: `${formName} bad`, hoursFieldKey: "company" });
    assert(bad(badMap), "Hours must come from a number field on the form", badMap.data?.message);
    const oneChoice = await a("/custom-activities/forms", "POST", dean.token, { ...design, name: `${formName} one`, fields: [{ label: "Pick", type: "SELECT", options: ["Only"] }] });
    assert(bad(oneChoice), "A choice field needs at least two choices", oneChoice.data?.message);
    const made = await a("/custom-activities/forms", "POST", dean.token, design);
    formId = made.data?.data?._id;
    assert(made.status === 201 && made.data?.data?.status === "DRAFT" && made.data?.data?.version === 1 && made.data?.data?.fields?.length === 4, "The Dean designs a form; it starts as a draft", made.data?.message);
    const dup = await a("/custom-activities/forms", "POST", principal.token, { ...design, name: formName.toUpperCase() });
    assert(dup.status === 409, "Two forms cannot share a name", dup.status);
    const hiddenDraft = await a("/custom-activities/forms", "GET", facX.token);
    assert(hiddenDraft.status === 200 && !(hiddenDraft.data?.data ?? []).some((f: any) => f._id === formId), "Faculty do not see draft forms", hiddenDraft.data?.data?.length);
    const tooEarly = await a("/custom-activities/entries", "POST", facX.token, { formId, title: "P90 Early visit", date: DAY, values: {} });
    assert(tooEarly.status === 409, "No entries until the form is published", tooEarly.status);
    const pub = await a(`/custom-activities/forms/${formId}/publish`, "POST", principal.token);
    assert(pub.status === 200 && pub.data?.data?.status === "PUBLISHED", "The Principal publishes the form", pub.data?.message);
    const listed = await a("/custom-activities/forms", "GET", facX.token);
    assert((listed.data?.data ?? []).some((f: any) => f._id === formId), "Faculty now see the form", listed.data?.data?.length);

    // ------------------------------------------------------------------
    console.log("\n--- 3. Filling it in ---");
    const unknown = await a("/custom-activities/entries", "POST", facX.token, { formId, title: `P90 Visit to Acme ${stamp}`, date: DAY, values: { salary: 5 } });
    assert(bad(unknown), "Values for fields the form does not have are refused", unknown.data?.message);
    const wrongChoice = await a("/custom-activities/entries", "POST", facX.token, { formId, title: `P90 Visit to Acme ${stamp}`, date: DAY, values: { mode: "By post" } });
    assert(bad(wrongChoice), "A choice outside the list is refused", wrongChoice.data?.message);
    const draft = await a("/custom-activities/entries", "POST", facX.token, { formId, title: `P90 Visit to Acme ${stamp}`, date: DAY, values: { company: "Acme Systems", mode: "On site" } });
    entryId = draft.data?.data?._id;
    assert(draft.status === 201 && draft.data?.data?.status === "DRAFT" && draft.data?.data?.academicYear === AY && draft.data?.data?.formVersion === 1, "A draft is saved with its academic year and form version", draft.data?.data);
    const missing = await a(`/custom-activities/entries/${entryId}/submit`, "POST", facX.token);
    assert(bad(missing) && /Hours on site/.test(missing.data?.message ?? ""), "Required fields are enforced at submission", missing.data?.message);
    await a(`/custom-activities/entries/${entryId}`, "PUT", facX.token, { values: { company: "Acme Systems", mode: "On site", hours: 6, sponsorship: 25000 } });
    const noEvidence = await a(`/custom-activities/entries/${entryId}/submit`, "POST", facX.token);
    assert(bad(noEvidence) && /evidence/i.test(noEvidence.data?.message ?? ""), "Evidence is required when the form says so", noEvidence.data?.message);
    const upY = await call("/documents/upload", "POST", { token: facY.token, form: pdfForm(`y ${stamp}`, `P90 Y file ${stamp}`) });
    const otherDoc = await a(`/custom-activities/entries/${entryId}`, "PUT", facX.token, { documentIds: [upY.data?.data?._id] });
    assert(otherDoc.status === 403, "Someone else's document cannot be used as evidence", otherDoc.status);
    const upX = await call("/documents/upload", "POST", { token: facX.token, form: pdfForm(`x ${stamp}`, `P90 Visit report ${stamp}`) });
    const docX = upX.data?.data?._id;
    await a(`/custom-activities/entries/${entryId}`, "PUT", facX.token, { documentIds: [docX] });
    const sub = await a(`/custom-activities/entries/${entryId}/submit`, "POST", facX.token);
    assert(sub.status === 200 && sub.data?.data?.status === "SUBMITTED", "With the evidence attached, the entry is submitted", sub.data?.message);
    const ySees = await a(`/custom-activities/entries/${entryId}`, "GET", facY.token);
    assert(ySees.status === 404, "Another faculty member cannot see the entry", ySees.status);
    const yDraft = await a("/custom-activities/entries", "POST", facY.token, { formId, title: `P90 Y draft ${stamp}`, date: DAY, values: {} });
    const team = await a("/custom-activities/entries?scope=team", "GET", hod.token);
    const teamIds = (team.data?.data ?? []).map((e: any) => e._id);
    assert(team.status === 200 && teamIds.includes(entryId) && !teamIds.includes(yDraft.data?.data?._id), "The HOD sees submitted entries in the department, not drafts", teamIds.length);
    const facTeam = await a("/custom-activities/entries?scope=team", "GET", facX.token);
    assert(facTeam.status === 403, "Faculty cannot list everyone's entries", facTeam.status);

    // ------------------------------------------------------------------
    console.log("\n--- 4. Verification in the approval queue ---");
    const queue = await a("/approvals?recordType=CUSTOM_ACTIVITY&status=PENDING", "GET", hod.token);
    const inQueue = (queue.data?.data?.items ?? []).find((r: any) => r.id === entryId);
    assert(queue.status === 200 && inQueue?.recordTypeLabel === formName, "The entry is waiting in the HOD's approval queue under the form's name", queue.data?.data?.items?.length);
    const det = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}`, "GET", hod.token);
    const details = det.data?.data?.record?.customDetails ?? {};
    assert(det.status === 200 && details["Company visited"] === "Acme Systems" && details["Hours on site"] === 6 && det.data?.data?.record?.canReview === true && det.data?.data?.record?.documents?.length === 1, "The reviewer sees each field by its label and the evidence", details);
    const evidenceOpen = await call(`/documents/${docX}`, "GET", { token: hod.token });
    assert(evidenceOpen.status === 200, "The HOD can open the evidence attached to the entry", evidenceOpen.status);
    const own = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}/approve`, "POST", facX.token, { comments: "mine" });
    assert(own.status === 403, "The owner cannot verify their own entry", own.status);
    if (hodEce && String(hodEce.user.departmentId) !== String(fx.cse._id)) {
      const otherHod = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}/approve`, "POST", hodEce.token, { comments: "ok" });
      assert(otherHod.status === 403 || otherHod.status === 404, "Another department's HOD cannot verify it", otherHod.status);
    }
    const asAdmin = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}/approve`, "POST", admin.token, { comments: "ok" });
    assert(asAdmin.status === 403, "An administrator does not verify academic records", asAdmin.status);
    const noReason = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}/return`, "POST", hod.token, {});
    assert(bad(noReason), "Returning needs a reason", noReason.status);
    const ret = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}/return`, "POST", hod.token, { reason: "Add the visit permission letter" });
    assert(ret.status === 200 && ret.data?.data?.newStatus === "RETURNED_FOR_CORRECTION", "The HOD returns it for correction", ret.data);
    await a(`/custom-activities/entries/${entryId}`, "PUT", facX.token, { values: { company: "Acme Systems Pvt Ltd", mode: "On site", hours: 6, sponsorship: 25000 } });
    const resub = await a(`/custom-activities/entries/${entryId}/submit`, "POST", facX.token);
    assert(resub.status === 200 && resub.data?.data?.history?.some((h: any) => h.action === "RESUBMITTED"), "The faculty member corrects and resubmits", resub.data?.message);
    await a("/governance/permissions", "PUT", principal.token, { grants: { VERIFY_CUSTOM_ACTIVITIES: ["DEAN"] } });
    const hodBlocked = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}/approve`, "POST", hod.token, { comments: "ok" });
    assert(hodBlocked.status === 403, "When the institution takes this from HODs, the HOD cannot verify", hodBlocked.status);
    await inA(() => RolePermissionPolicy.deleteMany({}));
    const ok = await a(`/approvals/CUSTOM_ACTIVITY/${entryId}/approve`, "POST", hod.token, { comments: "Checked the visit report" });
    assert(ok.status === 200 && ok.data?.data?.newStatus === "VERIFIED", "With HODs allowed again, the HOD verifies it", ok.data);

    // ------------------------------------------------------------------
    console.log("\n--- 5. Changing a published form ---");
    const current = (await a(`/custom-activities/forms/${formId}`, "GET", dean.token)).data?.data;
    const base = { name: current.name, description: current.description, category: current.category, evidenceRequired: current.evidenceRequired, amountFieldKey: current.amountFieldKey, hoursFieldKey: current.hoursFieldKey };
    const keep = current.fields.map((f: any) => ({ key: f.key, label: f.label, type: f.type, options: f.options, required: f.required, active: f.active }));
    const removed = await a(`/custom-activities/forms/${formId}`, "PUT", dean.token, { ...base, fields: keep.filter((f: any) => f.key !== "company") });
    assert(removed.status === 409, "A field in use cannot be removed from a published form", removed.data?.message);
    const retyped = await a(`/custom-activities/forms/${formId}`, "PUT", dean.token, { ...base, fields: keep.map((f: any) => (f.key === "company" ? { ...f, type: "LONG_TEXT" } : f)) });
    assert(retyped.status === 409, "A field in use cannot change type", retyped.data?.message);
    const dropped = await a(`/custom-activities/forms/${formId}`, "PUT", dean.token, { ...base, fields: keep.map((f: any) => (f.key === "mode" ? { ...f, options: ["On site", "Hybrid"] } : f)) });
    assert(dropped.status === 409, "A choice in use cannot be removed", dropped.data?.message);
    const v2 = await a(`/custom-activities/forms/${formId}`, "PUT", dean.token, {
      ...base,
      fields: [...keep.map((f: any) => (f.key === "sponsorship" ? { ...f, active: false } : f.key === "mode" ? { ...f, options: [...f.options, "Hybrid"] } : f)), { key: "students", label: "Students taken", type: "NUMBER" }],
      amountFieldKey: undefined,
    });
    assert(v2.status === 200 && v2.data?.data?.version === 2 && v2.data?.data?.fields?.length === 5, "Adding a field, a choice, or switching one off makes version 2", v2.data?.message);
    const offWrite = await a("/custom-activities/entries", "POST", facY.token, { formId, title: `P90 Y visit ${stamp}`, date: DAY, values: { sponsorship: 10 } });
    assert(bad(offWrite), "A switched-off field no longer takes values", offWrite.data?.message);
    const stillThere = await inA(() => ActivityEntry.findById(entryId).lean());
    assert((stillThere?.values as any)?.sponsorship === 25000 && stillThere?.formVersion === 1, "The earlier entry keeps its value and the version it was made under", stillThere?.values);

    // ------------------------------------------------------------------
    console.log("\n--- 6. Counting in appraisal and reports ---");
    assert(filterProblems("CUSTOM_ACTIVITIES", { activityForms: [formId] }, "Rule").length === 0, "Appraisal rules can be limited to one activity form");
    assert(filterProblems("PUBLICATIONS", { activityForms: [formId] }, "Rule").length === 1, "The activity form filter is refused on other metrics");
    const recs = await inA(() => loadMetric({ metric: "CUSTOM_ACTIVITIES", filter: { activityForms: [formId] } } as any, { facultyIds: [fx.x.f._id], academicYears: [AY] }));
    assert(recs.length === 1 && recs[0].verified && recs[0].hours === 6 && recs[0].amount === 0, "The verified entry counts, with its hours (the amount field was switched off)", recs);
    assert(passesFilter({ filter: { activityForms: [formId] } } as any, recs[0]) && !passesFilter({ filter: { activityForms: [String(new Types.ObjectId())] } } as any, recs[0]), "Rules for another form do not count it");
    const opts = await a("/appraisal-policies/options", "GET", principal.token);
    assert(opts.status !== 200 || opts.data?.data?.filterValueLabels?.activityForms?.[formId] === formName, "Policy screens list the form by name", opts.status);
    const rep = await a("/custom-reports", "POST", dean.token, {
      name: `P90 Industry visit hours ${stamp}`,
      groupBy: "NONE",
      years: 1,
      visibility: "PRIVATE",
      columns: [{ label: "Hours", metric: "CUSTOM_ACTIVITIES", filter: { activityForms: [formId] }, aggregate: "SUM_HOURS" }],
    });
    const ran = await a(`/custom-reports/${rep.data?.data?._id}/run?academicYear=${AY}&departmentId=${fx.cse._id}`, "GET", dean.token);
    assert(rep.status === 201 && ran.status === 200 && ran.data?.data?.total?.cells?.[0]?.verified === 6, "A saved report adds up the hours from the form", [rep.data?.message, ran.data?.data?.total]);

    // ------------------------------------------------------------------
    console.log("\n--- 7. After verification ---");
    const changed = await a(`/custom-activities/entries/${entryId}`, "PUT", facX.token, { title: `P90 Visit to Acme (revised) ${stamp}` });
    assert(changed.status === 200 && changed.data?.data?.status === "SUBMITTED" && changed.data?.data?.verifiedSnapshot?.title === `P90 Visit to Acme ${stamp}`, "Changing a verified entry sends it back for verification, keeping the verified version", changed.data?.data?.verifiedSnapshot);
    const pendingNow = await inA(() => loadMetric({ metric: "CUSTOM_ACTIVITIES", filter: {} } as any, { facultyIds: [fx.x.f._id], academicYears: [AY] }));
    assert(pendingNow.length === 1 && !pendingNow[0].verified, "Meanwhile it counts as pending, not verified", pendingNow[0]?.status);
    const delSubmitted = await a(`/custom-activities/entries/${entryId}`, "DELETE", facX.token);
    assert(delSubmitted.status === 409, "An entry awaiting review cannot be deleted", delSubmitted.status);
    const archive = await a(`/custom-activities/forms/${formId}/archive`, "POST", dean.token);
    const afterArchive = await a("/custom-activities/entries", "POST", facY.token, { formId, title: `P90 Late visit ${stamp}`, date: DAY, values: {} });
    assert(archive.status === 200 && afterArchive.status === 409, "An archived form takes no new entries", [archive.status, afterArchive.status]);
    const delPublished = await a(`/custom-activities/forms/${formId}`, "DELETE", dean.token);
    assert(delPublished.status === 409, "A form that was published cannot be deleted", delPublished.status);
    const xForms = await a("/custom-activities/forms", "GET", facX.token);
    assert((xForms.data?.data ?? []).some((f: any) => f._id === formId), "Faculty still see an archived form they have entries in", xForms.data?.data?.length);

    // ------------------------------------------------------------------
    console.log("\n--- 8. Isolation and audit ---");
    const principalB = await tokenIn(B, { email: "principal@college.edu" }).catch(() => null);
    if (principalB) {
      const fromB = await call(`/custom-activities/forms/${formId}`, "GET", { token: principalB.token, tenant: "testb" });
      assert(fromB.status === 404 || fromB.status === 403, "Another institution cannot see the form", fromB.status);
      const crossToken = await call(`/custom-activities/forms/${formId}`, "GET", { token: principalB.token });
      assert(crossToken.status === 401 || crossToken.status === 403 || crossToken.status === 404, "Another institution's sign-in does not open this institution's forms", crossToken.status);
    }
    const audit = await inA(() => AuditLog.find({ action: { $in: ["ACTIVITY_FORM_CREATED", "ACTIVITY_FORM_PUBLISHED", "ACTIVITY_FORM_UPDATED", "ACTIVITY_ENTRY_SUBMITTED", "ACTIVITY_ENTRY_REVIEWED"] }, resourceId: { $in: [formId, entryId] } }).lean());
    const actions = new Set(audit.map((x: any) => x.action));
    assert(["ACTIVITY_FORM_CREATED", "ACTIVITY_FORM_PUBLISHED", "ACTIVITY_FORM_UPDATED", "ACTIVITY_ENTRY_SUBMITTED", "ACTIVITY_ENTRY_REVIEWED"].every((x) => actions.has(x)), "Designing, publishing, changing, submitting and reviewing are all audited", [...actions]);
  } finally {
    if (settingsBefore) await a("/admin/settings", "PUT", admin.token, settingsBefore).catch(() => undefined);
    await inA(async () => {
      const docs = await DocumentRecord.find({ ownerId: { $in: created.users } }).lean();
      for (const d of docs) if (d.storagePath) fs.rmSync(d.storagePath, { force: true });
      await DocumentRecord.deleteMany({ ownerId: { $in: created.users } });
      await ActivityEntry.deleteMany({ facultyId: { $in: created.faculty } });
      await ActivityForm.deleteMany({ name: { $regex: stamp } });
      await SavedReport.deleteMany({ name: { $regex: stamp } });
      await RolePermissionPolicy.deleteMany({});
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
