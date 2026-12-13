// PHASE 82 — FOUNDATIONS (requirements addendum, phase 1)
// Delegated verification, reporting periods, faculty categories and programme affiliations,
// the minimal student master (with Excel import) and the partner institution master.
import './dev-seed/requireDevEnvironment.js';
import mongoose, { Types } from 'mongoose';
import path from 'path';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { Program } from '../models/Program.js';
import { Publication } from '../models/Publication.js';
import { Project } from '../models/Project.js';
import { ApprovalHistory } from '../models/ApprovalHistory.js';
import { Delegation } from '../models/Delegation.js';
import { ReportingPeriod } from '../models/ReportingPeriod.js';
import { Student } from '../models/Student.js';
import { PartnerInstitution } from '../models/PartnerInstitution.js';
import { runInTenant, type TenantContext } from '../tenancy/context.js';
import { tenantDbName } from '../tenancy/dbNames.js';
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
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
    failed++;
  }
}

const A: TenantContext = { code: 'testa', dbName: tenantDbName('testa'), institutionId: '' };
const B: TenantContext = { code: 'testb', dbName: tenantDbName('testb'), institutionId: '' };
const inA = <R>(fn: () => Promise<R>) => runInTenant(A, fn);
const inB = <R>(fn: () => Promise<R>) => runInTenant(B, fn);

