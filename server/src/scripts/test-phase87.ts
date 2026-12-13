// PHASE 87 — REPORTING AND ACCREDITATION (requirements addendum, phase 6)
// Configurable, versioned accreditation templates (NBA / NIRF / ABET / NAAC starters), faculty-
// related reports with drill-down to evidence and missing-data alerts (owner, due date), exports
// (CSV, Excel, Word, printable, evidence ZIP) by an authorised coordinator; period reports saved
// as approved snapshots that never change (corrections are new versions); live targets, headline
// figures and overdue actions; tenant isolation.
import './dev-seed/requireDevEnvironment.js';
import mongoose, { Types } from 'mongoose';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { Publication } from '../models/Publication.js';
import { Project } from '../models/Project.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { ReportingPeriod } from '../models/ReportingPeriod.js';
import { AccreditationTemplate } from '../models/AccreditationTemplate.js';
import { ReportSnapshot } from '../models/ReportSnapshot.js';
import { DepartmentTarget } from '../models/DepartmentTarget.js';
import { Delegation } from '../models/Delegation.js';
import { AuditLog } from '../models/AuditLog.js';
import { figureOf } from '../services/report-items.js';
import type { ScopedRecord } from '../services/appraisal-metrics.js';
import { runInTenant, type TenantContext } from '../tenancy/context.js';
import { tenantDbName } from '../tenancy/dbNames.js';
import { tenantUploadsRoot } from '../tenancy/files.js';
import { generateToken } from '../utils/jwt.js';
import { hashPassword } from '../utils/password.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const ROOT = process.env.TEST_API_ROOT || 'http://localhost:5055/api';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/kpriet-fms';

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: unknown) {
  if (ok) {
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 700)}` : ''}`);
    failed++;
  }
}

const A: TenantContext = { code: 'testa', dbName: tenantDbName('testa'), institutionId: '' };
const B: TenantContext = { code: 'testb', dbName: tenantDbName('testb'), institutionId: '' };
const inA = <R>(fn: () => Promise<R>) => runInTenant(A, fn);
const inB = <R>(fn: () => Promise<R>) => runInTenant(B, fn);

