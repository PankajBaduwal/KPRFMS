// PHASE 86 — CONFIGURABLE APPRAISAL ENGINE (requirements addendum, phase 5)
// Institution-defined policies (categories, rules, fixed / proportional / incremental / slab
// scoring, caps, role credit, exclusive bonuses, deductions, eligibility, targets, rounding),
// drafted and recommended by HODs / Deans and approved by the Principal, never by the person who
// recommended it; approved versions locked and superseded by new versions with their own
// effective dates. Live self-evaluation from linked records (verified vs provisional, item-wise
// formula and sources, remaining targets), submission, review, reasoned adjustments, sign-off
// frozen against later edits, appeals, confidentiality, and two institutions with different rules.
import './dev-seed/requireDevEnvironment.js';
import mongoose, { Types } from 'mongoose';
import path from 'path';
import dotenv from 'dotenv';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { Publication } from '../models/Publication.js';
import { CitationProfile } from '../models/CitationProfile.js';
import { Project } from '../models/Project.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { FacultyCommittee } from '../models/FacultyCommittee.js';
import { StudentFeedback, FeedbackScale } from '../models/StudentFeedback.js';
import { AppraisalPolicy } from '../models/AppraisalPolicy.js';
import { AppraisalScorecard } from '../models/AppraisalScorecard.js';
import { AuditLog } from '../models/AuditLog.js';
import { evaluate, scoreValue, roundTo, describeRule, type SourceRecord } from '../services/appraisal-engine.js';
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
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 600)}` : ''}`);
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
const b = (p: string, method = 'GET', token?: string, body?: unknown) => call('testb', p, method, token, body);
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}

// Records live in an academic year nothing else uses, so totals are exact
const AY = '2034-2035';
const src = (o: Partial<SourceRecord>): SourceRecord => ({ type: 'X', id: Math.random().toString(36).slice(2), title: 't', verified: true, status: 'VERIFIED', attrs: {}, ...o });

function engineChecks() {
  console.log('\n--- 1. Scoring arithmetic ---');
  const inc = { mode: 'INCREMENTAL' as const, threshold: 50, baseMarks: 3, perUnit: 0.1 };
  assert(roundTo(scoreValue(inc, 256)) === 23.6, '50 citations = 3 marks, each further citation 0.1: 256 citations give 23.6', scoreValue(inc, 256));
  assert(scoreValue(inc, 49) === 0, 'Below the threshold gives nothing by default');
  assert(roundTo(scoreValue({ ...inc, belowThreshold: 'PROPORTIONAL' }, 25)) === 1.5, 'Or a proportional share of the base marks, if the institution says so');
  assert(scoreValue({ mode: 'FIXED', baseMarks: 4, threshold: 2 }, 1) === 0 && scoreValue({ mode: 'FIXED', baseMarks: 4, threshold: 2 }, 3) === 4, 'Fixed marks once the threshold is reached');
  assert(scoreValue({ mode: 'PROPORTIONAL', perUnit: 1, unitSize: 100000 }, 250000) === 2.5 && scoreValue({ mode: 'PROPORTIONAL', perUnit: 1, unitSize: 100000, wholeUnits: true }, 250000) === 2, 'Proportional per unit, optionally whole units only');
  const slabs = { mode: 'SLAB' as const, slabs: [{ from: 0, to: 499999, marks: 2 }, { from: 500000, to: 999999, marks: 5 }, { from: 1000000, marks: 8 }] };
  assert(scoreValue(slabs, 499999) === 2 && scoreValue(slabs, 500000) === 5 && scoreValue(slabs, 2500000) === 8, 'Funding slabs: the slab the amount falls in');
  assert(roundTo(2.675, 2) === 2.68 && roundTo(2.679, 2, 'FLOOR') === 2.67 && roundTo(2.671, 1, 'CEIL') === 2.7, 'Rounding to the institution’s decimals and mode');
  assert(/3 marks at 50 points, then 0.1 for each further point/.test(describeRule({ measure: 'VALUE', scoring: inc, sign: 'ADD', cap: 25 } as any)) && /at most 25/.test(describeRule({ measure: 'VALUE', scoring: inc, sign: 'ADD', cap: 25 } as any)), 'Each rule is described in words next to its marks', describeRule({ measure: 'VALUE', scoring: inc, sign: 'ADD', cap: 25 } as any));

  const policy = {
    rounding: { decimals: 2, mode: 'ROUND' as const },
    totalCap: 20,
    categories: [{ key: 'R', label: 'Research', cap: 12, order: 1 }, { key: 'T', label: 'Teaching', order: 2 }],
    targets: [{ key: 'MIN', label: 'At least 15', minMarks: 15, scope: {} }, { key: 'SENIOR', label: 'Senior', minMarks: 50, scope: { minExperienceYears: 15 } }] as any,
    rules: [
      { key: 'PAPERS', label: 'Papers', categoryKey: 'R', metric: 'PUBLICATIONS', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 4 }, roleCredit: { CO_AUTHOR: 0.5 }, sign: 'ADD' },
      { key: 'BONUS_A', label: 'Bonus A', categoryKey: 'R', metric: 'PUBLICATIONS', measure: 'COUNT', filter: { quartiles: ['Q1'] }, scoring: { mode: 'FIXED', baseMarks: 3 }, sign: 'ADD', bonusGroup: 'B', bonusMode: 'EXCLUSIVE' },
      { key: 'BONUS_B', label: 'Bonus B', categoryKey: 'R', metric: 'PUBLICATIONS', measure: 'COUNT', filter: {}, scoring: { mode: 'FIXED', baseMarks: 2 }, sign: 'ADD', bonusGroup: 'B', bonusMode: 'EXCLUSIVE' },
      { key: 'LOW_FB', label: 'Low feedback', categoryKey: 'T', metric: 'STUDENT_FEEDBACK', measure: 'VALUE', filter: {}, scoring: { mode: 'SLAB', slabs: [{ from: 0, to: 59.99, marks: 5 }] }, sign: 'DEDUCT' },
      { key: 'FB', label: 'Feedback', categoryKey: 'T', metric: 'STUDENT_FEEDBACK', measure: 'VALUE', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 0.1 }, sign: 'ADD' },
      { key: 'PROF', label: 'Professors only', categoryKey: 'T', metric: 'PUBLICATIONS', measure: 'COUNT', filter: {}, scoring: { mode: 'FIXED', baseMarks: 9 }, sign: 'ADD', eligibility: { designations: ['Professor'] } },
    ] as any,
  };
  const papers = [src({ role: 'FIRST_AUTHOR', attrs: { quartile: 'Q1' } }), src({ role: 'CO_AUTHOR', attrs: { quartile: 'Q3' } }), src({ role: 'FIRST_AUTHOR', verified: false, status: 'SUBMITTED', attrs: { quartile: 'Q2' } })];
  const fb = [src({ value: 55 })];
  const res = evaluate(policy, (r) => (r.metric === 'PUBLICATIONS' ? papers : fb), { designation: 'Assistant Professor', experienceYears: 6 }, [{ categoryKey: 'T', delta: 1.5 }]);
  const item = (k: string) => res.items.find((i) => i.ruleKey === k)!;
  assert(item('PAPERS').verified.value === 1.5 && item('PAPERS').verified.marks === 6 && item('PAPERS').provisional.marks === 10, 'Role credit: a co-authored paper counts half; pending papers count only provisionally', item('PAPERS'));
  assert(item('BONUS_A').verified.counted && !item('BONUS_B').verified.counted, 'Mutually exclusive bonuses: only the best counts', [item('BONUS_A').verified, item('BONUS_B').verified]);
  assert(res.categories[0].verified === 9 && res.categories[0].provisional === 12, 'Category cap (12) holds the provisional research total', res.categories[0]);
  assert(item('LOW_FB').verified.marks === -5 && item('FB').verified.marks === 5.5, 'A deduction is subtracted', [item('LOW_FB').verified, item('FB').verified]);
  assert(!item('PROF').eligible && item('PROF').verified.marks === 0, 'A rule for professors does not apply to an assistant professor');
  assert(res.categories[1].final === 2 && res.totals.final === 11, 'Adjustments add to the category; total = 9 + 0.5 + 1.5', [res.categories[1], res.totals]);
  assert(res.targets.length === 1 && res.targets[0].remaining === 4 && !res.targets[0].met, 'Targets apply by experience; the remaining marks are shown', res.targets);
  assert(res.pendingRecords === 1, 'Records awaiting approval are counted', res.pendingRecords);
}