async function call(tenant: string, p: string, method = 'GET', token?: string, body?: unknown) {
  const isForm = body instanceof FormData;
  const res = await fetch(`${ROOT}/t/${tenant}${p}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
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
const a = (p: string, method = 'GET', token?: string, body?: unknown) => call('testa', p, method, token, body);

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}

const days = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000);

async function xlsx(rows: Array<Record<string, string>>): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Students');
  ws.addRow(['Register Number *', 'Name *', 'Programme Code *', 'Batch *', 'Section', 'Email', 'Status']);
  for (const r of rows) ws.addRow([r.reg, r.name, r.program, r.batch, r.section ?? '', r.email ?? '', r.status ?? '']);
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

async function run() {
  console.log('================================================================');
  console.log('  PHASE 82 — FOUNDATIONS: DELEGATION, PERIODS, AFFILIATIONS, STUDENTS, PARTNERS');
  console.log('================================================================');
  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[], pubs: [] as Types.ObjectId[], programs: [] as Types.ObjectId[], projects: [] as Types.ObjectId[] };

  // ---- Fixtures in institution A ----
  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: 'CSE' }).lean();
    const ece = await Department.findOne({ code: 'ECE' }).lean();
    if (!cse || !ece) throw new Error('Seed departments CSE/ECE missing');
    const facUser = await User.findOne({ email: 'faculty.cse@college.edu' }).lean();
    const facProfile = await Faculty.findOne({ userId: facUser!._id }).lean();
    const pw = await hashPassword(`P82#Pw${stamp}!`);
    const delegate = await User.create({ employeeId: `P82D${stamp}`, name: 'P82 Delegate', email: `p82.delegate.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: cse._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
    const eceFacUser = await User.create({ employeeId: `P82E${stamp}`, name: 'P82 ECE Faculty', email: `p82.ece.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: ece._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
    created.users.push(delegate._id, eceFacUser._id);
    const delegateProfile = await Faculty.create({ userId: delegate._id, departmentId: cse._id, employeeId: delegate.employeeId, name: delegate.name, designation: 'Assistant Professor' } as any);
    const eceProfile = await Faculty.create({ userId: eceFacUser._id, departmentId: ece._id, employeeId: eceFacUser.employeeId, name: eceFacUser.name, designation: 'Assistant Professor' } as any);
    created.faculty.push(delegateProfile._id, eceProfile._id);

    const pub = (facultyId: Types.ObjectId, userId: Types.ObjectId, deptId: Types.ObjectId, title: string) =>
      Publication.create({ facultyId, userId, departmentId: deptId, title, journalOrConference: 'P82 Journal', publicationDate: new Date(), academicYear: '2026-2027', verificationStatus: 'SUBMITTED', submittedAt: new Date() } as any);
    const cseByOther = await pub(facProfile!._id as Types.ObjectId, facUser!._id as Types.ObjectId, cse._id as Types.ObjectId, `P82 CSE paper ${stamp}`);
    const cseByDelegate = await pub(delegateProfile._id, delegate._id, cse._id as Types.ObjectId, `P82 own paper ${stamp}`);
    const eceByOther = await pub(eceProfile._id, eceFacUser._id, ece._id as Types.ObjectId, `P82 ECE paper ${stamp}`);
    created.pubs.push(cseByOther._id, cseByDelegate._id, eceByOther._id);
    const project = await Project.create({ facultyId: facProfile!._id, userId: facUser!._id, departmentId: cse._id, title: `P82 project ${stamp}`, piName: 'P82', fundingAgency: 'DST', requestedAmount: 1000, sanctionedAmount: 0, receivedAmount: 0, academicYear: '2026-2027', verificationStatus: 'SUBMITTED' } as any);
    created.projects.push(project._id);

    const progCse = await Program.create({ name: 'P82 B.E. CSE', code: `P82CSE${stamp}`, departmentId: cse._id, departmentCode: 'CSE', degreeLevel: 'UG', durationYears: 4, totalSemesters: 8 });
    const progEce = await Program.create({ name: 'P82 B.E. ECE', code: `P82ECE${stamp}`, departmentId: ece._id, departmentCode: 'ECE', degreeLevel: 'UG', durationYears: 4, totalSemesters: 8 });
    created.programs.push(progCse._id, progEce._id);
    return { cse, ece, facUser: facUser!, facProfile: facProfile!, delegate, eceProfile, cseByOther, cseByDelegate, eceByOther, project, progCse, progEce };
  });

  const admin = await tokenIn(A, { email: 'admin@college.edu' });
  const principal = await tokenIn(A, { email: 'principal@college.edu' });
  const dean = await tokenIn(A, { email: 'dean.acad@college.edu' });
  const hod = await tokenIn(A, { email: 'hod.cse@college.edu' });
  const fac = await tokenIn(A, { email: 'faculty.cse@college.edu' });
  const del = await tokenIn(A, { _id: fx.delegate._id });
  const cseId = String(fx.cse._id);
  const eceId = String(fx.ece._id);
  const periodIds: string[] = [];
  const studentRegs: string[] = [];
  const partnerIds: string[] = [];

  try {
    // ================================================================
    console.log('\n--- Delegated verification ---');
    const grantBody = { delegateUserId: String(fx.delegate._id), departmentIds: [cseId], recordTypes: ['PUBLICATION'], endsAt: days(30), reason: 'HOD on conference leave' };
    const byFac = await a('/delegations', 'POST', fac.token, grantBody);
    assert(byFac.status === 403, 'A faculty member cannot delegate verification', byFac.status);
    const otherDept = await a('/delegations', 'POST', hod.token, { ...grantBody, departmentIds: [eceId] });
    assert(otherDept.status === 403, 'An HOD cannot delegate for another department', otherDept.status);
    const toSelf = await a('/delegations', 'POST', hod.token, { ...grantBody, delegateUserId: String(hod.user._id) });
    assert(toSelf.status === 400, 'Nobody can delegate to themselves', toSelf.status);
    const toAdmin = await a('/delegations', 'POST', hod.token, { ...grantBody, delegateUserId: String(admin.user._id) });
    assert(toAdmin.status === 400, 'Delegation goes only to faculty members', toAdmin.status);
    const tooLong = await a('/delegations', 'POST', hod.token, { ...grantBody, endsAt: days(400) });
    assert(tooLong.status === 400, 'A delegation longer than the policy allows is refused', tooLong.status);
    const noReason = await a('/delegations', 'POST', hod.token, { ...grantBody, reason: '' });
    assert(noReason.status === 400 || noReason.status === 422, 'A reason is required', noReason.status);

    const cands = await a('/delegations/candidates', 'GET', hod.token);
    const candDepts = (cands.data?.data ?? []).map((u: any) => String(u.departmentId?._id ?? u.departmentId));
    assert(cands.status === 200 && candDepts.length > 0 && candDepts.every((d: string) => d === cseId), 'An HOD sees only faculty of their own department as candidates', candDepts);

    const granted = await a('/delegations', 'POST', hod.token, grantBody);
    assert(granted.status === 201 && granted.data?.data?.status === 'ACTIVE', 'The HOD delegates publication verification for their department', granted.data);
    const delegationId = granted.data?.data?._id;

    const mine = await a('/delegations/mine', 'GET', del.token);
    assert(
      mine.status === 200 && mine.data.data.departments.some((d: any) => d._id === cseId) && mine.data.data.recordTypes.join() === 'PUBLICATION',
      'The delegate sees the department and record types delegated to them',
      mine.data?.data
    );

    const queue = await a('/approvals?status=PENDING&limit=100', 'GET', del.token);
    const qRecords = queue.data?.data?.items ?? [];
    assert(queue.status === 200, 'The delegate can open the approval queue', queue.status);
    assert(Array.isArray(qRecords) && qRecords.length > 0 && qRecords.every((r: any) => r.recordType === 'PUBLICATION'), 'The queue lists only the delegated record type', qRecords.map((r: any) => r.recordType));
    const qEce = await a(`/approvals?departmentId=${eceId}`, 'GET', del.token);
    assert(qEce.status === 403, 'The delegate cannot open another department’s queue', qEce.status);
    const detEce = await a(`/approvals/PUBLICATION/${fx.eceByOther._id}`, 'GET', del.token);
    assert(detEce.status === 403, 'The delegate cannot read a record from another department', detEce.status);
    const projAct = await a(`/approvals/PROJECT/${fx.project._id}/approve`, 'POST', del.token, { comments: 'ok' });
    assert(projAct.status === 403, 'The delegate cannot verify a record type that was not delegated', projAct.status);
    const leaveAct = await a(`/approvals/LEAVE/${fx.project._id}/approve`, 'POST', del.token, {});
    assert(leaveAct.status === 403, 'Leave, attendance and appraisals can never be delegated', leaveAct.status);
    const own = await a(`/approvals/PUBLICATION/${fx.cseByDelegate._id}/approve`, 'POST', del.token, { comments: 'mine' });
    assert(own.status === 403, 'The delegate cannot verify their own record', own.status);

    const ok = await a(`/approvals/PUBLICATION/${fx.cseByOther._id}/approve`, 'POST', del.token, { comments: 'Checked the DOI and indexing proof' });
    assert(ok.status === 200, 'The delegate verifies a colleague’s publication', ok.data);
    const hist = await inA(() => ApprovalHistory.findOne({ recordId: fx.cseByOther._id }).sort({ createdAt: -1 }).lean());
    assert(!!hist && (hist.metadata as any)?.delegationId === delegationId && (hist.metadata as any)?.delegatedByRole === 'HOD', 'The approval history records the delegation it was made under', hist?.metadata);
    const pubAfter = await inA(() => Publication.findById(fx.cseByOther._id).lean());
    assert(pubAfter?.verificationStatus === 'VERIFIED', 'The publication is verified', pubAfter?.verificationStatus);

    const plain = await a('/approvals', 'GET', fac.token);
    assert(plain.status === 403, 'A faculty member without a delegation cannot open the approval queue', plain.status);

    const list = await a('/delegations?status=ACTIVE', 'GET', hod.token);
    assert(list.status === 200 && list.data.data.some((d: any) => d._id === delegationId && d.state === 'ACTIVE'), 'The HOD sees the delegation in force', list.status);
    const revokeFac = await a(`/delegations/${delegationId}/revoke`, 'POST', fac.token, { reason: 'not mine to revoke' });
    assert(revokeFac.status === 403, 'A faculty member cannot revoke a delegation', revokeFac.status);
    const revoked = await a(`/delegations/${delegationId}/revoke`, 'POST', hod.token, { reason: 'Back from conference' });
    assert(revoked.status === 200 && revoked.data?.data?.status === 'REVOKED', 'The HOD revokes the delegation', revoked.status);
    const afterRevoke = await a('/approvals', 'GET', del.token);
    assert(afterRevoke.status === 403, 'After revoking, the delegate can no longer open the queue', afterRevoke.status);

    await inA(() =>
      Delegation.create({ delegateUserId: fx.delegate._id, delegateName: 'P82 Delegate', capability: 'VERIFY_RECORDS', departmentIds: [fx.cse._id], recordTypes: [], startsAt: days(-10), endsAt: days(-1), reason: 'expired test', grantedBy: hod.user._id, grantedByName: 'HOD', grantedByRole: 'HOD' } as any)
    );
    const expired = await a('/approvals', 'GET', del.token);
    assert(expired.status === 403, 'An expired delegation gives no access', expired.status);

    const polBefore = await a('/delegations/policy', 'GET', admin.token);
    const polOff = await a('/delegations/policy', 'PUT', admin.token, { allowHodDelegation: false, maxDays: 90 });
    assert(polOff.status === 200 && polOff.data?.data?.allowHodDelegation === false, 'The Administrator can stop HODs delegating', polOff.data);
    const hodBlocked = await a('/delegations', 'POST', hod.token, grantBody);
    assert(hodBlocked.status === 403, 'With the policy off, an HOD cannot delegate', hodBlocked.status);
    const deanGrant = await a('/delegations', 'POST', dean.token, { ...grantBody, departmentIds: [cseId, eceId], recordTypes: [] });
    assert(deanGrant.status === 201, 'The Dean can still delegate across departments', deanGrant.status);
    const polHod = await a('/delegations/policy', 'PUT', hod.token, { allowHodDelegation: true, maxDays: 180 });
    assert(polHod.status === 403, 'An HOD cannot change the delegation policy', polHod.status);
    await a('/delegations/policy', 'PUT', admin.token, { allowHodDelegation: polBefore.data?.data?.allowHodDelegation ?? true, maxDays: polBefore.data?.data?.maxDays ?? 180 });
    if (deanGrant.data?.data?._id) await a(`/delegations/${deanGrant.data.data._id}/revoke`, 'POST', dean.token, { reason: 'test finished' });

    // ================================================================
    console.log('\n--- Reporting periods ---');
    const genFac = await a('/reporting-periods/generate', 'POST', fac.token, { scheme: 'ACADEMIC', academicYear: '2031-2032', types: ['QUARTER'] });
    assert(genFac.status === 403, 'Only the Administrator configures reporting periods', genFac.status);
    const gen = await a('/reporting-periods/generate', 'POST', admin.token, { scheme: 'ACADEMIC', academicYear: '2031-2032', types: ['QUARTER', 'HALF_YEAR', 'ACADEMIC_YEAR'], reportDueDays: 15 });
    assert(gen.status === 201 && gen.data?.data?.created === 7, 'Generating an academic year creates 4 quarters, 2 half-years and the year', gen.data?.data);
    const ay = await a('/reporting-periods?academicYear=2031-2032', 'GET', fac.token);
    const quarters = (ay.data?.data ?? []).filter((p: any) => p.type === 'QUARTER');
    periodIds.push(...(ay.data?.data ?? []).map((p: any) => p._id));
    assert(
      quarters.length === 4 && quarters[0].startDate === '2031-06-01' && quarters[0].endDate === '2031-08-31' && quarters[3].endDate === '2032-05-31',
      'Academic quarters run June–August … March–May (faculty can read them)',
      quarters.map((q: any) => `${q.name} ${q.startDate}..${q.endDate}`)
    );
    assert(quarters[0].reportDueDate === '2031-09-15', 'Each period gets its report due date', quarters[0].reportDueDate);
    const again = await a('/reporting-periods/generate', 'POST', admin.token, { scheme: 'ACADEMIC', academicYear: '2031-2032', types: ['QUARTER', 'HALF_YEAR', 'ACADEMIC_YEAR'] });
    assert(again.data?.data?.created === 0 && again.data?.data?.skipped === 7, 'Generating again changes nothing', again.data?.data);
    const cal = await a('/reporting-periods/generate', 'POST', admin.token, { scheme: 'CALENDAR', year: 2031, types: ['QUARTER', 'CALENDAR_YEAR'] });
    assert(cal.data?.data?.created === 5, 'Calendar quarters can exist alongside academic quarters', cal.data?.data);
    const calList = await a('/reporting-periods?year=2031&type=QUARTER', 'GET', admin.token);
    periodIds.push(...(calList.data?.data ?? []).map((p: any) => p._id));
    const cy = await a('/reporting-periods?year=2031&type=CALENDAR_YEAR', 'GET', admin.token);
    periodIds.push(...(cy.data?.data ?? []).map((p: any) => p._id));
    const overlap = await a('/reporting-periods', 'POST', admin.token, { name: 'Overlap', type: 'QUARTER', scheme: 'ACADEMIC', startDate: '2031-07-01', endDate: '2031-09-30' });
    assert(overlap.status === 409, 'A quarter that overlaps another academic quarter is refused', overlap.status);
    const backwards = await a('/reporting-periods', 'POST', admin.token, { name: 'Backwards', type: 'CUSTOM', startDate: '2031-07-10', endDate: '2031-07-01' });
    assert(backwards.status === 400, 'A period that ends before it starts is refused', backwards.status);
    const custom = await a('/reporting-periods', 'POST', admin.token, { name: 'NBA visit window', type: 'CUSTOM', startDate: '2031-07-01', endDate: '2031-09-30' });
    assert(custom.status === 201, 'A custom period may overlap others', custom.status);
    if (custom.data?.data?._id) periodIds.push(custom.data.data._id);
    const q1 = quarters[0]._id;
    const close = await a(`/reporting-periods/${q1}/status`, 'PATCH', admin.token, { status: 'CLOSED' });
    assert(close.status === 200 && close.data?.data?.status === 'CLOSED', 'A period can be closed', close.status);
    const editClosed = await a(`/reporting-periods/${q1}`, 'PUT', admin.token, { name: 'Renamed' });
    assert(editClosed.status === 400, 'A closed period cannot be changed', editClosed.status);
    await a(`/reporting-periods/${q1}/status`, 'PATCH', admin.token, { status: 'OPEN' });
    const current = await a('/reporting-periods/current', 'GET', fac.token);
    assert(current.status === 200 && Array.isArray(current.data?.data), 'Anyone can ask which periods are in progress today', current.status);

    // ================================================================
    console.log('\n--- Faculty categories and programme affiliations ---');
    const defs = await a('/faculty-affiliations/categories/defaults', 'POST', admin.token);
    assert(defs.status === 200, 'The Administrator can load the standard faculty categories', defs.status);
    const defsHod = await a('/faculty-affiliations/categories/defaults', 'POST', hod.token);
    assert(defsHod.status === 403, 'An HOD cannot load categories', defsHod.status);
    const cats = await a('/faculty-affiliations/categories', 'GET', fac.token);
    assert(cats.status === 200 && cats.data.data.some((c: any) => c.code === 'REGULAR'), 'Faculty categories can be read by everyone', cats.data?.data?.length);
    const setAff = await a(`/faculty-affiliations/${fx.facProfile._id}`, 'PUT', hod.token, { facultyCategory: 'regular', programmeAffiliations: [{ programId: String(fx.progCse._id) }, { programId: String(fx.progEce._id) }] });
    assert(
      setAff.status === 200 && setAff.data?.data?.facultyCategory === 'REGULAR' && setAff.data.data.programmeAffiliations[0].isPrimary === true && setAff.data.data.programmeAffiliations[1].isPrimary === false,
      'The HOD sets a category and programmes; the first is primary when none is marked',
      setAff.data
    );
    const twoPrimary = await a(`/faculty-affiliations/${fx.facProfile._id}`, 'PUT', admin.token, { programmeAffiliations: [{ programId: String(fx.progCse._id), isPrimary: true }, { programId: String(fx.progEce._id), isPrimary: true }] });
    assert(twoPrimary.status === 400, 'Only one programme can be primary', twoPrimary.status);
    const badCat = await a(`/faculty-affiliations/${fx.facProfile._id}`, 'PUT', admin.token, { facultyCategory: 'ASTRONAUT' });
    assert(badCat.status === 400, 'An unknown category is refused', badCat.status);
    const hodOther = await a(`/faculty-affiliations/${fx.eceProfile._id}`, 'PUT', hod.token, { facultyCategory: 'VISITING' });
    assert(hodOther.status === 403, 'An HOD cannot change faculty of another department', hodOther.status);
    const facSet = await a(`/faculty-affiliations/${fx.facProfile._id}`, 'PUT', fac.token, { facultyCategory: 'VISITING' });
    assert(facSet.status === 403, 'Faculty cannot change their own category', facSet.status);
    const ownView = await a(`/faculty-affiliations/${fx.facProfile._id}`, 'GET', fac.token);
    assert(ownView.status === 200 && ownView.data.data.programmeAffiliations.length === 2, 'Faculty can see their own affiliations', ownView.status);
    const otherView = await a(`/faculty-affiliations/${fx.eceProfile._id}`, 'GET', fac.token);
    assert(otherView.status === 403, 'Faculty cannot see a colleague’s affiliations', otherView.status);

    // ================================================================
    console.log('\n--- Student master ---');
    const reg1 = `P82S${stamp}A`;
    studentRegs.push(reg1);
    const s1 = await a('/students', 'POST', hod.token, { registerNumber: reg1.toLowerCase(), name: 'P82 Student One', programId: String(fx.progCse._id), batch: '2023-2027', section: 'a', email: 'one@student.example' });
    assert(s1.status === 201 && s1.data?.data?.registerNumber === reg1 && s1.data.data.departmentId === cseId && s1.data.data.admissionYear === 2023, 'The HOD adds a student to their department’s programme', s1.data);
    const s1dup = await a('/students', 'POST', admin.token, { registerNumber: reg1, name: 'Dup', programId: String(fx.progCse._id), batch: '2023-2027' });
    assert(s1dup.status === 409, 'Register numbers are unique', s1dup.status);
    const sEce = await a('/students', 'POST', hod.token, { registerNumber: `P82S${stamp}X`, name: 'Other dept', programId: String(fx.progEce._id), batch: '2023-2027' });
    assert(sEce.status === 403, 'An HOD cannot add students to another department', sEce.status);
    const badBatch = await a('/students', 'POST', admin.token, { registerNumber: `P82S${stamp}Y`, name: 'Bad batch', programId: String(fx.progCse._id), batch: '2027-2023' });
    assert(badBatch.status === 400, 'A batch that ends before it starts is refused', badBatch.status);
    const facList = await a('/students', 'GET', fac.token);
    assert(facList.status === 403, 'Faculty cannot list student records', facList.status);
    const look = await a(`/students/lookup?q=${reg1}`, 'GET', fac.token);
    const hit = look.data?.data?.[0];
    assert(look.status === 200 && hit?.registerNumber === reg1 && hit.email === undefined && hit.departmentCode === 'CSE', 'Faculty can look a student up, without contact details', hit);
    const hodList = await a('/students?limit=200', 'GET', hod.token);
    assert(hodList.status === 200 && hodList.data.data.data.every((s: any) => String(s.departmentId?._id ?? s.departmentId) === cseId), 'An HOD lists only their own department’s students', hodList.status);
    const hodListEce = await a(`/students?departmentId=${eceId}`, 'GET', hod.token);
    assert(hodListEce.status === 403, 'An HOD cannot list another department’s students', hodListEce.status);
    const deanList = await a(`/students?search=${reg1}`, 'GET', dean.token);
    assert(deanList.status === 200 && deanList.data.data.pagination.total === 1, 'The Dean can list students across departments', deanList.data?.data?.pagination);

    const reg2 = `P82S${stamp}B`;
    const reg3 = `P82S${stamp}C`;
    studentRegs.push(reg2, reg3);
    const file = await xlsx([
      { reg: reg2, name: 'Imported Two', program: String(fx.progCse.code), batch: '2024-2028' },
      { reg: reg2, name: 'Twice', program: String(fx.progCse.code), batch: '2024-2028' },
      { reg: reg3, name: 'Bad batch', program: String(fx.progCse.code), batch: '2024' },
      { reg: `P82S${stamp}D`, name: 'Wrong dept', program: String(fx.progEce.code), batch: '2024-2028' },
      { reg: reg1, name: 'P82 Student One Renamed', program: String(fx.progCse.code), batch: '2023-2027' },
    ]);
    const form = () => {
      const f = new FormData();
      f.append('file', file, 'students.xlsx');
      f.append('mode', 'UPSERT');
      return f;
    };
    const preview = await a('/students/import/preview', 'POST', hod.token, form());
    const sum = preview.data?.data?.summary;
    assert(preview.status === 200 && sum?.create === 1 && sum?.update === 1 && sum?.error === 3, 'The import preview checks every row (1 new, 1 update, 3 errors)', sum ?? preview.data);
    const notSaved = await inA(() => Student.exists({ registerNumber: reg2 }));
    assert(!notSaved, 'The preview saves nothing');
    const commit = await a('/students/import/commit', 'POST', hod.token, form());
    assert(commit.status === 200 && commit.data?.data?.summary?.create === 1, 'Committing the import saves the valid rows', commit.data?.data?.summary);
    const renamed = await inA(() => Student.findOne({ registerNumber: reg1 }).lean());
    assert(renamed?.name === 'P82 Student One Renamed', 'An update row changes the existing student', renamed?.name);
    const facImport = await a('/students/import/preview', 'POST', fac.token, form());
    assert(facImport.status === 403, 'Faculty cannot import students', facImport.status);
    const tpl = await fetch(`${ROOT}/t/testa/students/import/template`, { headers: { Authorization: `Bearer ${admin.token}` } });
    assert(tpl.status === 200 && (tpl.headers.get('content-type') ?? '').includes('spreadsheetml'), 'The import template downloads as Excel', tpl.status);

    const adminB = await tokenIn(B, { email: 'admin@college.edu' });
    const lookB = await call('testb', `/students/lookup?q=${reg1}`, 'GET', adminB.token);
    assert(lookB.status === 200 && (lookB.data?.data ?? []).length === 0, 'Another institution cannot see these students', lookB.data);
    const crossToken = await call('testb', `/students/lookup?q=${reg1}`, 'GET', admin.token);
    assert(crossToken.status === 401 || crossToken.status === 403, 'A session from institution A is refused at institution B', crossToken.status);

    // ================================================================
    console.log('\n--- Partner institution master ---');
    const iitm = { name: `Indian Institute of Technology Madras ${stamp}`, aliases: [`IIT Madras ${stamp}`, `IITM ${stamp}`], type: 'IIT', country: 'in', city: 'Chennai', qsRankings: [{ edition: 2025, rank: 227 }, { edition: 2026, rank: 180 }] };
    const pFac = await a('/partner-institutions', 'POST', fac.token, iitm);
    assert(pFac.status === 403, 'Faculty cannot add partner institutions', pFac.status);
    const p1 = await a('/partner-institutions', 'POST', dean.token, iitm);
    assert(p1.status === 201 && p1.data?.data?.country === 'IN' && p1.data.data.qsTier === 'TOP_200' && p1.data.data.latestQs?.edition === 2026, 'The Dean adds a partner; the latest QS edition sets its tier', p1.data?.data);
    if (p1.data?.data?._id) partnerIds.push(p1.data.data._id);
    const dupAlias = await a('/partner-institutions', 'POST', principal.token, { name: `IIT-Madras ${stamp}`, type: 'IIT', country: 'IN' });
    assert(dupAlias.status === 409 && dupAlias.data?.code === 'DUPLICATE_PARTNER', 'A partner that matches an alias is recognised as a duplicate', dupAlias.data);
    const foreign = await a('/partner-institutions', 'POST', admin.token, { name: `Universität Beispiel ${stamp}`, type: 'FOREIGN_UNIVERSITY', country: 'DE', rorId: 'https://ror.org/03yrm5c26', qsRankings: [{ edition: 2026, band: '51-100' }] });
    assert(foreign.status === 201 && foreign.data?.data?.qsTier === 'TOP_100' && foreign.data.data.rorId === '03yrm5c26', 'A band within 100 counts as Top 100; the ROR link is reduced to its ID', foreign.data?.data);
    if (foreign.data?.data?._id) partnerIds.push(foreign.data.data._id);
    const rorDup = await a('/partner-institutions', 'POST', admin.token, { name: `Another name ${stamp}`, type: 'FOREIGN_UNIVERSITY', country: 'DE', rorId: '03yrm5c26' });
    assert(rorDup.status === 409, 'The same ROR ID cannot be added twice', rorDup.status);
    const straddle = await a('/partner-institutions', 'POST', admin.token, { name: `Band Straddle University ${stamp}`, type: 'FOREIGN_UNIVERSITY', country: 'GB', qsRankings: [{ edition: 2026, band: '81-120' }] });
    assert(straddle.status === 201 && straddle.data?.data?.qsTier === 'TOP_200', 'A band that crosses 100 is not counted as Top 100', straddle.data?.data?.qsTier);
    if (straddle.data?.data?._id) partnerIds.push(straddle.data.data._id);
    const twice = await a('/partner-institutions', 'POST', admin.token, { name: `Twice Edition ${stamp}`, type: 'OTHER', country: 'US', qsRankings: [{ edition: 2026, rank: 5 }, { edition: 2026, rank: 6 }] });
    assert(twice.status === 400, 'The same QS edition cannot be listed twice', twice.status);
    const top100 = await a(`/partner-institutions?tier=TOP_100&search=${stamp}`, 'GET', fac.token);
    assert(top100.status === 200 && top100.data.data.data.length === 1 && top100.data.data.data[0]._id === foreign.data?.data?._id, 'Faculty can filter partners by QS tier', top100.data?.data?.data?.map((p: any) => p.name));
    const matches = await a(`/partner-institutions/matches?name=${encodeURIComponent(`iit madras ${stamp}`)}`, 'GET', fac.token);
    assert(matches.status === 200 && matches.data.data.length === 1, 'Possible duplicates are found while typing a name', matches.data?.data);
    const upd = await a(`/partner-institutions/${p1.data?.data?._id}`, 'PUT', dean.token, { aliases: [`IIT Madras ${stamp}`, `IIT Madras ${stamp}`, `IITM ${stamp}`, `Indian Institute of Technology, Madras ${stamp}`] });
    assert(upd.status === 200 && upd.data?.data?.aliases?.length === 2, 'Repeated aliases (and aliases equal to the name) are dropped', upd.data?.data?.aliases);
    const delDean = await a(`/partner-institutions/${p1.data?.data?._id}`, 'DELETE', dean.token);
    assert(delDean.status === 403, 'Only the Administrator deletes partners', delDean.status);
  } finally {
    await inA(async () => {
      await Delegation.deleteMany({ delegateUserId: fx.delegate._id });
      await ApprovalHistory.deleteMany({ recordId: { $in: created.pubs } });
      await Publication.deleteMany({ _id: { $in: created.pubs } });
      await Project.deleteMany({ _id: { $in: created.projects } });
      await Faculty.updateOne({ _id: fx.facProfile._id }, { $unset: { facultyCategory: 1 }, $set: { programmeAffiliations: [] } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
      await Student.deleteMany({ registerNumber: { $in: studentRegs } });
      await Program.deleteMany({ _id: { $in: created.programs } });
      await ReportingPeriod.deleteMany({ _id: { $in: periodIds.filter(Boolean).map((id) => new Types.ObjectId(id)) } });
      await PartnerInstitution.deleteMany({ _id: { $in: partnerIds.map((id) => new Types.ObjectId(id)) } });
    });
    await mongoose.disconnect();
  }

  console.log('\n================================================================');
  console.log(`  PHASE 82 RESULT: ${passed} passed, ${failed} failed`);
  console.log('================================================================');
  if (failed > 0) process.exit(1);
}

run().catch(async (err) => {
  console.error('Phase 82 execution failed:', err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