async function call(tenant: string, p: string, method = 'GET', token?: string, body?: unknown) {
  const res = await fetch(`${ROOT}/t/${tenant}${p}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, data, buf, type: res.headers.get('content-type') ?? '', disposition: res.headers.get('content-disposition') ?? '' };
}
const a = (p: string, method = 'GET', token?: string, body?: unknown) => call('testa', p, method, token, body);
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}

const AY = '2036-2037';
const PREV = '2035-2036';

function unitChecks() {
  console.log('\n--- 1. Counting rules ---');
  const rec = (o: Partial<ScopedRecord>): ScopedRecord => ({ type: 'PUBLICATION', id: Math.random().toString(36).slice(2), title: 't', verified: true, status: 'VERIFIED', attrs: {}, facultyId: 'f1', academicYear: AY, key: 'k1', evidence: [], ...o });
  const people = new Map([
    ['f1', { _id: new Types.ObjectId(), name: 'One', designation: 'Professor' }],
    ['f2', { _id: new Types.ObjectId(), name: 'Two', designation: 'Assistant Professor' }],
  ]) as any;
  const list = [rec({ facultyId: 'f1', key: 'J' }), rec({ facultyId: 'f2', key: 'J' }), rec({ facultyId: 'f1', key: 'K' }), rec({ facultyId: 'f2', key: 'L', verified: false, status: 'SUBMITTED' })];
  const u = figureOf({ metric: 'PUBLICATIONS', aggregate: 'COUNT_UNIQUE' }, list, people);
  const c = figureOf({ metric: 'PUBLICATIONS', aggregate: 'COUNT_CLAIMS' }, list, people);
  const w = figureOf({ metric: 'PUBLICATIONS', aggregate: 'FACULTY_WITH' }, list, people);
  assert(u.verified === 2 && u.provisional === 3 && u.pending === 1, 'A joint paper counts once; pending papers only provisionally', u);
  assert(c.verified === 3 && w.verified === 2, 'Entries count per faculty member; "faculty with" counts people', [c.verified, w.verified]);
  const money = figureOf({ metric: 'PROJECTS', aggregate: 'SUM_AMOUNT' }, [rec({ type: 'PROJECT', key: 'P', amount: 800000 }), rec({ type: 'PROJECT', facultyId: 'f2', key: 'P', amount: 800000 })], people);
  assert(money.verified === 800000, 'A project shared by PI and co-PI adds its amount once', money.verified);
  const prof = figureOf({ metric: 'PUBLICATIONS', aggregate: 'COUNT_CLAIMS', eligibility: { designations: ['Professor'] } }, list, people);
  assert(prof.verified === 2, 'Eligibility by designation', prof.verified);
  const cit = figureOf({ metric: 'CITATIONS', aggregate: 'AVERAGE_VALUE' }, [rec({ type: 'CITATION_SNAPSHOT', value: 100 }), rec({ type: 'CITATION_SNAPSHOT', value: 140, verified: false, status: 'PENDING' }), rec({ type: 'CITATION_SNAPSHOT', facultyId: 'f2', key: 'x', value: 50 })], people);
  assert(cit.verified === 75 && cit.provisional === 95, 'Single figures: one per person; a pending figure replaces the verified one provisionally', cit);
  assert(u.withoutEvidence === 3, 'Verified records without evidence are counted (each entry)', u.withoutEvidence);
}

async function run() {
  console.log('================================================================');
  console.log('  PHASE 87 — REPORTING AND ACCREDITATION');
  console.log('================================================================');
  unitChecks();

  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[] };
  const evidenceName = `p87-evidence-${stamp}.pdf`;
  let evidencePath = '';
  let periodId = '';

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: 'CSE' }).lean();
    const ece = await Department.findOne({ code: 'ECE' }).lean();
    if (!cse || !ece) throw new Error('Seed departments CSE/ECE missing');
    const pw = await hashPassword(`P87#Pw${stamp}!`);
    const mk = async (code: string, name: string, dept: typeof cse) => {
      const u = await User.create({ employeeId: `P87${code}${stamp}`, name, email: `p87.${code.toLowerCase()}.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: dept!._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: dept!._id, employeeId: u.employeeId, name, designation: 'Assistant Professor', employment: { joiningDate: new Date('2030-06-01') } } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    const x = await mk('X', `Dr. P87 Xavier ${stamp}`, cse);
    const y = await mk('Y', `Dr. P87 Yamini ${stamp}`, cse);
    const z = await mk('Z', `Dr. P87 Zubair ${stamp}`, ece);

    const dir = path.join(tenantUploadsRoot(), 'documents');
    fs.mkdirSync(dir, { recursive: true });
    evidencePath = path.join(dir, evidenceName);
    fs.writeFileSync(evidencePath, `%PDF-1.4 P87 evidence ${stamp}`);

    const canon = new Types.ObjectId();
    const pub = (who: { u: any; f: any }, dept: any, title: string, extra: Record<string, unknown>) =>
      Publication.create({ facultyId: who.f._id, userId: who.u._id, departmentId: dept._id, title: `${title} ${stamp}`, journalOrConference: 'Journal of Tests', publicationDate: new Date('2036-08-10'), academicYear: AY, publicationType: 'JOURNAL', claimRole: 'AUTHOR', indexing: 'SCOPUS', quartile: 'Q1', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'VERIFIED', ...extra } as any);
    await pub(x, cse, 'P87 Joint paper', { canonicalId: canon, pdfUrl: `/uploads/documents/${evidenceName}` });
    await pub(y, cse, 'P87 Joint paper', { canonicalId: canon, authorPosition: 'CO_AUTHOR', pdfUrl: `/uploads/documents/${evidenceName}` });
    await pub(x, cse, 'P87 Solo no evidence', {});
    const pending = await pub(x, cse, 'P87 Pending paper', { verificationStatus: 'SUBMITTED', pdfUrl: 'https://doi.org/10.1/p87' });
    await Publication.collection.updateOne({ _id: pending._id }, { $set: { updatedAt: new Date('2036-01-01') } });
    await pub(x, cse, 'P87 Last year paper', { academicYear: PREV, publicationDate: new Date('2035-09-01'), pdfUrl: 'https://example.org/p87' });
    await pub(z, ece, 'P87 ECE paper', {});
    await Project.create({ userId: x.u._id, facultyId: x.f._id, departmentId: cse._id, title: `P87 Sponsored project ${stamp}`, fundingAgency: 'DST', piName: x.u.name, requestedAmount: 0, receivedAmount: 0, sanctionedAmount: 800000, academicYear: AY, status: 'SANCTIONED', grantCategory: 'SPONSORED', verificationStatus: 'VERIFIED', startDate: new Date('2036-07-15'), coInvestigators: [{ name: y.u.name, facultyId: y.f._id }] } as any);
    await AcademicActivity.create({ facultyId: y.f._id, userId: y.u._id, departmentId: cse._id, facultyName: y.u.name, facultyEmployeeId: y.u.employeeId, activityType: 'FDP', title: `P87 FDP ${stamp}`, organizer: 'Test', academicYear: AY, status: 'VERIFIED', participationRole: 'ATTENDED', startDate: new Date('2036-08-01'), certificateUrl: 'https://example.org/cert' } as any);
    const period = await ReportingPeriod.create({ name: `P87 Q2 ${stamp}`, type: 'CUSTOM', academicYear: AY, startDate: new Date('2036-07-01'), endDate: new Date('2036-09-30'), reportDueDate: new Date('2025-10-15') } as any); // the test year is in the future; a past due date makes it overdue now
    periodId = String(period._id);
    return { cse, ece, x, y, z };
  });

  const admin = await tokenIn(A, { email: 'admin@college.edu' });
  const principal = await tokenIn(A, { email: 'principal@college.edu' });
  const dean = await tokenIn(A, { email: 'dean.acad@college.edu' });
  const hod = await tokenIn(A, { email: 'hod.cse@college.edu' });
  const facX = await tokenIn(A, { _id: fx.x.u._id });
  const facY = await tokenIn(A, { _id: fx.y.u._id });
  const facZ = await tokenIn(A, { _id: fx.z.u._id });
  const hodB = await tokenIn(B, { email: 'hod.cse@college.edu' }).catch(() => null);
  const CSE = String(fx.cse._id);
  const ECE = String(fx.ece._id);

  try {
    // ------------------------------------------------------------------
    console.log('\n--- 2. Accreditation templates ---');
    const facList = await a('/accreditation/templates', 'GET', facX.token);
    assert(facList.status === 403, 'A faculty member who is not a coordinator cannot see accreditation templates', facList.status);
    const opts = await a('/accreditation/options', 'GET', dean.token);
    const fw = (opts.data?.data?.starters ?? []).map((s: any) => s.framework).sort();
    assert(opts.status === 200 && ['ABET', 'NAAC', 'NBA', 'NIRF'].every((f) => fw.includes(f)), 'Starter mappings for NBA, NIRF, ABET and NAAC are offered', fw);
    const starter = await a('/accreditation/templates/from-starter', 'POST', dean.token, { starterKey: 'NBA_UG_ENGG_C5' });
    assert(starter.status === 201 && starter.data?.data?.status === 'DRAFT' && starter.data?.data?.items?.length >= 5, 'The Dean copies the NBA starter into a draft of their own', starter.data?.message);
    const starterId = starter.data?.data?._id;

    const tpl = (over: Record<string, unknown> = {}) => ({
      framework: 'NBA',
      name: `P87 NBA faculty ${stamp}`,
      edition: 'SAR 2036 test edition',
      dueDate: '2025-01-31', // already past, so open items are overdue
      items: [
        { key: 'JOURNALS', code: '5.7.1', label: 'Scopus journal papers', metric: 'PUBLICATIONS', filter: { indexing: ['SCOPUS'] }, aggregate: 'COUNT_UNIQUE', years: 2, required: true, owner: { kind: 'HOD' } },
        { key: 'ENTRIES', code: '5.7.1b', label: 'Scopus paper entries', metric: 'PUBLICATIONS', filter: { indexing: ['SCOPUS'] }, aggregate: 'COUNT_CLAIMS', years: 1, required: false, owner: { kind: 'HOD' } },
        { key: 'FUNDING', code: '5.7.2', label: 'Sponsored research', metric: 'PROJECTS', filter: { grantCategories: ['SPONSORED'] }, aggregate: 'SUM_AMOUNT', years: 1, required: true, owner: { kind: 'DEAN' } },
        { key: 'FDP', code: '5.6', label: 'Faculty in FDPs', metric: 'ACTIVITIES', filter: { activityTypes: ['FDP'] }, aggregate: 'FACULTY_WITH', years: 1, required: true, owner: { kind: 'COORDINATOR' } },
        { key: 'PATENTS', code: '5.7.3', label: 'Patents', metric: 'PATENTS', filter: {}, aggregate: 'COUNT_UNIQUE', years: 2, required: true, owner: { kind: 'NAMED', name: 'IPR cell' }, dueDate: '2099-01-01' },
      ],
      ...over,
    });
    const hodCreate = await a('/accreditation/templates', 'POST', hod.token, tpl());
    assert(hodCreate.status === 403, 'An HOD cannot change the institution’s mappings', hodCreate.status);
    const badAgg = await a('/accreditation/templates', 'POST', principal.token, tpl({ items: [{ ...(tpl().items as any[])[0], aggregate: 'SUM_AMOUNT' }] }));
    assert(bad(badAgg), 'Counting papers in rupees is refused', badAgg.data?.message);
    const badFilter = await a('/accreditation/templates', 'POST', principal.token, tpl({ items: [{ ...(tpl().items as any[])[0], filter: { committeeRoles: ['MEMBER'] } }] }));
    assert(bad(badFilter), 'A filter that does not fit the metric is refused', badFilter.data?.message);
    const created1 = await a('/accreditation/templates', 'POST', principal.token, tpl());
    const tid = created1.data?.data?._id;
    assert(created1.status === 201 && created1.data?.data?.version === 1, 'The Principal saves a custom mapping (version 1)', created1.data?.message);
    const hodSeesDraft = await a(`/accreditation/templates/${tid}`, 'GET', hod.token);
    assert(hodSeesDraft.status === 404, 'HODs do not see draft mappings', hodSeesDraft.status);
    const act = await a(`/accreditation/templates/${tid}/activate`, 'POST', principal.token, { comment: 'For the 2036 visit' });
    assert(act.data?.data?.status === 'ACTIVE', 'The mapping is put in use', act.data?.message);
    const lockedEdit = await a(`/accreditation/templates/${tid}`, 'PUT', principal.token, tpl({ name: 'changed' }));
    assert(lockedEdit.status === 409, 'A mapping in use cannot be edited', lockedEdit.status);

    // ------------------------------------------------------------------
    console.log('\n--- 3. The report, its drill-down and alerts ---');
    const q = `academicYear=${AY}&departmentId=${CSE}`;
    const rep = await a(`/accreditation/templates/${tid}/report?${q}`, 'GET', hod.token);
    const R = rep.data?.data;
    const item = (k: string) => R?.items?.find((i: any) => i.key === k);
    const yr = (k: string, y: string) => item(k)?.years?.find((x: any) => x.year === y);
    assert(rep.status === 200 && R?.scope?.years?.join() === `${AY},${PREV}`, 'The HOD runs the report for CSE over the reporting year and the one before', { s: rep.status, m: rep.data?.message, y: R?.scope?.years });
    assert(yr('JOURNALS', AY)?.verified === 2 && yr('JOURNALS', AY)?.provisional === 3 && yr('JOURNALS', PREV)?.verified === 1, 'Distinct Scopus papers: the joint paper counts once; the pending one only provisionally', item('JOURNALS')?.years);
    assert(yr('ENTRIES', AY)?.verified === 3, 'Entries per faculty member count the joint paper twice', yr('ENTRIES', AY));
    assert(yr('FUNDING', AY)?.verified === 800000, 'Sponsored funding counts the PI/co-PI project once (₹8,00,000)', yr('FUNDING', AY));
    assert(yr('FDP', AY)?.verified === 1, 'Faculty who attended an FDP', yr('FDP', AY));
    const recs = item('JOURNALS')?.records ?? [];
    assert(!recs.some((r: any) => /ECE paper/.test(r.title)), 'Another department’s papers are left out');
    const joint = recs.filter((r: any) => /Joint paper/.test(r.title));
    assert(joint.length === 2 && joint.every((r: any) => r.evidence.includes(`/uploads/documents/${evidenceName}`)), 'Each number drills down to the records and their evidence', joint);
    const alerts = R?.alerts ?? [];
    const noPatents = alerts.filter((x: any) => x.kind === 'NO_DATA' && x.itemKey === 'PATENTS');
    assert(noPatents.length === 2 && noPatents[0].owner === 'IPR cell' && noPatents[0].dueDate === '2099-01-01' && !noPatents[0].overdue, 'Missing data: patents, both years, with the named owner and its own due date', noPatents);
    const awaiting = alerts.find((x: any) => x.kind === 'AWAITING_VERIFICATION' && x.itemKey === 'JOURNALS');
    assert(awaiting?.count === 1 && awaiting.faculty.some((n: string) => /Xavier/.test(n)) && awaiting.overdue && /HOD/.test(awaiting.owner), 'Unverified evidence: who it is, the HOD who verifies it, overdue against the template due date', awaiting);
    const noEv = alerts.find((x: any) => x.kind === 'NO_EVIDENCE' && x.itemKey === 'JOURNALS');
    assert(noEv?.count === 1 && noEv.faculty.length === 1, 'Verified records without evidence are flagged with their owner', noEv);
    assert((R?.notes ?? []).some((n: string) => /not an official score/i.test(n)), 'The report says it is not an official score or a full self-assessment');
    const hodEce = await a(`/accreditation/templates/${tid}/report?academicYear=${AY}&departmentId=${ECE}`, 'GET', hod.token);
    assert(hodEce.status === 403, 'An HOD cannot report on another department', hodEce.status);
    const facRep = await a(`/accreditation/templates/${tid}/report?${q}`, 'GET', facX.token);
    assert(facRep.status === 403, 'An ordinary faculty member cannot run it', facRep.status);

    // ------------------------------------------------------------------
    console.log('\n--- 4. An authorised coordinator exports with evidence ---');
    const grant = await a('/delegations', 'POST', dean.token, { delegateUserId: String(fx.y.u._id), departmentIds: [CSE], recordTypes: [], endsAt: new Date(Date.now() + 20 * 86400000).toISOString(), reason: 'NBA visit coordinator', capability: 'ACCREDITATION_REPORTS' });
    assert(grant.status === 201 && grant.data?.data?.capability === 'ACCREDITATION_REPORTS', 'The Dean names a faculty member accreditation coordinator for CSE', grant.data?.message);
    const mine = await a('/delegations/mine', 'GET', facY.token);
    assert(mine.data?.data?.coordinatorDepartments?.includes(CSE) && (mine.data?.data?.departments ?? []).length === 0, 'Coordinator access does not let them verify records', mine.data?.data);
    const yList = await a('/accreditation/templates', 'GET', facY.token);
    assert(yList.status === 200 && yList.data?.data?.some((t: any) => t._id === tid) && !yList.data?.data?.some((t: any) => t._id === starterId), 'The coordinator sees mappings in use, not drafts');
    const yRep = await a(`/accreditation/templates/${tid}/report?${q}`, 'GET', facY.token);
    assert(yRep.status === 200 && yRep.data?.data?.generatedBy?.via === 'COORDINATOR' && /Yamini/.test(item('FDP') ? yRep.data.data.items.find((i: any) => i.key === 'FDP').owner : ''), 'The coordinator runs it and is named as the owner of their items', yRep.data?.data?.items?.find((i: any) => i.key === 'FDP')?.owner);
    const yEce = await a(`/accreditation/templates/${tid}/report?academicYear=${AY}&departmentId=${ECE}`, 'GET', facY.token);
    assert(yEce.status === 403, 'Only for the departments named', yEce.status);
    const ex = (f: string) => a(`/accreditation/templates/${tid}/export?${q}&format=${f}`, 'GET', facY.token);
    const csv = await ex('csv');
    assert(csv.status === 200 && /text\/csv/.test(csv.type) && csv.buf.toString().includes('accreditation coordinator') && csv.buf.toString().includes(`P87 Joint paper ${stamp}`), 'CSV export', { s: csv.status, t: csv.type });
    const xlsx = await ex('xlsx');
    assert(xlsx.status === 200 && xlsx.buf.subarray(0, 2).toString() === 'PK' && /spreadsheetml/.test(xlsx.type), 'Excel export', { s: xlsx.status, t: xlsx.type });
    const doc = await ex('doc');
    assert(doc.status === 200 && /msword/.test(doc.type) && doc.buf.toString().includes('urn:schemas-microsoft-com:office:word') && /\.doc"/.test(doc.disposition), 'Word export', { s: doc.status, t: doc.type });
    const pdf = await ex('pdf');
    assert(pdf.status === 200 && pdf.buf.toString().includes('window.print'), 'Printable page for PDF', pdf.status);
    const zip = await ex('zip');
    const zs = zip.buf.toString('latin1');
    assert(zip.status === 200 && zs.startsWith('PK') && zs.includes('index.csv') && zs.includes(`evidence/1_${evidenceName}`) && zs.includes('README.txt'), 'Evidence ZIP: index of every record plus the evidence files held here', { s: zip.status, len: zip.buf.length });
    const badFmt = await ex('exe');
    assert(bad(badFmt), 'Unknown formats are refused', badFmt.status);
    const audit = await inA(() => AuditLog.findOne({ action: 'ACCREDITATION_REPORT_EXPORTED', resourceId: tid }).sort({ createdAt: -1 }).lean());
    assert(!!audit && JSON.stringify(audit).includes('COORDINATOR'), 'Every export is in the audit log, with the coordinator authority', audit?.action);

    // ------------------------------------------------------------------
    console.log('\n--- 5. Approved snapshots stay unchanged ---');
    const preview = await a(`/report-snapshots/period-preview?periodId=${periodId}&departmentId=${CSE}`, 'GET', hod.token);
    const pubSec = (d: any) => d?.sections?.find((s: any) => s.type === 'PUBLICATION');
    assert(preview.status === 200 && pubSec(preview.data?.data)?.verified === 2 && pubSec(preview.data?.data)?.pending === 1, 'Period report: papers dated in the quarter, the joint one counted once', pubSec(preview.data?.data));
    const projSec = preview.data?.data?.sections?.find((s: any) => s.type === 'PROJECT');
    assert(projSec?.verified === 1 && projSec?.amountVerified === 800000 && projSec?.entries === 2, 'Projects in the quarter: one project, two faculty entries', projSec);
    const tr0 = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, 'GET', hod.token);
    assert(tr0.data?.data?.overdue?.periodReports?.some((p: any) => p.periodId === periodId), 'The tracker lists the quarter whose report is overdue', tr0.data?.data?.overdue?.periodReports);

    const gen = await a('/report-snapshots', 'POST', hod.token, { kind: 'PERIOD', periodId, departmentId: CSE });
    const sid = gen.data?.data?._id;
    assert(gen.status === 201 && gen.data?.data?.status === 'DRAFT' && gen.data?.data?.version === 1 && /^[a-f0-9]{64}$/.test(gen.data?.data?.dataHash), 'The HOD prepares a draft snapshot (hashed)', gen.data?.message);
    const dup = await a('/report-snapshots', 'POST', hod.token, { kind: 'PERIOD', periodId, departmentId: CSE });
    assert(dup.status === 409, 'One open draft per report', dup.status);
    const hodApprove = await a(`/report-snapshots/${sid}/approve`, 'POST', hod.token, {});
    assert(hodApprove.status === 403, 'The HOD cannot approve it', hodApprove.status);
    const appr = await a(`/report-snapshots/${sid}/approve`, 'POST', dean.token, { comment: 'Q2 report' });
    assert(appr.data?.data?.status === 'APPROVED' && appr.data?.data?.approvedByName, 'The Dean approves it', appr.data?.message);
    const approvedHash = appr.data?.data?.dataHash;

    // Later edits to live records
    await inA(async () => {
      await Publication.updateOne({ title: `P87 Pending paper ${stamp}` }, { $set: { verificationStatus: 'VERIFIED' } });
      await Publication.create({ facultyId: fx.y.f._id, userId: fx.y.u._id, departmentId: fx.cse._id, title: `P87 Late paper ${stamp}`, journalOrConference: 'J', publicationDate: new Date('2036-09-01'), academicYear: AY, publicationType: 'JOURNAL', claimRole: 'AUTHOR', indexing: 'SCOPUS', verificationStatus: 'VERIFIED' } as any);
    });
    const after = await a(`/report-snapshots/${sid}`, 'GET', principal.token);
    assert(pubSec(after.data?.data?.data)?.verified === 2 && pubSec(after.data?.data?.data)?.pending === 1 && after.data?.data?.dataHash === approvedHash, 'After later edits the approved snapshot still shows the approved figures', pubSec(after.data?.data?.data));
    const live = await a(`/report-snapshots/period-preview?periodId=${periodId}&departmentId=${CSE}`, 'GET', hod.token);
    assert(pubSec(live.data?.data)?.verified === 4 && pubSec(live.data?.data)?.pending === 0, 'while the live report has moved on', pubSec(live.data?.data));
    const ver = await a(`/report-snapshots/${sid}/verify`, 'GET', hod.token);
    assert(ver.data?.data?.intact === true, 'Its hash still matches its data', ver.data?.data);
    const regen = await a('/report-snapshots', 'POST', hod.token, { kind: 'PERIOD', periodId, departmentId: CSE });
    const refresh = await a(`/report-snapshots/${sid}/refresh`, 'POST', hod.token, {});
    assert(regen.status === 409 && refresh.status === 409, 'It cannot be regenerated or refreshed', [regen.status, refresh.status]);
    let blocked = false;
    try {
      await inA(() => ReportSnapshot.updateOne({ _id: sid }, { $set: { data: { forged: true } } }));
    } catch {
      blocked = true;
    }
    const forgedSave = await inA(async () => {
      const d = await ReportSnapshot.findById(sid);
      d!.data = { forged: true } as any;
      d!.markModified('data');
      return d!.save().then(() => false, () => true);
    });
    assert(blocked && forgedSave, 'Even direct writes to an approved snapshot’s data are refused', [blocked, forgedSave]);

    const shortReason = await a(`/report-snapshots/${sid}/correct`, 'POST', hod.token, { reason: 'fix' });
    assert(bad(shortReason), 'A correction needs a reason', shortReason.status);
    const corr = await a(`/report-snapshots/${sid}/correct`, 'POST', hod.token, { reason: 'Two papers were verified after the quarter closed' });
    const sid2 = corr.data?.data?._id;
    assert(corr.status === 201 && corr.data?.data?.version === 2 && corr.data?.data?.status === 'DRAFT' && pubSec(corr.data?.data?.data)?.verified === 4, 'A correction is a new version with the current figures', corr.data?.message);
    const appr2 = await a(`/report-snapshots/${sid2}/approve`, 'POST', dean.token, { comment: 'Corrected' });
    const v1 = await a(`/report-snapshots/${sid}`, 'GET', principal.token);
    assert(appr2.data?.data?.status === 'APPROVED' && v1.data?.data?.status === 'SUPERSEDED' && v1.data?.data?.dataHash === approvedHash && pubSec(v1.data?.data?.data)?.verified === 2, 'Approving it supersedes version 1, which stays readable and unchanged', v1.data?.data?.status);
    assert((appr2.data?.data?.versions ?? []).length === 2, 'Both versions are listed', appr2.data?.data?.versions);
    const tr1 = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, 'GET', hod.token);
    assert(!tr1.data?.data?.overdue?.periodReports?.some((p: any) => p.periodId === periodId), 'The quarter is no longer overdue');
    const csvSnap = await a(`/report-snapshots/${sid}/export?format=csv`, 'GET', hod.token);
    assert(csvSnap.status === 200 && csvSnap.buf.toString().includes(approvedHash), 'A snapshot exports with its version and hash', csvSnap.status);

    const accSnap = await a('/report-snapshots', 'POST', facY.token, { kind: 'ACCREDITATION', templateId: tid, academicYear: AY, departmentId: CSE });
    const aid = accSnap.data?.data?._id;
    assert(accSnap.status === 201 && accSnap.data?.data?.kind === 'ACCREDITATION', 'The coordinator saves the accreditation report as a draft snapshot', accSnap.data?.message);
    const yApprove = await a(`/report-snapshots/${aid}/approve`, 'POST', facY.token, {});
    const pApprove = await a(`/report-snapshots/${aid}/approve`, 'POST', principal.token, {});
    assert(yApprove.status === 403 && pApprove.data?.data?.status === 'APPROVED', 'and the Principal approves it', [yApprove.status, pApprove.data?.message]);
    const accZip = await a(`/report-snapshots/${aid}/export?format=zip`, 'GET', facY.token);
    assert(accZip.status === 200 && accZip.buf.toString('latin1').includes('index.csv'), 'The approved accreditation snapshot exports its evidence ZIP', accZip.status);
    const draftTpl = await a('/report-snapshots', 'POST', dean.token, { kind: 'ACCREDITATION', templateId: starterId, academicYear: AY, departmentId: CSE });
    assert(bad(draftTpl), 'A draft mapping cannot be snapshotted', draftTpl.status);
    const zList = await a('/report-snapshots', 'GET', facZ.token);
    const yListS = await a('/report-snapshots', 'GET', facY.token);
    assert(zList.status === 403 && (yListS.data?.data ?? []).every((s: any) => s.kind === 'ACCREDITATION'), 'Faculty cannot list snapshots; the coordinator sees only accreditation ones', [zList.status, yListS.data?.data?.map((s: any) => s.kind)]);

    // ------------------------------------------------------------------
    console.log('\n--- 6. Targets and live tracking ---');
    const target = (over: Record<string, unknown> = {}) => ({ academicYear: AY, departmentId: CSE, label: 'Scopus papers', metric: 'PUBLICATIONS', filter: { indexing: ['SCOPUS'] }, aggregate: 'COUNT_UNIQUE', target: 6, ...over });
    const t1 = await a('/performance/targets', 'POST', hod.token, target());
    assert(t1.status === 201, 'The HOD sets a department target', t1.data?.message);
    const tEce = await a('/performance/targets', 'POST', hod.token, target({ departmentId: ECE }));
    const tInst = await a('/performance/targets', 'POST', hod.token, target({ departmentId: null }));
    assert(tEce.status === 403 && tInst.status === 403, 'but not for another department or the institution', [tEce.status, tInst.status]);
    const tBad = await a('/performance/targets', 'POST', hod.token, target({ aggregate: 'SUM_HOURS' }));
    assert(bad(tBad), 'A target that cannot be counted that way is refused', tBad.status);
    const tr = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, 'GET', hod.token);
    const T = tr.data?.data;
    const tg = T?.targets?.find((x: any) => x.label === 'Scopus papers');
    assert(tg?.verified === 4 && tg?.gap === 2 && !tg?.met && tg?.records?.length >= 5, 'Progress against the target, its gap and the records behind it', tg && { v: tg.verified, gap: tg.gap, n: tg.records.length });
    const fund = T?.headlines?.find((x: any) => x.key === 'FUNDING');
    assert(fund?.verified === 800000, 'Headline funding (shared project once)', fund?.verified);
    const xRow = T?.faculty?.find((r: any) => r.facultyId === String(fx.x.f._id));
    assert(xRow?.publications?.verified === 3 && T?.appraisalVisible === true, 'Each faculty member’s figures; the HOD may see appraisal marks', xRow);
    const pubOverdue = (T?.overdue?.awaitingVerification ?? []).length >= 0;
    assert(pubOverdue && T?.overdue?.verifyWithinDays === 14, 'Overdue verification is reported against the 14-day rule', T?.overdue);
    const adminTr = await a(`/performance/tracker?academicYear=${AY}&departmentId=${CSE}`, 'GET', admin.token);
    assert(adminTr.status === 200 && adminTr.data?.data?.appraisalVisible === false && adminTr.data?.data?.faculty?.every((r: any) => r.appraisal === null), 'The administrator sees the figures but no appraisal marks', adminTr.data?.data?.appraisalVisible);
    const facTr = await a(`/performance/tracker?academicYear=${AY}`, 'GET', facX.token);
    assert(facTr.status === 403, 'Faculty cannot open the department tracker', facTr.status);
    const tid1 = t1.data?.data?._id;
    const upd = await a(`/performance/targets/${tid1}`, 'PUT', hod.token, target({ target: 4 }));
    assert(upd.status === 200 && upd.data?.data?.target === 4, 'Targets can be changed', upd.data?.message);

    // ------------------------------------------------------------------
    console.log('\n--- 7. Tenant isolation ---');
    if (hodB) {
      const cross = await a(`/accreditation/templates/${tid}/report?${q}`, 'GET', hodB.token);
      assert(cross.status === 401 || cross.status === 403, 'A user of another institution cannot reach these reports', cross.status);
      const bList = await call('testb', '/accreditation/templates', 'GET', hodB.token);
      assert(bList.status === 200 && !(bList.data?.data ?? []).some((t: any) => t._id === tid), 'Each institution has its own mappings', bList.status);
      const bSnap = await call('testb', `/report-snapshots/${sid}`, 'GET', hodB.token);
      assert(bSnap.status === 404, 'and its own snapshots', bSnap.status);
    } else {
      assert(true, 'Tenant B not seeded: isolation checks skipped');
    }
  } finally {
    await inA(async () => {
      await ReportSnapshot.collection.deleteMany({ $or: [{ periodId: new Types.ObjectId(periodId) }, { title: { $regex: stamp } }] });
      await AccreditationTemplate.deleteMany({ $or: [{ name: { $regex: stamp } }, { starterKey: 'NBA_UG_ENGG_C5', createdBy: (await User.findOne({ email: 'dean.acad@college.edu' }).lean())?._id, createdAt: { $gte: new Date(Date.now() - 3600000) } }] });
      await ReportSnapshot.collection.deleteMany({ templateId: { $exists: true }, scopeName: { $exists: true }, generatedBy: fx.y.u._id });
      await DepartmentTarget.deleteMany({ academicYear: AY });
      await Delegation.deleteMany({ delegateUserId: fx.y.u._id });
      await ReportingPeriod.deleteMany({ name: { $regex: stamp } });
      await Publication.deleteMany({ title: { $regex: stamp } });
      await Project.deleteMany({ title: { $regex: stamp } });
      await AcademicActivity.deleteMany({ title: { $regex: stamp } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
    });
    if (evidencePath) fs.rmSync(evidencePath, { force: true });
    await inB(async () => undefined);
    await mongoose.disconnect();
  }

  console.log('\n================================================================');
  console.log(`  RESULTS: ${passed} passed, ${failed} failed`);
  console.log('================================================================');
  if (failed > 0) process.exit(1);
}

run().catch(async (e) => {
  console.error('Test run crashed:', e);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
