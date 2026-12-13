// PHASE 84 — FUNDING AND INNOVATION (requirements addendum, phase 3)
// Seed grants kept apart from sponsored projects, instalments / milestones / grant expenditure,
// proposals vs awarded vs received, consultancy receipts, the prototype module (team, stage, TRL
// backed by evidence, documents, demonstrations, verification), research details of student
// projects, and outcome links. Acceptance check 3: a seed grant links to all its outcomes.
import './dev-seed/requireDevEnvironment.js';
import mongoose, { Types } from 'mongoose';
import path from 'path';
import dotenv from 'dotenv';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { Program } from '../models/Program.js';
import { Student } from '../models/Student.js';
import { Project } from '../models/Project.js';
import { Consultancy } from '../models/Consultancy.js';
import { Prototype } from '../models/Prototype.js';
import { StudentProject } from '../models/StudentProject.js';
import { Publication } from '../models/Publication.js';
import { CanonicalPublication } from '../models/CanonicalPublication.js';
import { Patent } from '../models/Patent.js';
import { FacultyAchievement } from '../models/FacultyAchievement.js';
import { ResearchLink } from '../models/ResearchLink.js';
import { ApprovalHistory } from '../models/ApprovalHistory.js';
import { AuditLog } from '../models/AuditLog.js';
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
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
    failed++;
  }
}

const A: TenantContext = { code: 'testa', dbName: tenantDbName('testa'), institutionId: '' };
const B: TenantContext = { code: 'testb', dbName: tenantDbName('testb'), institutionId: '' };
const inA = <R>(fn: () => Promise<R>) => runInTenant(A, fn);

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
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}

// Records live in an academic year nothing else uses, so summary counts are exact
const AY = '2032-2033';