async function run() {
  console.log('================================================================');
  console.log('  PHASE 86 — CONFIGURABLE APPRAISAL ENGINE');
  console.log('================================================================');
  engineChecks();

  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[], usersB: [] as Types.ObjectId[], facultyB: [] as Types.ObjectId[] };

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: 'CSE' }).lean();
    const ece = await Department.findOne({ code: 'ECE' }).lean();
    if (!cse || !ece) throw new Error('Seed departments CSE/ECE missing');
    const hodUser = await User.findOne({ email: 'hod.cse@college.edu' }).lean();
    const hodFac = await Faculty.findOne({ userId: hodUser!._id }).lean();
    const pw = await hashPassword(`P86#Pw${stamp}!`);
    const mk = async (code: string, name: string, dept: typeof cse) => {
      const u = await User.create({ employeeId: `P86${code}${stamp}`, name, email: `p86.${code.toLowerCase()}.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: dept!._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: dept!._id, employeeId: u.employeeId, name, designation: 'Assistant Professor', employment: { joiningDate: new Date('2031-06-01') } } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    const one = await mk('A', `Dr. P86 Appraisee ${stamp}`, cse);
    const two = await mk('B', `Dr. P86 Other ${stamp}`, ece);
    const base = { facultyId: one.f._id, userId: one.u._id, departmentId: cse._id };
    const pub = (title: string, extra: Record<string, unknown>) =>
      Publication.create({ ...base, title: `${title} ${stamp}`, journalOrConference: 'Journal of Tests', publicationDate: new Date('2034-09-01'), academicYear: AY, publicationType: 'JOURNAL', claimRole: 'AUTHOR', ...extra } as any);
    await pub('P86 Q1 first', { indexing: 'SCOPUS', quartile: 'Q1', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'VERIFIED' });
    await pub('P86 Q2 co', { indexing: 'SCOPUS', quartile: 'Q2', authorPosition: 'CO_AUTHOR', verificationStatus: 'VERIFIED' });
    await pub('P86 UGC first', { indexing: 'UGC_CARE', quartile: 'NA', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'VERIFIED' });
    await pub('P86 pending', { indexing: 'SCOPUS', quartile: 'Q3', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'SUBMITTED' });
    await pub('P86 draft', { indexing: 'SCOPUS', quartile: 'Q1', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'DRAFT' });
    await pub('P86 other year', { indexing: 'SCOPUS', quartile: 'Q1', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'VERIFIED', academicYear: '2033-2034' });
    const snap = (asOf: string, citations: number, verification: string) => ({ asOf: new Date(asOf), documents: 12, citations, hIndex: 8, byYear: [], method: 'MANUAL', enteredBy: one.u._id, enteredByName: 'test', enteredAt: new Date(), verification });
    await CitationProfile.create({ ...base, source: 'SCOPUS', authorIdentifier: `p86-${stamp}`, snapshots: [snap('2035-03-01', 256, 'VERIFIED'), snap('2035-04-01', 300, 'PENDING'), snap('2035-08-01', 900, 'VERIFIED')] } as any);
    const proj = (title: string, extra: Record<string, unknown>) =>
      Project.create({ userId: one.u._id, departmentId: cse._id, title: `${title} ${stamp}`, fundingAgency: 'DST', requestedAmount: 0, receivedAmount: 0, academicYear: AY, status: 'SANCTIONED', verificationStatus: 'VERIFIED', ...extra } as any);
    await proj('P86 PI project', { facultyId: one.f._id, piName: one.u.name, sanctionedAmount: 750000 });
    await proj('P86 CoPI project', { facultyId: hodFac!._id, userId: hodUser!._id, piName: 'HOD', sanctionedAmount: 400000, coInvestigators: [{ name: one.u.name, facultyId: one.f._id }] });
    await proj('P86 applied project', { facultyId: one.f._id, piName: one.u.name, sanctionedAmount: 900000, status: 'APPLIED' });
    const act = (title: string, role: string, status = 'VERIFIED') =>
      AcademicActivity.create({ ...base, facultyName: one.u.name, facultyEmployeeId: one.u.employeeId, activityType: 'WORKSHOP', title: `${title} ${stamp}`, organizer: 'Test', academicYear: AY, status, participationRole: role } as any);
    await act('P86 talk 1', 'RESOURCE_PERSON');
    await act('P86 talk 2', 'RESOURCE_PERSON');
    await act('P86 attended', 'ATTENDED');
    await FacultyCommittee.create({ ...base, facultyName: one.u.name, academicYear: AY, status: 'VERIFIED', title: `P86 IQAC ${stamp}`, committeeType: 'IQAC', level: 'INSTITUTION', role: 'CONVENER', startDate: new Date('2034-07-01') } as any);
    const scale = await FeedbackScale.create({ name: `P86 percent ${stamp}`, min: 0, max: 100, status: 'ACTIVE' } as any);
    const fb = (component: string, average: number, status: string, courseCode: string) =>
      StudentFeedback.create({ ...base, facultyName: one.u.name, employeeId: one.u.employeeId, academicYear: AY, term: 'ODD', courseCode, component, scaleId: scale._id, scaleName: scale.name, scaleMin: 0, scaleMax: 100, average, percent: average, responseCount: 40, source: 'MANUAL', status, enteredBy: hodUser!._id } as any);
    await fb('THEORY', 85, 'APPROVED', 'CS101');
    await fb('LAB', 50, 'PENDING_APPROVAL', 'CS101L');
    return { cse, ece, one, two, hodFac: hodFac!, scale };
  });

  const admin = await tokenIn(A, { email: 'admin@college.edu' });
  const principal = await tokenIn(A, { email: 'principal@college.edu' });
  const dean = await tokenIn(A, { email: 'dean.acad@college.edu' });
  const hod = await tokenIn(A, { email: 'hod.cse@college.edu' });
  const fac = await tokenIn(A, { _id: fx.one.u._id });
  const other = await tokenIn(A, { _id: fx.two.u._id });
  const hodB = await tokenIn(B, { email: 'hod.cse@college.edu' }).catch(() => null);
  const policyIds: string[] = [];

  const policy = (over: Record<string, unknown> = {}) => ({
    name: `P86 Faculty Performance Index ${stamp}`,
    scheme: 'FPI',
    effectiveFrom: '2034-06-01',
    description: 'Test policy',
    rounding: { decimals: 2, mode: 'ROUND' },
    totalCap: 100,
    categories: [
      { key: 'RESEARCH', label: 'Research', cap: 60, order: 1 },
      { key: 'TEACHING', label: 'Teaching', order: 2 },
      { key: 'SERVICE', label: 'Service', cap: 10, order: 3 },
    ],
    rules: [
      { key: 'SCOPUS_PAPERS', label: 'Scopus papers', categoryKey: 'RESEARCH', metric: 'PUBLICATIONS', measure: 'COUNT', filter: { indexing: ['SCOPUS'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 5 }, roleCredit: { FIRST_AUTHOR: 1, CO_AUTHOR: 0.5 } },
      { key: 'CITATIONS', label: 'Scopus citations', categoryKey: 'RESEARCH', metric: 'CITATIONS', measure: 'VALUE', filter: { citationSource: 'SCOPUS' }, scoring: { mode: 'INCREMENTAL', threshold: 50, baseMarks: 3, perUnit: 0.1 }, cap: 25 },
      { key: 'FUNDING', label: 'Funding sanctioned', categoryKey: 'RESEARCH', metric: 'PROJECTS', measure: 'AMOUNT', filter: {}, scoring: { mode: 'SLAB', slabs: [{ from: 0, to: 499999, marks: 2 }, { from: 500000, to: 999999, marks: 5 }, { from: 1000000, marks: 8 }] }, roleCredit: { CO_PI: 0.5 } },
      { key: 'Q1_BONUS', label: 'Q1 bonus', categoryKey: 'RESEARCH', metric: 'PUBLICATIONS', measure: 'COUNT', filter: { quartiles: ['Q1'] }, scoring: { mode: 'FIXED', baseMarks: 4 }, bonusGroup: 'QUALITY', bonusMode: 'EXCLUSIVE' },
      { key: 'Q2_BONUS', label: 'Q2 bonus', categoryKey: 'RESEARCH', metric: 'PUBLICATIONS', measure: 'COUNT', filter: { quartiles: ['Q2'] }, scoring: { mode: 'FIXED', baseMarks: 2 }, bonusGroup: 'QUALITY', bonusMode: 'EXCLUSIVE' },
      { key: 'PROFESSOR_BONUS', label: 'Professor bonus', categoryKey: 'RESEARCH', metric: 'PUBLICATIONS', measure: 'COUNT', filter: {}, scoring: { mode: 'FIXED', baseMarks: 10 }, eligibility: { designations: ['Professor'] } },
      { key: 'FEEDBACK', label: 'Student feedback', categoryKey: 'TEACHING', metric: 'STUDENT_FEEDBACK', measure: 'VALUE', filter: {}, scoring: { mode: 'SLAB', slabs: [{ from: 60, to: 79.99, marks: 5 }, { from: 80, marks: 10 }] } },
      { key: 'LOW_FEEDBACK', label: 'Feedback below 60%', categoryKey: 'TEACHING', metric: 'STUDENT_FEEDBACK', measure: 'VALUE', filter: {}, scoring: { mode: 'SLAB', slabs: [{ from: 0, to: 59.99, marks: 5 }] }, sign: 'DEDUCT' },
      { key: 'RESOURCE_PERSON', label: 'Resource person / organiser', categoryKey: 'SERVICE', metric: 'ACTIVITIES', measure: 'COUNT', filter: { participationRoles: ['RESOURCE_PERSON', 'ORGANISED'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 2 } },
      { key: 'ATTENDED', label: 'Programmes attended', categoryKey: 'SERVICE', metric: 'ACTIVITIES', measure: 'COUNT', filter: { participationRoles: ['ATTENDED'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 5 } },
      { key: 'CONVENER', label: 'Committee convener', categoryKey: 'SERVICE', metric: 'COMMITTEES', measure: 'COUNT', filter: { committeeRoles: ['CONVENER', 'CHAIRPERSON'] }, scoring: { mode: 'FIXED', baseMarks: 3 } },
    ],
    targets: [
      { key: 'TOTAL_AP', label: 'Assistant professors: 70 in all', minMarks: 70, scope: { designations: ['Assistant Professor'] } },
      { key: 'RESEARCH_MIN', label: 'Research: 30', categoryKey: 'RESEARCH', minMarks: 30, scope: {} },
      { key: 'SENIOR', label: 'Senior staff: 90', minMarks: 90, scope: { minExperienceYears: 15 } },
    ],
    ...over,
  });

  try {
    // ------------------------------------------------------------------
    console.log('\n--- 2. Configuring a policy ---');
    const byFaculty = await a('/appraisal-policies', 'POST', fac.token, policy());
    assert(byFaculty.status === 403, 'Faculty cannot create appraisal rules', byFaculty.status);
    const r1 = policy();
    const badCat = await a('/appraisal-policies', 'POST', hod.token, { ...r1, rules: [{ ...(r1.rules as any[])[0], categoryKey: 'NOPE' }] });
    assert(bad(badCat) && /category "NOPE"/.test(badCat.data?.message ?? ''), 'A rule in a category the policy lacks is refused', badCat.data?.message);
    const badMeasure = await a('/appraisal-policies', 'POST', hod.token, { ...r1, rules: [{ ...(r1.rules as any[])[1], measure: 'AMOUNT' }] });
    assert(bad(badMeasure), 'Citations cannot be counted in rupees', badMeasure.data?.message);
    const badFilter = await a('/appraisal-policies', 'POST', hod.token, { ...r1, rules: [{ ...(r1.rules as any[])[0], filter: { committeeRoles: ['MEMBER'] } }] });
    assert(bad(badFilter), 'A filter that does not fit the metric is refused', badFilter.data?.message);
    const badValue = await a('/appraisal-policies', 'POST', hod.token, { ...r1, rules: [{ ...(r1.rules as any[])[0], filter: { indexing: ['SCOPUSS'] } }] });
    assert(bad(badValue), 'An unknown filter value is refused', badValue.data?.message);
    const badInc = await a('/appraisal-policies', 'POST', hod.token, { ...r1, rules: [{ ...(r1.rules as any[])[1], scoring: { mode: 'INCREMENTAL', threshold: 50 } }] });
    assert(bad(badInc), 'Incremental scoring without its marks is refused', badInc.data?.message);
    const badCredit = await a('/appraisal-policies', 'POST', hod.token, { ...r1, rules: [{ ...(r1.rules as any[])[0], roleCredit: { PI: 1 } }] });
    assert(bad(badCredit), 'Credit for a role that papers do not have is refused', badCredit.data?.message);
    const badGroup = await a('/appraisal-policies', 'POST', hod.token, { ...r1, rules: [{ ...(r1.rules as any[])[3] }, { ...(r1.rules as any[])[4], bonusMode: 'CUMULATIVE' }] });
    assert(bad(badGroup), 'A bonus group cannot be exclusive and cumulative at once', badGroup.data?.message);

    const draft = await a('/appraisal-policies', 'POST', hod.token, policy());
    const pid = draft.data?.data?._id;
    policyIds.push(pid);
    assert(draft.status === 201 && draft.data?.data?.status === 'DRAFT' && draft.data?.data?.version === 1, 'An HOD drafts the policy (version 1)', { s: draft.status, m: draft.data?.message });
    const facSees = await a(`/appraisal-policies/${pid}`, 'GET', fac.token);
    const facList = await a('/appraisal-policies', 'GET', fac.token);
    assert(facSees.status === 404 && !(facList.data?.data?.items ?? []).some((p: any) => p._id === pid), 'Faculty do not see drafts', facSees.status);
    const facEdit = await a(`/appraisal-policies/${pid}`, 'PUT', fac.token, policy());
    assert(facEdit.status === 403, 'Faculty cannot change rules', facEdit.status);
    const opts = await a('/appraisal-policies/options', 'GET', hod.token);
    assert(opts.status === 200 && opts.data?.data?.metrics?.includes('STUDENT_FEEDBACK') && opts.data?.data?.filters?.indexing?.includes('SCOPUS'), 'The editor gets the metrics, filters and their values', opts.status);

    const early = await a(`/appraisal-policies/${pid}/approve`, 'POST', principal.token, {});
    assert(bad(early), 'A draft cannot be approved before it is recommended', early.status);
    const recByPrincipal = await a(`/appraisal-policies/${pid}/recommend`, 'POST', principal.token, { comment: 'Looks right' });
    assert(recByPrincipal.data?.data?.status === 'RECOMMENDED', 'The Principal can recommend too', recByPrincipal.data?.message);
    const selfApprove = await a(`/appraisal-policies/${pid}/approve`, 'POST', principal.token, {});
    assert(selfApprove.status === 403, 'No self-approval: the Principal cannot approve a version they recommended', selfApprove.status);
    const editRecommended = await a(`/appraisal-policies/${pid}`, 'PUT', hod.token, policy());
    assert(editRecommended.status === 409, 'A recommended version cannot be edited', editRecommended.status);
    const retNoReason = await a(`/appraisal-policies/${pid}/return`, 'POST', principal.token, {});
    assert(bad(retNoReason), 'Returning needs a reason', retNoReason.status);
    const ret = await a(`/appraisal-policies/${pid}/return`, 'POST', principal.token, { comment: 'Let the HOD send it' });
    assert(ret.data?.data?.status === 'DRAFT', 'The Principal returns it to draft', ret.data?.message);
    await a(`/appraisal-policies/${pid}/recommend`, 'POST', hod.token, {});
    const hodApprove = await a(`/appraisal-policies/${pid}/approve`, 'POST', hod.token, {});
    assert(hodApprove.status === 403, 'Only the Principal approves', hodApprove.status);
    const approved = await a(`/appraisal-policies/${pid}/approve`, 'POST', principal.token, { comment: 'Approved for 2034-35' });
    assert(approved.data?.data?.status === 'APPROVED' && !!approved.data?.data?.approvedAt, 'The Principal approves the HOD’s recommendation', approved.data?.message);
    const lockedEdit = await a(`/appraisal-policies/${pid}`, 'PUT', principal.token, policy());
    assert(lockedEdit.status === 409, 'Approved rules are locked, for the Principal too', lockedEdit.status);
    const delApproved = await a(`/appraisal-policies/${pid}`, 'DELETE', admin.token);
    assert(bad(delApproved), 'An approved policy cannot be deleted', delApproved.status);
    const facNow = await a(`/appraisal-policies/${pid}`, 'GET', fac.token);
    assert(facNow.status === 200 && facNow.data?.data?.policy?.rules?.length === 11 && facNow.data?.data?.access?.canEdit === false, 'Faculty can read the approved rules but not change them', facNow.status);
    const lineage = approved.data?.data?.lineageId;

    // ------------------------------------------------------------------
    console.log('\n--- 3. Live self-evaluation from linked records ---');
    const q = `academicYear=${AY}&lineageId=${lineage}`;
    const mine = await a(`/scorecards/mine?${q}`, 'GET', fac.token);
    const live = mine.data?.data?.live;
    const it = (k: string) => (live?.items ?? []).find((i: any) => i.ruleKey === k);
    const cat = (k: string) => (live?.categories ?? []).find((c: any) => c.key === k);
    assert(mine.status === 200 && !!live, 'The faculty member sees their live score', { s: mine.status, m: mine.data?.message });
    assert(it('SCOPUS_PAPERS')?.verified?.value === 1.5 && it('SCOPUS_PAPERS')?.verified?.marks === 7.5, 'Scopus papers: first author 1 + co-author 0.5 = 1.5 × 5 = 7.5 (UGC, drafts and other years left out)', it('SCOPUS_PAPERS')?.verified);
    assert(it('SCOPUS_PAPERS')?.provisional?.marks === 12.5 && it('SCOPUS_PAPERS')?.pending === 1, 'The paper awaiting verification counts only provisionally', it('SCOPUS_PAPERS')?.provisional);
    assert(it('CITATIONS')?.verified?.value === 256 && it('CITATIONS')?.verified?.marks === 23.6, '256 verified citations give 23.6 marks (snapshots after the year ignored)', it('CITATIONS')?.verified);
    assert(it('CITATIONS')?.provisional?.marks === 25, 'The pending 300-citation snapshot hits the 25 cap provisionally', it('CITATIONS')?.provisional);
    assert(/3 marks at 50 points/.test(it('CITATIONS')?.formula ?? ''), 'The formula is shown in words', it('CITATIONS')?.formula);
    assert(it('FUNDING')?.verified?.value === 950000 && it('FUNDING')?.verified?.marks === 5, 'Funding slab: ₹7.5 lakh as PI + half of ₹4 lakh as co-PI = ₹9.5 lakh → 5 marks (applications left out)', it('FUNDING')?.verified);
    assert(it('Q1_BONUS')?.verified?.counted && !it('Q2_BONUS')?.verified?.counted && it('Q2_BONUS')?.verified?.marks === 2, 'Exclusive bonuses: the Q1 bonus counts, the Q2 one does not', [it('Q1_BONUS')?.verified, it('Q2_BONUS')?.verified]);
    assert(it('PROFESSOR_BONUS')?.eligible === false, 'The professor-only rule does not apply', it('PROFESSOR_BONUS'));
    assert(cat('RESEARCH')?.verified === 40.1, 'Research: 7.5 + 23.6 + 5 + 4 = 40.1', cat('RESEARCH'));
    assert(it('FEEDBACK')?.verified?.value === 85 && it('FEEDBACK')?.verified?.marks === 10 && it('LOW_FEEDBACK')?.verified?.marks === 0, 'Verified feedback 85% → 10 marks, no deduction', [it('FEEDBACK')?.verified, it('LOW_FEEDBACK')?.verified]);
    assert((it('FEEDBACK')?.sources ?? []).some((x: any) => !x.verified && x.status === 'PENDING_APPROVAL') && it('FEEDBACK')?.pending === 1, 'The lab score awaiting approval counts only in the provisional figure', it('FEEDBACK')?.sources);
    assert(cat('SERVICE')?.verified === 10, 'Service: 4 + 5 + 3 = 12, capped at 10', cat('SERVICE'));
    assert(live?.totals?.verified === 60.1 && live?.totals?.final === 60.1, 'Verified total 60.1', live?.totals);
    const tgt = (k: string) => (live?.targets ?? []).find((t: any) => t.key === k);
    assert(tgt('TOTAL_AP')?.remaining === 9.9 && tgt('RESEARCH_MIN')?.met === true && !tgt('SENIOR'), 'Targets: 9.9 marks to go; research met; the senior target does not apply', live?.targets);
    assert(live?.pendingRecords >= 3, 'Records awaiting approval are listed', live?.pendingRecords);
    const srcs = it('SCOPUS_PAPERS')?.sources ?? [];
    assert(srcs.length === 3 && srcs.every((s: any) => s.type === 'PUBLICATION' && s.id && s.title) && srcs.some((s: any) => s.credit === 0.5), 'Each item lists its source records with their credit', srcs);
    assert(mine.data?.data?.access?.canSubmit === true && mine.data?.data?.scorecard === null, 'Nothing is stored until the faculty member submits', mine.data?.data?.access);

    // ------------------------------------------------------------------
    console.log('\n--- 4. Confidentiality ---');
    const scorecardOther = await a(`/scorecards/faculty/${fx.two.f._id}?${q}`, 'GET', hod.token);
    assert(scorecardOther.status === 403, 'The CSE HOD cannot see an ECE faculty member’s appraisal', scorecardOther.status);
    const peer = await a(`/scorecards/faculty/${fx.one.f._id}?${q}`, 'GET', other.token);
    assert(peer.status === 403, 'Another faculty member cannot see it', peer.status);
    const byAdmin = await a(`/scorecards/faculty/${fx.one.f._id}?${q}`, 'GET', admin.token);
    assert(byAdmin.status === 403, 'The administrator configures rules but does not see individual appraisals', byAdmin.status);
    const facList2 = await a(`/scorecards?${q}`, 'GET', fac.token);
    assert(facList2.status === 403, 'Faculty cannot list appraisals', facList2.status);
    if (hodB) {
      const cross = await a(`/scorecards/faculty/${fx.one.f._id}?${q}`, 'GET', hodB.token);
      assert(cross.status === 401 || cross.status === 403, 'Another institution’s HOD is refused', cross.status);
    }

    // ------------------------------------------------------------------
    console.log('\n--- 5. Submission, review and adjustments ---');
    const sub = await a('/scorecards/mine/submit', 'POST', fac.token, { academicYear: AY, lineageId: lineage, remarks: 'My self-evaluation' });
    const cid = sub.data?.data?._id;
    assert(sub.status === 200 && sub.data?.data?.status === 'SUBMITTED' && sub.data?.data?.submitted?.totals?.verified === 60.1 && sub.data?.data?.policyVersion === 1, 'Submitted with a snapshot of the self-evaluation', sub.data?.message);
    const again = await a('/scorecards/mine/submit', 'POST', fac.token, { academicYear: AY, lineageId: lineage });
    assert(again.status === 409, 'It cannot be submitted twice', again.status);
    const selfReview = await a(`/scorecards/${cid}/review`, 'POST', fac.token, { action: 'RECOMMEND' });
    assert(selfReview.status === 403, 'Nobody reviews their own appraisal', selfReview.status);
    const selfAdjust = await a(`/scorecards/${cid}/adjustments`, 'POST', fac.token, { categoryKey: 'RESEARCH', delta: 5, reason: 'I deserve more marks' });
    assert(selfAdjust.status === 403, 'Faculty cannot adjust their own marks', selfAdjust.status);
    const retNo = await a(`/scorecards/${cid}/review`, 'POST', hod.token, { action: 'RETURN' });
    assert(bad(retNo), 'Returning needs a comment', retNo.status);
    const ret2 = await a(`/scorecards/${cid}/review`, 'POST', hod.token, { action: 'RETURN', comment: 'Please attach the IQAC order' });
    assert(ret2.data?.data?.status === 'RETURNED', 'The HOD returns it for correction', ret2.data?.message);
    const resub = await a('/scorecards/mine/submit', 'POST', fac.token, { academicYear: AY, lineageId: lineage, remarks: 'Order attached' });
    assert(resub.data?.data?.status === 'SUBMITTED', 'The faculty member resubmits', resub.data?.message);
    const shortReason = await a(`/scorecards/${cid}/adjustments`, 'POST', hod.token, { categoryKey: 'RESEARCH', delta: 2, reason: 'ok' });
    assert(bad(shortReason), 'An adjustment needs a real reason', shortReason.status);
    const noCat = await a(`/scorecards/${cid}/adjustments`, 'POST', hod.token, { categoryKey: 'SPORTS', delta: 2, reason: 'Sports coordination across the year' });
    assert(bad(noCat), 'An adjustment must be in one of the policy’s categories', noCat.status);
    const adj = await a(`/scorecards/${cid}/adjustments`, 'POST', hod.token, { categoryKey: 'RESEARCH', ruleKey: 'SCOPUS_PAPERS', delta: 2, reason: 'Book chapter with Springer not yet in the system' });
    assert(adj.status === 200 && adj.data?.data?.adjustments?.length === 1, 'The HOD makes a reasoned adjustment', adj.data?.message);
    const view = await a(`/scorecards/faculty/${fx.one.f._id}?${q}`, 'GET', hod.token);
    assert(view.data?.data?.live?.totals?.final === 62.1 && view.data?.data?.live?.totals?.adjustments === 2, 'The adjustment shows in the result', view.data?.data?.live?.totals);
    const deanWithdraw = await a(`/scorecards/${cid}/adjustments/${adj.data?.data?.adjustments?.[0]?._id}`, 'DELETE', dean.token);
    assert(deanWithdraw.status === 403, 'Only the reviewer who made an adjustment can withdraw it', deanWithdraw.status);
    const hodSign = await a(`/scorecards/${cid}/sign-off`, 'POST', hod.token, {});
    assert(hodSign.status === 403, 'An HOD cannot sign off', hodSign.status);
    const rec = await a(`/scorecards/${cid}/review`, 'POST', hod.token, { action: 'RECOMMEND', comment: 'Good year' });
    assert(rec.data?.data?.status === 'REVIEWED', 'The HOD reviews it', rec.data?.message);
    const list = await a(`/scorecards?${q}`, 'GET', hod.token);
    const rows: any[] = list.data?.data?.items ?? [];
    assert(list.status === 200 && rows.some((r) => String(r.facultyId) === String(fx.one.f._id) && r.status === 'REVIEWED') && !rows.some((r) => String(r.facultyId) === String(fx.two.f._id)), 'The HOD’s list shows their department only, with status', { s: list.status, n: rows.length });
    // A faculty profile saved without a name of its own still shows a name (the account's)
    const noName = await inA(async () => {
      const u = await User.create({ employeeId: `P86N${stamp}`, name: `Dr. P86 Unnamed ${stamp}`, email: `p86.n.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: fx.cse._id, passwordHash: 'x', emailVerified: true } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: fx.cse._id, employeeId: u.employeeId, name: u.name, designation: 'Assistant Professor' } as any);
      await Faculty.collection.updateOne({ _id: f._id }, { $unset: { name: 1 } });
      created.users.push(u._id);
      created.faculty.push(f._id);
      return f;
    });
    const named = ((await a(`/scorecards?${q}`, 'GET', hod.token)).data?.data?.items ?? []).find((r: any) => String(r.facultyId) === String(noName._id));
    assert(named?.name === `Dr. P86 Unnamed ${stamp}`, 'A profile without its own name is listed under the account name', named);

    // ------------------------------------------------------------------
    console.log('\n--- 6. Sign-off frozen against later edits ---');
    const signed = await a(`/scorecards/${cid}/sign-off`, 'POST', dean.token, { comment: 'Signed' });
    assert(signed.data?.data?.status === 'SIGNED_OFF' && signed.data?.data?.final?.totals?.final === 62.1, 'The Dean signs off: 62.1', signed.data?.data?.final?.totals ?? signed.data?.message);
    await inA(() => Publication.create({ facultyId: fx.one.f._id, userId: fx.one.u._id, departmentId: fx.cse._id, title: `P86 late paper ${stamp}`, journalOrConference: 'J', publicationDate: new Date('2035-01-10'), academicYear: AY, publicationType: 'JOURNAL', claimRole: 'AUTHOR', indexing: 'SCOPUS', quartile: 'Q4', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'VERIFIED' } as any));
    const after = await a(`/scorecards/mine?${q}`, 'GET', fac.token);
    assert(after.data?.data?.scorecard?.final?.totals?.final === 62.1 && after.data?.data?.live?.totals?.final === 67.1, 'A paper verified later changes the live score (67.1) but not the signed-off result (62.1)', [after.data?.data?.scorecard?.final?.totals, after.data?.data?.live?.totals]);
    const lateAdj = await a(`/scorecards/${cid}/adjustments`, 'POST', dean.token, { categoryKey: 'TEACHING', delta: 1, reason: 'Late addition after the sign-off' });
    assert(bad(lateAdj), 'A signed-off appraisal changes only through an appeal', lateAdj.status);

    // ------------------------------------------------------------------
    console.log('\n--- 7. Appeals ---');
    const shortAppeal = await a(`/scorecards/${cid}/appeal`, 'POST', fac.token, { reason: 'Unfair' });
    assert(bad(shortAppeal), 'An appeal needs an explanation', shortAppeal.status);
    const hodAppeal = await a(`/scorecards/${cid}/appeal`, 'POST', hod.token, { reason: 'Appealing on behalf of the faculty member here' });
    assert(hodAppeal.status === 403, 'Only the faculty member appeals', hodAppeal.status);
    const ap = await a(`/scorecards/${cid}/appeal`, 'POST', fac.token, { reason: 'My Springer chapter deserves the full book-chapter marks, not 2.' });
    assert(ap.data?.data?.status === 'APPEALED', 'The faculty member appeals', ap.data?.message);
    const hodDecides = await a(`/scorecards/${cid}/appeal/decision`, 'POST', hod.token, { decision: 'UPHOLD', comment: 'Agree' });
    assert(hodDecides.status === 403, 'An HOD cannot decide an appeal', hodDecides.status);
    const dismiss = await a(`/scorecards/${cid}/appeal/decision`, 'POST', dean.token, { decision: 'DISMISS', comment: 'The adjustment already covers it' });
    assert(dismiss.data?.data?.status === 'SIGNED_OFF' && dismiss.data?.data?.final?.totals?.final === 62.1, 'Dismissed: the signed-off result stands', dismiss.data?.message);
    await a(`/scorecards/${cid}/appeal`, 'POST', fac.token, { reason: 'Second appeal: the late Scopus paper was accepted in this year.' });
    const uphold = await a(`/scorecards/${cid}/appeal/decision`, 'POST', principal.token, { decision: 'UPHOLD', comment: 'Re-assess with the late paper' });
    assert(uphold.data?.data?.status === 'REVIEWED', 'Upheld: the appraisal reopens for review', uphold.data?.message);
    const resign = await a(`/scorecards/${cid}/sign-off`, 'POST', principal.token, { comment: 'Re-signed after appeal' });
    assert(resign.data?.data?.final?.totals?.final === 67.1 && (resign.data?.data?.appeals ?? []).map((x: any) => x.status).join(',') === 'DISMISSED,UPHELD', 'Re-signed at 67.1, with both appeals on record', resign.data?.data?.final?.totals);
    const hist = (resign.data?.data?.history ?? []).map((h: any) => h.action).join(',');
    assert(hist === 'SUBMITTED,RETURNED,RESUBMITTED,ADJUSTED,REVIEWED,SIGNED_OFF,APPEALED,APPEAL_DISMISSED,APPEALED,APPEAL_UPHELD,SIGNED_OFF', 'The full history is kept', hist);
    const audits = await inA(() => AuditLog.countDocuments({ resourceId: { $in: [pid, cid] }, action: { $in: ['APPRAISAL_POLICY_APPROVED', 'APPRAISAL_ADJUSTED', 'APPRAISAL_SIGNED_OFF', 'APPRAISAL_APPEAL_UPHELD'] } }));
    assert(audits >= 5, 'Approvals, adjustments, sign-offs and appeal decisions are in the audit log', audits);

    // ------------------------------------------------------------------
    console.log('\n--- 8. New versions and effective dates ---');
    const rev = await a(`/appraisal-policies/${pid}/revise`, 'POST', dean.token);
    const v2 = rev.data?.data?._id;
    policyIds.push(v2);
    assert(rev.status === 201 && rev.data?.data?.version === 2 && rev.data?.data?.status === 'DRAFT', 'A Dean starts version 2 from the approved rules', rev.data?.message);
    const rev2 = await a(`/appraisal-policies/${pid}/revise`, 'POST', hod.token);
    assert(rev2.status === 409, 'Only one new version at a time', rev2.status);
    const v2body = policy({ effectiveFrom: '2034-01-01', changeSummary: 'Scopus papers worth 6' });
    (v2body.rules as any[])[0].scoring.perUnit = 6;
    await a(`/appraisal-policies/${v2}`, 'PUT', dean.token, v2body);
    await a(`/appraisal-policies/${v2}/recommend`, 'POST', dean.token, {});
    const tooEarly = await a(`/appraisal-policies/${v2}/approve`, 'POST', principal.token, {});
    assert(tooEarly.status === 409, 'A new version must take effect after the current one', tooEarly.status);
    await a(`/appraisal-policies/${v2}/return`, 'POST', principal.token, { comment: 'Fix the date' });
    await a(`/appraisal-policies/${v2}`, 'PUT', dean.token, { ...v2body, effectiveFrom: '2035-01-01' });
    await a(`/appraisal-policies/${v2}/recommend`, 'POST', hod.token, {});
    const ok2 = await a(`/appraisal-policies/${v2}/approve`, 'POST', principal.token, {});
    const v1now = await a(`/appraisal-policies/${pid}`, 'GET', hod.token);
    assert(ok2.data?.data?.status === 'APPROVED' && v1now.data?.data?.policy?.status === 'SUPERSEDED' && String(v1now.data?.data?.policy?.effectiveTo).startsWith('2034-12-31'), 'Version 2 approved; version 1 kept as superseded until the day before', [ok2.data?.message, v1now.data?.data?.policy?.status, v1now.data?.data?.policy?.effectiveTo]);
    const keep = await a(`/scorecards/mine?${q}`, 'GET', fac.token);
    assert(keep.data?.data?.policy?.version === 1 && keep.data?.data?.scorecard?.final?.totals?.final === 67.1, 'The signed-off appraisal stays on version 1', keep.data?.data?.policy);
    const otherNow = await a(`/scorecards/faculty/${fx.two.f._id}?${q}`, 'GET', dean.token);
    assert(otherNow.data?.data?.policy?.version === 2, 'An appraisal not yet submitted uses the version now in effect', otherNow.data?.data?.policy);
    const pv = await a(`/appraisal-policies/${pid}/preview`, 'POST', hod.token, { facultyId: String(fx.one.f._id), academicYear: AY });
    assert(pv.status === 200 && typeof pv.data?.data?.result?.totals?.verified === 'number', 'An HOD can try a policy on a faculty member of their department', pv.status);
    const pvOther = await a(`/appraisal-policies/${pid}/preview`, 'POST', hod.token, { facultyId: String(fx.two.f._id), academicYear: AY });
    assert(pvOther.status === 403, '…but not on another department’s', pvOther.status);

    // ------------------------------------------------------------------
    console.log('\n--- 9. Two institutions, different rules ---');
    const facB = await inB(async () => {
      const cse = await Department.findOne({ code: 'CSE' }).lean();
      const pw = await hashPassword(`P86#Pw${stamp}!`);
      const u = await User.create({ employeeId: `P86B${stamp}`, name: `Dr. P86 Institution B ${stamp}`, email: `p86.b.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: cse!._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: cse!._id, employeeId: u.employeeId, name: u.name, designation: 'Assistant Professor' } as any);
      created.usersB.push(u._id);
      created.facultyB.push(f._id);
      for (const n of [1, 2]) {
        await Publication.create({ facultyId: f._id, userId: u._id, departmentId: cse!._id, title: `P86 B paper ${n} ${stamp}`, journalOrConference: 'J', publicationDate: new Date('2034-09-01'), academicYear: AY, publicationType: 'JOURNAL', claimRole: 'AUTHOR', indexing: 'SCOPUS', quartile: 'Q1', authorPosition: 'FIRST_AUTHOR', verificationStatus: 'VERIFIED' } as any);
      }
      const p = await AppraisalPolicy.create({
        name: `P86 PBAS ${stamp}`,
        scheme: 'PBAS',
        lineageId: new Types.ObjectId(),
        version: 1,
        status: 'APPROVED',
        approvedAt: new Date(),
        effectiveFrom: new Date('2034-06-01'),
        categories: [{ key: 'RESEARCH', label: 'Research', order: 1 }],
        rules: [{ key: 'SCOPUS_PAPERS', label: 'Scopus papers', categoryKey: 'RESEARCH', metric: 'PUBLICATIONS', measure: 'COUNT', filter: { indexing: ['SCOPUS'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 2 }, sign: 'ADD' }],
        targets: [],
        createdBy: u._id,
      } as any);
      return { u, f, lineage: String(p.lineageId) };
    });
    const tokB = await tokenIn(B, { _id: facB.u._id });
    const mineB = await b(`/scorecards/mine?academicYear=${AY}&lineageId=${facB.lineage}`, 'GET', tokB.token);
    const mineA = await a(`/scorecards/faculty/${fx.one.f._id}?${q}`, 'GET', dean.token);
    const perPaperA = (mineA.data?.data?.live?.items ?? []).find((i: any) => i.ruleKey === 'SCOPUS_PAPERS');
    const perPaperB = (mineB.data?.data?.live?.items ?? []).find((i: any) => i.ruleKey === 'SCOPUS_PAPERS');
    assert(perPaperB?.verified?.value === 2 && perPaperB?.verified?.marks === 4 && perPaperA?.formula?.startsWith('5 marks') && perPaperB?.formula?.startsWith('2 marks'), 'Institution B scores two Scopus papers at 2 each (4); institution A at 5 each', [perPaperA?.formula, perPaperB?.verified, perPaperB?.formula]);
    const crossPolicy = await b(`/appraisal-policies/${pid}`, 'GET', tokB.token);
    assert(crossPolicy.status === 404, 'Institution A’s policy does not exist in institution B', crossPolicy.status);
  } finally {
    await inA(async () => {
      await AppraisalScorecard.deleteMany({ facultyId: { $in: created.faculty } });
      await AppraisalPolicy.deleteMany({ name: { $regex: stamp } });
      await Publication.deleteMany({ title: { $regex: stamp } });
      await CitationProfile.deleteMany({ facultyId: { $in: created.faculty } });
      await Project.deleteMany({ title: { $regex: stamp } });
      await AcademicActivity.deleteMany({ title: { $regex: stamp } });
      await FacultyCommittee.deleteMany({ title: { $regex: stamp } });
      await StudentFeedback.deleteMany({ academicYear: AY, facultyId: { $in: created.faculty } });
      await FeedbackScale.deleteMany({ name: { $regex: stamp } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
    });
    await inB(async () => {
      await AppraisalPolicy.deleteMany({ name: { $regex: stamp } });
      await Publication.deleteMany({ title: { $regex: stamp } });
      await Faculty.deleteMany({ _id: { $in: created.facultyB } });
      await User.deleteMany({ _id: { $in: created.usersB } });
    });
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