async function run() {
  console.log('================================================================');
  console.log('  PHASE 84 — FUNDING AND INNOVATION: GRANTS, CONSULTANCY, PROTOTYPES, OUTCOMES');
  console.log('================================================================');
  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[], programs: [] as Types.ObjectId[], students: [] as Types.ObjectId[] };

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: 'CSE' }).lean();
    const ece = await Department.findOne({ code: 'ECE' }).lean();
    if (!cse || !ece) throw new Error('Seed departments CSE/ECE missing');
    const facAUser = await User.findOne({ email: 'faculty.cse@college.edu' }).lean();
    const facA = await Faculty.findOne({ userId: facAUser!._id }).lean();
    const pw = await hashPassword(`P84#Pw${stamp}!`);
    const mk = async (code: string, name: string, dept: typeof cse) => {
      const u = await User.create({ employeeId: `P84${code}${stamp}`, name, email: `p84.${code.toLowerCase()}.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: dept!._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: dept!._id, employeeId: u.employeeId, name, designation: 'Assistant Professor' } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    const coPi = await mk('C', `Dr. P84 CoPI ${stamp}`, cse);
    const outsider = await mk('O', `Dr. P84 Outsider ${stamp}`, ece);
    const prog = await Program.create({ name: 'P84 B.E. CSE', code: `P84CSE${stamp}`, departmentId: cse._id, departmentCode: 'CSE', degreeLevel: 'UG', durationYears: 4, totalSemesters: 8 });
    created.programs.push(prog._id);
    const st = await Student.create({ registerNumber: `P84S${stamp}`, name: `P84 Student ${stamp}`, programId: prog._id, programCode: prog.code, departmentId: cse._id, batch: '2029-2033', admissionYear: 2029, status: 'ACTIVE' } as any);
    const st2 = await Student.create({ registerNumber: `P84T${stamp}`, name: `P84 Student Two ${stamp}`, programId: prog._id, programCode: prog.code, departmentId: cse._id, batch: '2029-2033', admissionYear: 2029, status: 'ACTIVE' } as any);
    created.students.push(st._id, st2._id);
    return { cse, ece, facAUser: facAUser!, facA: facA!, coPi, outsider, st, st2 };
  });

  const admin = await tokenIn(A, { email: 'admin@college.edu' });
  const dean = await tokenIn(A, { email: 'dean.acad@college.edu' });
  const hod = await tokenIn(A, { email: 'hod.cse@college.edu' });
  const facA = await tokenIn(A, { email: 'faculty.cse@college.edu' });
  const coPi = await tokenIn(A, { _id: fx.coPi.u._id });
  const outsider = await tokenIn(A, { _id: fx.outsider.u._id });
  const id = (x: unknown) => String(x);
  const past = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const summary = async () => (await a(`/grants/summary?academicYear=${AY}`, 'GET', dean.token)).data?.data;

  try {
    // ================================================================
    console.log('\n--- Seed grants and sponsored projects are kept apart ---');
    const seedRes = await a('/projects', 'POST', facA.token, {
      title: `P84 Seed Grant ${stamp}`,
      fundingAgency: 'Institution Research Seed Fund',
      fundingType: 'Government',
      grantCategory: 'SEED',
      requestedAmount: 300000,
      academicYear: AY,
      coInvestigators: [{ name: fx.coPi.f.name, facultyId: id(fx.coPi.f._id), role: 'Co-Investigator' }],
    });
    const seed = seedRes.data?.data;
    assert(seedRes.status === 201 && seed?.grantCategory === 'SEED', 'A project can be recorded as an internal seed grant', seedRes.data);
    assert(seed?.fundingType === 'Institutional', 'A seed grant is institutional funding, whatever was picked', seed?.fundingType);
    const sponRes = await a('/projects', 'POST', facA.token, { title: `P84 Sponsored Project ${stamp}`, fundingAgency: 'DST SERB', fundingType: 'Government', requestedAmount: 2000000, academicYear: AY });
    const spon = sponRes.data?.data;
    assert(sponRes.status === 201 && spon?.grantCategory === 'SPONSORED', 'Projects are sponsored by default', spon?.grantCategory);

    console.log('\n--- A proposal is not an award: no money before sanction ---');
    const earlyRelease = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { instalments: [{ label: '1st instalment', amount: 150000, releasedAmount: 150000, releasedOn: past(5) }] });
    assert(bad(earlyRelease) && /sanctioned/i.test(earlyRelease.data?.message ?? ''), 'Money cannot be recorded as released on a proposal', earlyRelease.data);
    const earlySpend = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { expenditure: [{ head: 'EQUIPMENT', amount: 1000, asOf: past(1) }] });
    assert(bad(earlySpend), 'Expenditure cannot be recorded on a proposal', earlySpend.status);
    const planOnly = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { instalments: [{ label: '1st instalment', amount: 150000, dueDate: ahead(10) }] });
    assert(planOnly.status === 200 && planOnly.data?.data?.releasedAmount === 0, 'Expected instalments can be planned on a proposal', planOnly.data);

    // Sanction both through the normal workflow, then verify
    for (const p of [seed, spon]) {
      await a(`/projects/${p._id}/status`, 'PATCH', facA.token, { status: 'SUBMITTED' });
      await a(`/projects/${p._id}/status`, 'PATCH', hod.token, { status: 'UNDER_REVIEW' });
    }
    const sanc = await a(`/projects/${seed._id}/status`, 'PATCH', hod.token, { status: 'SANCTIONED', sanctionNumber: `SEED/${stamp}`, sanctionedAmount: 250000 });
    assert(sanc.status === 200, 'The seed grant is sanctioned', sanc.data);
    await a(`/projects/${spon._id}/status`, 'PATCH', hod.token, { status: 'SANCTIONED', sanctionNumber: `SERB/${stamp}`, sanctionedAmount: 1500000 });
    // A sanctioned grant whose verification is still open is not yet an award
    await inA(() => Project.updateMany({ _id: { $in: [seed._id, spon._id] } }, { $set: { verificationStatus: 'SUBMITTED' } }));
    const mid = await summary();
    assert(mid?.seed?.awarded?.count === 0 && mid?.seed?.awardedPendingVerification === 1, 'A sanctioned grant counts as awarded only once verified', mid?.seed);
    for (const p of [seed, spon]) await a(`/approvals/PROJECT/${p._id}/approve`, 'POST', hod.token, { comments: 'Sanction letter checked' });

    console.log('\n--- Instalments, utilisation and deadlines ---');
    const tooMuch = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { instalments: [{ label: '1st', amount: 200000 }, { label: '2nd', amount: 100000 }] });
    assert(bad(tooMuch) && /more than the sanctioned/i.test(tooMuch.data?.message ?? ''), 'Instalments cannot add up to more than the sanctioned amount', tooMuch.data);
    const overRelease = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { instalments: [{ label: '1st', amount: 100000, releasedAmount: 120000, releasedOn: past(3) }] });
    assert(bad(overRelease), 'More cannot be released than the instalment', overRelease.status);
    const futureRelease = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { instalments: [{ label: '1st', amount: 100000, releasedAmount: 100000, releasedOn: ahead(3) }] });
    assert(bad(futureRelease), 'A release date cannot be in the future', futureRelease.status);
    const halfGiven = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { instalments: [{ label: '1st', amount: 100000, releasedAmount: 100000 }] });
    assert(bad(halfGiven), 'A release needs both the amount and the date', halfGiven.status);

    const track = await a(`/grants/projects/${seed._id}`, 'PUT', coPi.token, {
      instalments: [
        { label: '1st instalment', amount: 150000, dueDate: past(40), releasedAmount: 150000, releasedOn: past(30), reference: `UTR${stamp}` },
        { label: '2nd instalment', amount: 100000, dueDate: past(2) },
      ],
      milestones: [
        { kind: 'PROGRESS_REPORT', title: 'Six-month progress report', dueDate: past(1) },
        { kind: 'UTILISATION_CERTIFICATE', title: 'UC for 1st instalment', dueDate: ahead(20) },
        { kind: 'MILESTONE', title: 'Literature survey', dueDate: past(20), completedOn: past(21) },
      ],
      studentTeam: [{ studentId: id(fx.st._id), role: 'Research assistant' }],
    });
    const t = track.data?.data;
    assert(track.status === 200, 'A co-investigator can update the grant tracking (matched by faculty profile)', track.data);
    assert(t?.releasedAmount === 150000 && t?.sanctionedAmount === 250000, 'Released is the total of released instalments, kept apart from sanctioned', { r: t?.releasedAmount, s: t?.sanctionedAmount });
    assert(t?.overdue === 2 && t?.milestones?.find((m: any) => m.title === 'Literature survey')?.state === 'DONE', 'An overdue report and an overdue instalment are flagged; done milestones are not', t?.overdue);
    assert(t?.studentTeam?.[0]?.registerNumber === `P84S${stamp}`, 'Students on the grant come from the student list with their register number', t?.studentTeam);

    const overspend = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, { expenditure: [{ head: 'EQUIPMENT', amount: 160000, asOf: past(2) }] });
    assert(bad(overspend) && /more than the money released/i.test(overspend.data?.message ?? ''), 'Expenditure cannot be more than the money released', overspend.data);
    const spend = await a(`/grants/projects/${seed._id}`, 'PUT', facA.token, {
      expenditure: [
        { head: 'EQUIPMENT', amount: 90000, asOf: past(10), evidenceUrl: 'https://files.example.org/invoice-1.pdf' },
        { head: 'CONSUMABLES', amount: 15000.5, asOf: past(5) },
      ],
    });
    assert(spend.status === 200 && spend.data?.data?.utilisedAmount === 105000.5 && spend.data?.data?.balance === 44999.5, 'Utilised is the total of grant expenditure; the balance is released minus utilised', spend.data?.data);
    assert(spend.data?.data?.expenditureByHead?.EQUIPMENT === 90000, 'Expenditure is totalled by head', spend.data?.data?.expenditureByHead);
    const formEdit = await a(`/projects/${seed._id}`, 'PUT', facA.token, { receivedAmount: 999999 });
    const afterForm = await inA(() => Project.findById(seed._id).lean());
    assert(afterForm?.receivedAmount === 150000, 'Once instalments are tracked, the released amount cannot be typed over in the form', { status: formEdit.status, got: afterForm?.receivedAmount });

    const outsiderEdit = await a(`/grants/projects/${seed._id}`, 'PUT', outsider.token, { milestones: [] });
    assert(outsiderEdit.status === 403, 'Someone not on the grant cannot change its tracking', outsiderEdit.status);
    const outsiderDoc = await a(`/projects/${seed._id}/documents`, 'POST', outsider.token, { title: 'Fake UC', documentType: 'UTILIZATION_CERTIFICATE', fileUrl: 'https://x.example/uc.pdf', fileName: 'uc.pdf' });
    assert(outsiderDoc.status === 403, 'Someone not on the grant cannot attach documents to it (previously allowed)', outsiderDoc.status);
    const coPiView = await a(`/projects/${spon._id}`, 'GET', coPi.token);
    assert(coPiView.status === 200, 'A verified sponsored project can be viewed', coPiView.status);
    const hodView = await a(`/grants/projects/${seed._id}`, 'GET', hod.token);
    assert(hodView.status === 200 && hodView.data?.data?.reviewer === true, 'The HOD sees the grant as a reviewer', hodView.status);

    const deadlines = await a('/grants/deadlines?within=30', 'GET', facA.token);
    const mine = (deadlines.data?.data ?? []).filter((d: any) => d.projectId === id(seed._id));
    assert(deadlines.status === 200 && mine.length === 3 && mine.filter((d: any) => d.overdue).length === 2, 'Deadlines list the overdue report and instalment and the UC due soon', mine);

    // ================================================================
    console.log('\n--- Consultancy: sanctioned vs actually received ---');
    const conRes = await a('/consultancy', 'POST', facA.token, { organization: `P84 Industries ${stamp}`, projectTitle: `P84 Testing Consultancy ${stamp}`, role: 'Principal Consultant', value: 500000, duration: '6 months', startDate: past(60), status: 'PROPOSED', academicYear: AY });
    const con = conRes.data?.data;
    assert(conRes.status === 201 || conRes.status === 200, 'A consultancy proposal is recorded', conRes.data);
    const earlyReceipt = await a(`/grants/consultancies/${con._id}`, 'PUT', facA.token, { receipts: [{ date: past(5), amount: 100000 }] });
    assert(bad(earlyReceipt), 'Payments cannot be recorded on a consultancy that is only proposed', earlyReceipt.status);
    await inA(() => Consultancy.updateOne({ _id: con._id }, { $set: { status: 'ONGOING' } }));
    const reportTooSoon = await a(`/grants/consultancies/${con._id}`, 'PUT', facA.token, { completionReportUrl: 'https://files.example.org/report.pdf' });
    assert(bad(reportTooSoon), 'The completion report waits until the consultancy is completed', reportTooSoon.status);
    const receipts = await a(`/grants/consultancies/${con._id}`, 'PUT', facA.token, {
      scope: 'Load testing of a structural component',
      clientType: 'INDUSTRY',
      receipts: [
        { date: past(30), amount: 200000, reference: `INV-${stamp}-1` },
        { date: past(3), amount: 50000, reference: `INV-${stamp}-2` },
      ],
    });
    assert(receipts.status === 200 && receipts.data?.data?.receivedAmount === 250000 && receipts.data?.data?.outstanding === 250000, 'Revenue received is the total of payments, kept apart from the sanctioned value', receipts.data?.data);
    const conOutsider = await a(`/grants/consultancies/${con._id}`, 'PUT', outsider.token, { receipts: [] });
    assert(conOutsider.status === 403, 'Only the consultant or a reviewer can record payments', conOutsider.status);
    await inA(() => Consultancy.updateOne({ _id: con._id }, { $set: { verificationStatus: 'VERIFIED' } }));

    const s1 = await summary();
    assert(s1?.seed?.awarded?.count === 1 && s1?.sponsored?.awarded?.count === 1, 'The summary counts seed and sponsored grants separately', { seed: s1?.seed?.awarded, spon: s1?.sponsored?.awarded });
    assert(s1?.seed?.awarded?.sanctioned === 250000 && s1?.seed?.awarded?.released === 150000 && s1?.seed?.awarded?.utilised === 105000.5, 'Seed: sanctioned, released and utilised are kept apart', s1?.seed?.awarded);
    assert(s1?.sponsored?.awarded?.sanctioned === 1500000, 'Sponsored amounts do not mix with seed amounts', s1?.sponsored?.awarded);
    assert(s1?.consultancy?.sanctioned === 500000 && s1?.consultancy?.received === 250000, 'Consultancy: sanctioned and received are shown separately', s1?.consultancy);
    const facSummary = await a(`/grants/summary?academicYear=${AY}`, 'GET', facA.token);
    assert(facSummary.status === 403, 'The funding summary is for reviewers', facSummary.status);

    // A pending proposal shows as a proposal, not an award
    await a('/projects', 'POST', facA.token, { title: `P84 Seed Proposal ${stamp}`, fundingAgency: 'Institution Research Seed Fund', grantCategory: 'SEED', requestedAmount: 80000, academicYear: AY, status: 'SUBMITTED' });
    const s2 = await summary();
    assert(s2?.seed?.proposals?.count === 1 && s2?.seed?.proposals?.requested === 80000 && s2?.seed?.awarded?.count === 1, 'A submitted seed proposal counts as a proposal, not an award', s2?.seed);

    // ================================================================
    console.log('\n--- Prototypes and products ---');
    const protoBody = (extra: Record<string, unknown> = {}) => ({
      title: `P84 Soil Moisture Sensor ${stamp}`,
      projectCode: `SEED-${stamp}`,
      purpose: 'Low-cost soil moisture sensing for small farms',
      team: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'STUDENT', studentId: id(fx.st._id) }],
      fundingNote: 'Seed grant',
      stage: 'LAB_PROTOTYPE',
      academicYear: AY,
      ...extra,
    });
    const noEvidence = await a('/prototypes', 'POST', facA.token, protoBody({ trl: 4 }));
    assert(bad(noEvidence) && /evidence/i.test(noEvidence.data?.message ?? ''), 'A TRL without evidence is refused', noEvidence.data);
    const notOnTeam = await a('/prototypes', 'POST', facA.token, protoBody({ team: [{ kind: 'STUDENT', studentId: id(fx.st._id) }] }));
    assert(bad(notOnTeam) && /team member/i.test(notOnTeam.data?.message ?? ''), 'The person recording it must be on the development team', notOnTeam.data);
    const protoRes = await a('/prototypes', 'POST', facA.token, protoBody({ trl: 4, trlEvidenceUrl: 'https://files.example.org/trl4-validation.pdf' }));
    const proto = protoRes.data?.data;
    assert(protoRes.status === 201 && proto?.teamMix === 'FACULTY_STUDENT' && proto?.team?.[1]?.registerNumber === `P84S${stamp}`, 'A prototype records its faculty and student team', protoRes.data);
    const submitEmpty = await a(`/prototypes/${proto._id}/submit`, 'POST', facA.token);
    assert(bad(submitEmpty), 'A prototype needs at least one document before it is submitted', submitEmpty.status);
    const futureDemo = await a(`/prototypes/${proto._id}`, 'PUT', facA.token, { demonstrations: [{ date: ahead(5), event: 'Expo' }] });
    assert(bad(futureDemo), 'Demonstrations are recorded after they happen', futureDemo.status);
    const upd = await a(`/prototypes/${proto._id}`, 'PUT', facA.token, {
      stage: 'FIELD_TESTED',
      documents: [
        { type: 'TECHNICAL_REPORT', title: 'Technical report', url: 'https://files.example.org/tech.pdf' },
        { type: 'TEST_REPORT', title: 'Field test results', url: 'https://files.example.org/test.pdf' },
      ],
      demonstrations: [{ date: past(4), event: 'District agriculture fair', audience: 'Farmers', outcome: 'Two pilot requests' }],
      awards: [{ title: 'Best Innovation', awardedBy: 'State Innovation Council', date: past(3) }],
    });
    assert(upd.status === 200 && upd.data?.data?.stage === 'FIELD_TESTED' && upd.data?.data?.stageHistory?.length === 2, 'Stage changes are kept as history', upd.data?.data?.stageHistory);
    const outsiderProto = await a(`/prototypes/${proto._id}`, 'GET', outsider.token);
    assert(outsiderProto.status === 403, 'An unverified prototype is private to its team and reviewers', outsiderProto.status);
    const sub = await a(`/prototypes/${proto._id}/submit`, 'POST', facA.token);
    assert(sub.status === 200 && sub.data?.data?.verificationStatus === 'SUBMITTED', 'The prototype is submitted for verification', sub.data);
    const locked = await a(`/prototypes/${proto._id}`, 'PUT', facA.token, { title: 'Changed' });
    assert(bad(locked), 'A submitted prototype is locked for its owner', locked.status);
    const queue = await a('/approvals?recordType=PROTOTYPE&status=PENDING&limit=100', 'GET', hod.token);
    const qItems = queue.data?.data?.items ?? queue.data?.data?.records ?? [];
    const inQueue = qItems.find((r: any) => r.id === id(proto._id));
    assert(queue.status === 200 && !!inQueue && /TRL 4/.test(inQueue.summary), "It appears in the HOD's approval queue", { status: queue.status, found: !!inQueue });
    const det = await a(`/approvals/PROTOTYPE/${proto._id}`, 'GET', hod.token);
    assert(det.status === 200 && (det.data?.data?.record?.documents ?? []).length === 3, 'The review shows its documents and the TRL evidence', (det.data?.data?.record?.documents ?? []).length);
    const selfApprove = await a(`/approvals/PROTOTYPE/${proto._id}/approve`, 'POST', facA.token, { comments: 'self' });
    assert(selfApprove.status === 403, 'Faculty cannot verify their own prototype', selfApprove.status);
    const ok = await a(`/approvals/PROTOTYPE/${proto._id}/approve`, 'POST', hod.token, { comments: 'Field test report checked' });
    assert(ok.status === 200 && (await inA(() => Prototype.findById(proto._id).lean()))?.verificationStatus === 'VERIFIED', 'The HOD verifies the prototype', ok.data);
    const hist = await inA(() => ApprovalHistory.countDocuments({ recordId: proto._id }));
    assert(hist >= 1, 'The decision is kept in the approval history', hist);
    const list = await a('/prototypes', 'GET', facA.token);
    assert(list.status === 200 && list.data?.data?.some((p: any) => p._id === id(proto._id)), 'Faculty see their prototypes', list.status);
    const hodList = await a('/prototypes', 'GET', hod.token);
    assert(hodList.data?.data?.some((p: any) => p._id === id(proto._id)), 'The HOD sees the department’s prototypes', hodList.data?.data?.length);

    // ================================================================
    console.log('\n--- Student projects: research mentoring details ---');
    const spRes = await a('/student-projects', 'POST', facA.token, {
      projectTitle: `P84 Smart Irrigation ${stamp}`,
      projectType: 'CAPSTONE',
      academicYear: AY,
      department: 'Computer Science and Engineering',
      batch: '2029-2033',
      section: 'A',
      teamMembers: [`P84 Student ${stamp}`, `P84 Student Two ${stamp}`],
      registerNumbers: [`P84S${stamp}`, `p84t${stamp}`],
      guide: 'Dr. A. Karthik',
      startDate: past(120),
    });
    const sp = spRes.data?.data;
    assert(spRes.status === 201 || spRes.status === 200, 'A student project is recorded', spRes.data);
    const linkSt = await a(`/student-project-outcomes/${sp._id}/link-students`, 'POST', facA.token);
    assert(linkSt.status === 200 && linkSt.data?.data?.linked === 2, 'Register numbers are matched to the student list (any case)', linkSt.data?.data);
    const futureMeeting = await a(`/student-project-outcomes/${sp._id}`, 'PUT', facA.token, { progressMeetings: [{ date: ahead(2), notes: 'Planned' }] });
    assert(bad(futureMeeting), 'Progress meetings are recorded after they happen', futureMeeting.status);
    const spUpd = await a(`/student-project-outcomes/${sp._id}`, 'PUT', facA.token, {
      category: 'RESEARCH',
      objectives: 'Reduce water use with sensor-driven irrigation',
      progressMeetings: [
        { date: past(60), mode: 'IN_PERSON', notes: 'Agreed the sensor design', attendees: [`P84S${stamp}`], nextSteps: 'Build the prototype' },
        { date: past(10), mode: 'ONLINE', notes: 'Reviewed field data' },
      ],
      assessment: { outcome: 'Working prototype, paper under review', grade: 'A', score: 88, assessedOn: past(2) },
      reportUrl: 'https://files.example.org/sp-report.pdf',
      expos: [{ event: 'Institution Project Expo', date: past(8), level: 'INSTITUTION', result: 'First prize' }],
      awards: [{ title: 'Best Capstone', awardedBy: 'Department of CSE', date: past(7) }],
    });
    const spd = spUpd.data?.data;
    assert(spUpd.status === 200 && spd?.category === 'RESEARCH' && spd?.progressMeetings?.length === 2 && spd?.expos?.[0]?.result === 'First prize', 'Objectives, progress meetings, assessment, expos and awards are kept', spd);
    const spOutsider = await a(`/student-project-outcomes/${sp._id}`, 'PUT', outsider.token, { objectives: 'x' });
    assert(spOutsider.status === 403, 'Only the guide, HOD or leadership can update it', spOutsider.status);
    await a(`/approvals/STUDENT_PROJECT/${sp._id}/approve`, 'POST', hod.token, { comments: 'ok' });

    // ================================================================
    console.log('\n--- Acceptance check 3: one seed grant, all its outcomes ---');
    const pubRes = await a('/publications', 'POST', facA.token, {
      title: `P84 Sensor-Driven Irrigation ${stamp}`,
      publicationType: 'JOURNAL',
      journalOrConference: 'P84 Journal of Agritech',
      publicationDate: '2032-09-01',
      academicYear: AY,
      doi: `10.5555/p84.${stamp}`,
      authors: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'FACULTY', facultyId: id(fx.coPi.f._id) }, { kind: 'STUDENT', studentId: id(fx.st._id) }],
    });
    const claimA = pubRes.data?.data;
    const canonId = claimA?.sharedRecord?.canonicalId ?? claimA?.canonicalId;
    const claimC = (await a('/publications', 'POST', coPi.token, { title: `P84 Sensor-Driven Irrigation ${stamp}`, publicationType: 'JOURNAL', journalOrConference: 'P84 Journal of Agritech', publicationDate: '2032-09-01', academicYear: AY, doi: `10.5555/p84.${stamp}` })).data?.data;
    assert(!!canonId && claimC?.sharedRecord?.canonicalId === canonId, 'Two investigators share one paper record', { canonId, c: claimC?.sharedRecord });
    const patRes = await a('/patents', 'POST', facA.token, { title: `P84 Irrigation Controller ${stamp}`, applicationNumber: `2032 41 0${stamp}`, filingDate: '2032-08-01', jurisdiction: 'Indian', academicYear: AY, inventorLinks: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'FACULTY', facultyId: id(fx.coPi.f._id) }] });
    const patC = await a('/patents', 'POST', coPi.token, { title: `P84 Irrigation Controller ${stamp}`, applicationNumber: `2032-41-0${stamp}`, filingDate: '2032-08-01', jurisdiction: 'Indian', academicYear: AY, inventorLinks: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'FACULTY', facultyId: id(fx.coPi.f._id) }] });
    const award = await a('/dossier/achievements', 'POST', facA.token, { category: 'AWARD', title: `P84 Innovation Award ${stamp}`, body: 'State Innovation Council', date: past(3) });
    assert(patRes.status === 201 && patC.status === 201 && (award.status === 201 || award.status === 200), 'A patent (recorded by both inventors) and an award are recorded', { p: patRes.status, c: patC.status, a: award.status });

    const L = (outcomeKind: string, outcomeId: unknown, token = facA.token, sourceKind = 'PROJECT', sourceId: unknown = seed._id) => a('/research-links', 'POST', token, { sourceKind, sourceId: id(sourceId), outcomeKind, outcomeId: id(outcomeId) });
    const linkPub = await L('PUBLICATION', canonId);
    assert(linkPub.status === 201 && linkPub.data?.data?.outcome?.title === `P84 Sensor-Driven Irrigation ${stamp}`, 'The paper is linked to the seed grant', linkPub.data);
    const linkPat1 = await L('PATENT', patRes.data?.data?._id);
    const linkPat2 = await L('PATENT', patC.data?.data?._id, coPi.token);
    const linkProto = await L('PROTOTYPE', proto._id);
    const linkSp = await L('STUDENT_PROJECT', sp._id);
    const linkAward = await L('ACHIEVEMENT', award.data?.data?._id);
    assert([linkPat1, linkPat2, linkProto, linkSp, linkAward].every((r) => r.status === 201), 'The patent, prototype, student project and award are linked', [linkPat1, linkPat2, linkProto, linkSp, linkAward].map((r) => r.status));
    const dupLink = await L('PROTOTYPE', proto._id);
    assert(dupLink.status === 409, 'The same outcome cannot be linked twice', dupLink.status);
    const selfLink = await L('PROJECT', seed._id);
    assert(bad(selfLink), 'A record cannot be linked to itself', selfLink.status);
    const protoToSp = await L('STUDENT_PROJECT', sp._id, facA.token, 'PROTOTYPE', proto._id);
    const backLink = await L('PROTOTYPE', proto._id, facA.token, 'STUDENT_PROJECT', sp._id);
    assert(protoToSp.status === 201 && bad(backLink), 'A prototype can link to a student project, but not back the other way too', { a: protoToSp.status, b: backLink.status });
    const stranger = await L('PROTOTYPE', proto._id, outsider.token);
    assert(stranger.status === 403, 'Someone not on the grant cannot link outcomes to it', stranger.status);
    const notMine = await L('PATENT', patRes.data?.data?._id, outsider.token, 'PROTOTYPE', proto._id);
    assert(notMine.status === 403, 'Someone cannot attach an outcome they are not part of', notMine.status);
    const hodWrongDept = await call('testa', '/research-links', 'POST', outsider.token, { sourceKind: 'PROJECT', sourceId: id(spon._id), outcomeKind: 'ACHIEVEMENT', outcomeId: id(award.data?.data?._id) });
    assert(hodWrongDept.status === 403, 'Another department’s faculty cannot link to the grant either', hodWrongDept.status);

    const out = await a(`/research-links/PROJECT/${seed._id}`, 'GET', facA.token);
    const o = out.data?.data;
    const kinds = (o?.outcomes ?? []).map((x: any) => x.kind).sort();
    assert(out.status === 200 && kinds.join() === 'ACHIEVEMENT,PATENT,PATENT,PROTOTYPE,PUBLICATION,STUDENT_PROJECT', 'The grant lists all its outcomes', kinds);
    assert(o?.summary?.total === 5 && o?.summary?.byKind?.PATENT?.total === 1 && o?.summary?.byKind?.PUBLICATION?.total === 1, 'The same patent recorded by two inventors counts once; five outcomes in all', o?.summary);
    assert(o?.canEdit === true, 'The PI can manage the links', o?.canEdit);
    const fundedBy = await a(`/research-links/PUBLICATION/${canonId}`, 'GET', coPi.token);
    assert(fundedBy.status === 200 && fundedBy.data?.data?.sources?.[0]?.id === id(seed._id) && /Seed grant/.test(fundedBy.data?.data?.sources?.[0]?.subtitle ?? ''), 'The paper shows it was funded by the seed grant', fundedBy.data?.data?.sources);
    const protoLinks = (await a(`/research-links/PROTOTYPE/${proto._id}`, 'GET', facA.token)).data?.data;
    assert(protoLinks?.sources?.length === 1 && protoLinks?.outcomes?.[0]?.kind === 'STUDENT_PROJECT', 'The prototype shows its grant and the student project it is linked to', protoLinks);
    const verifiedPublic = await a(`/research-links/PROTOTYPE/${proto._id}`, 'GET', outsider.token);
    assert(verifiedPublic.status === 200 && verifiedPublic.data?.data?.canEdit === false, 'A verified prototype’s links are visible to colleagues, read-only', verifiedPublic.status);
    const s3 = await summary();
    assert(s3?.seed?.grantsWithOutcomes === 1 && s3?.seed?.outcomes?.PUBLICATION === 1 && s3?.seed?.outcomes?.PROTOTYPE === 1 && s3?.sponsored?.grantsWithOutcomes === 0, 'The summary counts outcomes of seed grants apart from sponsored', { seed: s3?.seed?.outcomes, n: s3?.seed?.grantsWithOutcomes });
    const cands = await a(`/research-links/candidates?kind=PROTOTYPE&q=Soil`, 'GET', facA.token);
    assert(cands.status === 200 && cands.data?.data?.some((c: any) => c.id === id(proto._id)), 'Link candidates search the user’s own records', cands.data?.data?.length);
    const outsiderCands = await a(`/research-links/candidates?kind=PROTOTYPE&q=Soil`, 'GET', outsider.token);
    assert(!(outsiderCands.data?.data ?? []).some((c: any) => c.id === id(proto._id)), 'Other people’s records are not offered as candidates', outsiderCands.data?.data?.length);

    console.log('\n--- Links follow merges, removals and deletions ---');
    const unlinkStranger = await a(`/research-links/${linkAward.data?.data?._id}`, 'DELETE', outsider.token);
    assert(unlinkStranger.status === 403, 'Someone not on the grant cannot remove a link', unlinkStranger.status);
    const unlink = await a(`/research-links/${linkAward.data?.data?._id}`, 'DELETE', coPi.token);
    assert(unlink.status === 200, 'A co-investigator can remove a link', unlink.status);
    const audits = await inA(() => AuditLog.countDocuments({ action: { $in: ['RESEARCH_OUTCOME_LINKED', 'RESEARCH_OUTCOME_UNLINKED'] }, resourceId: { $in: [id(linkPub.data?.data?._id), id(linkAward.data?.data?._id)] } }));
    assert(audits === 3, 'Linking and unlinking are audited', audits);
    // A draft prototype linked then deleted takes its links with it
    const draftProto = (await a('/prototypes', 'POST', facA.token, protoBody({ title: `P84 Draft Prototype ${stamp}`, stage: 'CONCEPT' }))).data?.data;
    await L('PROTOTYPE', draftProto._id);
    const del = await a(`/prototypes/${draftProto._id}`, 'DELETE', facA.token);
    const left = await inA(() => ResearchLink.countDocuments({ outcomeId: draftProto._id }));
    assert(del.status === 200 && left === 0, 'Deleting a prototype removes its links', { del: del.status, left });
    const verifiedDel = await a(`/prototypes/${proto._id}`, 'DELETE', facA.token);
    assert(verifiedDel.status === 403, 'A verified prototype cannot be deleted by its owner', verifiedDel.status);

    console.log('\n--- Tenant isolation ---');
    const otherAdmin = await tokenIn(B, { email: 'admin@college.edu' });
    const otherTenant = await call('testb', `/research-links/PROJECT/${seed._id}`, 'GET', otherAdmin.token);
    assert(otherTenant.status === 404, 'Another institution cannot see this grant’s outcomes', otherTenant.status);
    const otherProto = await call('testb', `/prototypes/${proto._id}`, 'GET', otherAdmin.token);
    assert(otherProto.status === 404, 'Another institution cannot see the prototype', otherProto.status);
    const otherSummary = (await call('testb', `/grants/summary?academicYear=${AY}`, 'GET', otherAdmin.token)).data?.data;
    assert(otherSummary?.seed?.awarded?.count === 0 && otherSummary?.consultancy?.awarded === 0, 'Another institution’s funding summary is unaffected', otherSummary?.seed);
  } finally {
    await inA(async () => {
      const facIds = [fx.facA._id, ...created.faculty];
      const projects = await Project.find({ academicYear: AY, facultyId: { $in: facIds } }).select('_id').lean();
      const protos = await Prototype.find({ title: { $regex: stamp } }).select('_id').lean();
      const sps = await StudentProject.find({ projectTitle: { $regex: stamp } }).select('_id').lean();
      const pubs = await Publication.find({ title: { $regex: stamp } }).select('_id canonicalId').lean();
      const cons = await Consultancy.find({ projectTitle: { $regex: stamp } }).select('_id').lean();
      const ids = [...projects, ...protos, ...sps, ...pubs, ...cons].map((x) => x._id);
      await ResearchLink.deleteMany({ $or: [{ sourceId: { $in: ids } }, { createdBy: { $in: [fx.facAUser._id, ...created.users] } }] });
      await ApprovalHistory.deleteMany({ recordId: { $in: ids } });
      await Project.deleteMany({ _id: { $in: projects.map((p) => p._id) } });
      await Prototype.deleteMany({ _id: { $in: protos.map((p) => p._id) } });
      await StudentProject.deleteMany({ _id: { $in: sps.map((p) => p._id) } });
      await Consultancy.deleteMany({ _id: { $in: cons.map((p) => p._id) } });
      await Publication.deleteMany({ _id: { $in: pubs.map((p) => p._id) } });
      await CanonicalPublication.deleteMany({ $or: [{ _id: { $in: pubs.map((p) => p.canonicalId).filter(Boolean) } }, { title: { $regex: stamp } }] });
      await Patent.deleteMany({ academicYear: AY, facultyId: { $in: facIds } });
      await FacultyAchievement.deleteMany({ title: { $regex: stamp } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
      await Student.deleteMany({ _id: { $in: created.students } });
      await Program.deleteMany({ _id: { $in: created.programs } });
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
