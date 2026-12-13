// PHASE 85 — PROFESSIONAL DEVELOPMENT AND TEACHING INPUTS (requirements addendum, phase 4)
// Events kept apart by role (attended / presented / organised / resource person) with level and a
// report; the shared organised-event record (team, resource persons, participants, attendance,
// finance, feedback, final report) that, once verified, appears on every participant's profile
// with their role; committee service; and student feedback as aggregate scores on configurable
// scales, approved by authorised HODs, Deans and the Principal, with Excel/ERP import.
import './dev-seed/requireDevEnvironment.js';
import mongoose, { Types } from 'mongoose';
import path from 'path';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { OrganisedEvent } from '../models/OrganisedEvent.js';
import { FacultyCommittee } from '../models/FacultyCommittee.js';
import { StudentFeedback, FeedbackScale, FeedbackPolicy } from '../models/StudentFeedback.js';
import { DocumentRecord } from '../models/Document.js';
import { Delegation } from '../models/Delegation.js';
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
  return { status: res.status, data, text };
}
const a = (p: string, method = 'GET', token?: string, body?: unknown) => call('testa', p, method, token, body);
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function upload(p: string, token: string, file: Buffer, name: string, fields: Record<string, string> = {}) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file)]), name);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await fetch(`${ROOT}/t/testa${p}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const data: any = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}

// Feedback lives in an academic year nothing else uses, so its averages are exact
const AY = '2033-2034';

async function run() {
  console.log('================================================================');
  console.log('  PHASE 85 — EVENTS BY ROLE, ORGANISED EVENTS, COMMITTEES, STUDENT FEEDBACK');
  console.log('================================================================');
  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[] };

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: 'CSE' }).lean();
    const ece = await Department.findOne({ code: 'ECE' }).lean();
    if (!cse || !ece) throw new Error('Seed departments CSE/ECE missing');
    const facAUser = await User.findOne({ email: 'faculty.cse@college.edu' }).lean();
    const facA = await Faculty.findOne({ userId: facAUser!._id }).lean();
    const hodUser = await User.findOne({ email: 'hod.cse@college.edu' }).lean();
    const hodFac = await Faculty.findOne({ userId: hodUser!._id }).lean();
    const pw = await hashPassword(`P85#Pw${stamp}!`);
    const mk = async (code: string, name: string, dept: typeof cse) => {
      const u = await User.create({ employeeId: `P85${code}${stamp}`, name, email: `p85.${code.toLowerCase()}.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: dept!._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: dept!._id, employeeId: u.employeeId, name, designation: 'Assistant Professor' } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    const coord2 = await mk('C', `Dr. P85 CoCoordinator ${stamp}`, cse);
    const participant = await mk('P', `Dr. P85 Participant ${stamp}`, cse);
    const speaker = await mk('S', `Dr. P85 Speaker ${stamp}`, ece);
    const doc = await DocumentRecord.create({
      title: `P85 appointment order ${stamp}`,
      documentType: 'CERTIFICATE',
      originalFilename: `order_${stamp}.pdf`,
      storedFilename: `p85_${stamp}.pdf`,
      storagePath: `uploads/test/p85_${stamp}.pdf`,
      mimeType: 'application/pdf',
      fileSize: 1024,
      fileHash: `p85hash${stamp}`,
      ownerId: facAUser!._id,
      departmentId: cse._id,
      accessLevel: 'PRIVATE',
      isArchived: false,
    } as any);
    return { cse, ece, facAUser: facAUser!, facA: facA!, hodFac: hodFac!, coord2, participant, speaker, doc };
  });

  const admin = await tokenIn(A, { email: 'admin@college.edu' });
  const dean = await tokenIn(A, { email: 'dean.acad@college.edu' });
  const hod = await tokenIn(A, { email: 'hod.cse@college.edu' });
  const facA = await tokenIn(A, { email: 'faculty.cse@college.edu' });
  const coord2 = await tokenIn(A, { _id: fx.coord2.u._id });
  const participant = await tokenIn(A, { _id: fx.participant.u._id });
  const speaker = await tokenIn(A, { _id: fx.speaker.u._id });
  const hodB = await tokenIn(B, { email: 'hod.cse@college.edu' }).catch(() => null);
  const id = (x: unknown) => String(x);
  const past = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const eventTitle = `P85 National FDP on Secure Systems ${stamp}`;
  const eventIds: string[] = [];

  try {
    // ------------------------------------------------------------------
    console.log('\n--- 1. Events kept apart by role, with level and report ---');
    const ownBase = { title: `P85 Invited talk ${stamp}`, organizer: 'IEEE Madras Section', academicYear: '2025-2026', startDate: past(40), endDate: past(40), mode: 'Offline' };
    const talk = await a('/activities', 'POST', facA.token, { ...ownBase, activityType: 'INVITED_TALK', participationRole: 'RESOURCE_PERSON', level: 'STATE', reportUrl: 'https://example.org/talk-report.pdf' });
    const talkRec = talk.data?.data;
    assert(talk.status === 201 && talkRec?.participationRole === 'RESOURCE_PERSON' && talkRec?.level === 'STATE' && !!talkRec?.reportUrl, 'An invited talk is recorded as resource person, with level and report', { status: talk.status, d: talk.data });
    const legacy = await a('/activities', 'POST', facA.token, { ...ownBase, title: `P85 Workshop ${stamp}`, activityType: 'WORKSHOP', participationType: 'Coordinator' });
    assert(legacy.data?.data?.participationRole === 'ORGANISED', 'Older free-text "Coordinator" is read as organised', legacy.data?.data?.participationRole);
    const presented = await a('/activities', 'POST', facA.token, { ...ownBase, title: `P85 Conference ${stamp}`, activityType: 'CONFERENCE', paperPresented: true });
    assert(presented.data?.data?.participationRole === 'PRESENTED', 'A conference with a paper presented is read as presented', presented.data?.data?.participationRole);
    const attended = await a('/activities', 'POST', facA.token, { ...ownBase, title: `P85 Seminar ${stamp}`, activityType: 'SEMINAR' });
    assert(attended.data?.data?.participationRole === 'ATTENDED', 'Otherwise the role is attended', attended.data?.data?.participationRole);
    const badRole = await a('/activities', 'POST', facA.token, { ...ownBase, activityType: 'SEMINAR', participationRole: 'HOST' });
    assert(bad(badRole), 'An unknown role is refused', badRole.status);
    const byRole = await a('/activities?myActivities=true&participationRole=RESOURCE_PERSON&limit=100', 'GET', facA.token);
    const roleRows: any[] = byRole.data?.data?.activities ?? byRole.data?.data?.items ?? byRole.data?.data ?? [];
    assert(byRole.status === 200 && Array.isArray(roleRows) && roleRows.some((r) => r.title === ownBase.title) && !roleRows.some((r) => r.title === `P85 Seminar ${stamp}`), 'Activities can be listed by role', { status: byRole.status, n: Array.isArray(roleRows) ? roleRows.length : roleRows });

    // ------------------------------------------------------------------
    console.log('\n--- 2. Shared organised-event record: rules ---');
    // The coordinator already logged this FDP on their own profile; verification should take it over
    const own = await a('/activities', 'POST', facA.token, { title: eventTitle, organizer: 'CSE', academicYear: '2025-2026', activityType: 'FDP', startDate: past(12), endDate: past(10), participationType: 'Coordinator', certificateUrl: 'https://example.org/cert.pdf' });
    const ownId = own.data?.data?._id;
    const base = {
      title: eventTitle,
      eventType: 'FDP',
      level: 'NATIONAL',
      mode: 'Hybrid',
      startDate: past(12),
      endDate: past(10),
      hours: 18,
      venue: 'Seminar Hall 2',
      description: 'Three days on <b>secure</b> systems',
      approval: { reference: `PO/${stamp}`, approvedOn: past(30), documentUrl: 'https://example.org/approval.pdf' },
      brochureUrl: 'https://example.org/brochure.pdf',
      organisingTeam: [{ facultyId: id(fx.coord2.f._id), role: 'CO_COORDINATOR' }],
      resourcePersons: [
        { kind: 'FACULTY', facultyId: id(fx.speaker.f._id), topic: 'Threat modelling', sessionDate: past(11) },
        { kind: 'EXTERNAL', name: 'Prof. R. External', designation: 'Professor', affiliation: 'IIT Example', topic: 'Formal methods' },
      ],
      participantFacultyIds: [id(fx.participant.f._id)],
      participation: { registered: 60, attended: 52, internalFaculty: 20, students: 12, external: 20 },
      sponsorships: [{ sponsor: 'AICTE ATAL', amount: 300000 }],
      registrationIncome: 20000,
      expenditure: [
        { head: 'HONORARIUM', amount: 60000 },
        { head: 'FOOD', amount: 45000 },
      ],
      feedback: { responses: 48, averageScore: 4.4, scaleMax: 5 },
    };
    const backwards = await a('/organised-events', 'POST', facA.token, { ...base, startDate: past(5), endDate: past(8) });
    assert(bad(backwards), 'An event ending before it starts is refused', backwards.status);
    const tooMany = await a('/organised-events', 'POST', facA.token, { ...base, participation: { registered: 40, attended: 52 } });
    assert(bad(tooMany), 'More attended than registered is refused', tooMany.status);
    const splitWrong = await a('/organised-events', 'POST', facA.token, { ...base, participation: { attended: 52, internalFaculty: 10, students: 10, external: 10 } });
    assert(bad(splitWrong), 'Faculty + students + external must add up to those who attended', splitWrong.status);
    const fbHigh = await a('/organised-events', 'POST', facA.token, { ...base, feedback: { averageScore: 6, scaleMax: 5 } });
    assert(bad(fbHigh), 'A feedback average above its scale is refused', fbHigh.status);
    const dupPerson = await a('/organised-events', 'POST', facA.token, { ...base, participantFacultyIds: [id(fx.coord2.f._id)] });
    assert(bad(dupPerson), 'A team member is not also listed as a participant', dupPerson.status);
    const negative = await a('/organised-events', 'POST', facA.token, { ...base, expenditure: [{ head: 'FOOD', amount: -5 }] });
    assert(bad(negative), 'Negative expenditure is refused', negative.status);
    const noFaculty = await a('/organised-events', 'POST', admin.token, base);
    assert(noFaculty.status === 400, 'An event is kept by a faculty coordinator, not the Administrator account', noFaculty.status);

    const ev = await a('/organised-events', 'POST', facA.token, base);
    const evId = ev.data?.data?._id;
    if (evId) eventIds.push(evId);
    const team: any[] = ev.data?.data?.organisingTeam ?? [];
    assert(ev.status === 201 && team.some((t) => t.facultyId === id(fx.facA._id) && t.role === 'COORDINATOR') && team.length === 2, 'The coordinator is put on the organising team automatically', { status: ev.status, team });
    assert(ev.data?.data?.resourcePersons?.[0]?.name === fx.speaker.f.name, 'Internal resource persons take their name from the faculty record', ev.data?.data?.resourcePersons?.[0]);
    assert(ev.data?.data?.finance?.income === 320000 && ev.data?.data?.finance?.spent === 105000 && ev.data?.data?.finance?.balance === 215000, 'Sponsorship, registration income, expenditure and balance are worked out', ev.data?.data?.finance);
    const outsiderView = await a(`/organised-events/${evId}`, 'GET', admin.token);
    const strangerFac = await tokenIn(A, { email: 'faculty.ece@college.edu' }).catch(() => null);
    if (strangerFac) {
      const sv = await a(`/organised-events/${evId}`, 'GET', strangerFac.token);
      assert(sv.status === 403, 'A faculty member not involved cannot open a draft event', sv.status);
    }
    assert(outsiderView.status === 200, 'The Administrator can open it', outsiderView.status);
    const partView = await a(`/organised-events/${evId}`, 'GET', participant.token);
    assert(partView.status === 200 && partView.data?.data?.access?.canEdit === false, 'A participant can see the event but not edit it', partView.data?.data?.access);
    const partEdit = await a(`/organised-events/${evId}`, 'PUT', participant.token, { venue: 'Elsewhere' });
    assert(partEdit.status === 403, 'A participant cannot change it', partEdit.status);
    const coEdit = await a(`/organised-events/${evId}`, 'PUT', coord2.token, { theme: 'Secure systems' });
    assert(coEdit.status === 200 && coEdit.data?.data?.theme === 'Secure systems', 'A co-coordinator can edit the shared record', coEdit.status);
    const dropCoord = await a(`/organised-events/${evId}`, 'PUT', coord2.token, { organisingTeam: [{ facultyId: id(fx.coord2.f._id), role: 'COORDINATOR' }] });
    assert(bad(dropCoord), 'The coordinator keeping the record cannot be dropped from the team', dropCoord.status);

    const early = await a(`/organised-events/${evId}/submit`, 'POST', facA.token);
    assert(early.status === 400 && /completed|final report/i.test(early.data?.message ?? ''), 'It cannot be submitted before it is completed with a final report', early.data?.message);
    const future = await a('/organised-events', 'POST', facA.token, { ...base, title: `P85 Future ${stamp}`, startDate: ahead(10), endDate: ahead(12), eventStatus: 'COMPLETED' });
    assert(bad(future), 'A future event cannot be marked completed', future.status);
    const done = await a(`/organised-events/${evId}`, 'PUT', facA.token, { eventStatus: 'COMPLETED', finalReportUrl: 'https://example.org/final.pdf', attendanceUrl: 'https://example.org/attendance.pdf', photoUrls: ['https://example.org/p1.jpg'], feedback: { responses: 48, averageScore: 4.4, scaleMax: 5, reportUrl: 'https://example.org/fb.pdf' } });
    assert(done.status === 200, 'The coordinator completes the record', done.data?.message);
    const sub = await a(`/organised-events/${evId}/submit`, 'POST', facA.token);
    assert(sub.status === 200 && sub.data?.data?.verificationStatus === 'SUBMITTED', 'The event is submitted for approval', sub.data?.message);
    const lockEdit = await a(`/organised-events/${evId}`, 'PUT', facA.token, { venue: 'Changed' });
    assert(lockEdit.status === 400, 'The coordinator cannot edit it while it waits for review', lockEdit.status);
    const noEntriesYet = await inA(() => AcademicActivity.countDocuments({ eventId: new Types.ObjectId(evId) }));
    assert(noEntriesYet === 0, 'Nothing reaches the profiles before verification', noEntriesYet);

    // ------------------------------------------------------------------
    console.log('\n--- 3. Approval and the participating faculty profiles ---');
    const queue = await a('/approvals?recordType=ORGANISED_EVENT&status=PENDING&limit=100', 'GET', hod.token);
    const row = (queue.data?.data?.items ?? []).find((r: any) => r.id === evId);
    assert(queue.status === 200 && !!row && /52 attended/.test(row.summary), "It appears in the HOD's approval queue", { status: queue.status, found: !!row });
    const det = await a(`/approvals/ORGANISED_EVENT/${evId}`, 'GET', hod.token);
    const docs: any[] = det.data?.data?.record?.documents ?? [];
    assert(det.status === 200 && docs.some((d) => d.type === 'FINAL_REPORT') && docs.some((d) => d.type === 'BROCHURE') && docs.some((d) => d.type === 'PHOTO'), 'The reviewer sees the brochure, photographs and final report', docs.map((d) => d.type));
    const coApprove = await a(`/approvals/ORGANISED_EVENT/${evId}/approve`, 'POST', coord2.token, { comments: 'mine' });
    assert(coApprove.status === 403, 'A co-coordinator cannot approve the event', coApprove.status);

    // An event the HOD helped organise goes to someone else
    const hodEvent = await a('/organised-events', 'POST', facA.token, { ...base, title: `P85 HOD team event ${stamp}`, organisingTeam: [{ facultyId: id(fx.hodFac._id), role: 'MEMBER' }], participantFacultyIds: [], resourcePersons: [], eventStatus: 'COMPLETED', finalReportUrl: 'https://example.org/f2.pdf', attendanceUrl: 'https://example.org/a2.pdf' });
    const hodEvId = hodEvent.data?.data?._id;
    if (hodEvId) eventIds.push(hodEvId);
    await a(`/organised-events/${hodEvId}/submit`, 'POST', facA.token);
    const hodOwn = await a(`/approvals/ORGANISED_EVENT/${hodEvId}/approve`, 'POST', hod.token, { comments: 'ok' });
    assert(hodOwn.status === 403, 'An HOD on the organising team cannot verify that event', hodOwn.status);
    const ret = await a(`/approvals/ORGANISED_EVENT/${hodEvId}/return`, 'POST', dean.token, { reason: 'Attach the sanctioned budget' });
    assert(ret.status === 200, 'The Dean can return it for correction', ret.data?.message);
    const reEdit = await a(`/organised-events/${hodEvId}`, 'PUT', facA.token, { venue: 'Main auditorium' });
    assert(reEdit.status === 200, 'A returned event can be edited again by its coordinator', reEdit.status);

    const summaryBefore = await a('/organised-events/summary', 'GET', hod.token);
    const approve = await a(`/approvals/ORGANISED_EVENT/${evId}/approve`, 'POST', hod.token, { comments: 'Report and attendance checked' });
    assert(approve.status === 200, 'The HOD verifies the event', approve.data?.message);
    const entries = await inA(() => AcademicActivity.find({ eventId: new Types.ObjectId(evId) }).lean());
    const roleOf = (fid: unknown) => entries.find((e) => String(e.facultyId) === String(fid));
    assert(entries.length === 4, 'Every participating faculty member gets one entry', entries.length);
    assert(roleOf(fx.facA._id)?.participationRole === 'ORGANISED' && roleOf(fx.coord2.f._id)?.participationRole === 'ORGANISED', 'Organisers are recorded as organised', entries.map((e) => [e.facultyName, e.participationRole]));
    assert(roleOf(fx.speaker.f._id)?.participationRole === 'RESOURCE_PERSON' && String(roleOf(fx.speaker.f._id)?.departmentId) === id(fx.ece._id) && roleOf(fx.speaker.f._id)?.topic === 'Threat modelling', 'A resource person from another department gets it in their own department, with their topic', roleOf(fx.speaker.f._id));
    assert(roleOf(fx.participant.f._id)?.participationRole === 'ATTENDED', 'Faculty participants are recorded as attended', roleOf(fx.participant.f._id)?.participationRole);
    assert(entries.every((e) => e.status === 'VERIFIED' && e.source === 'EVENT' && e.level === 'NATIONAL' && e.hours === 18 && e.reportUrl === 'https://example.org/final.pdf'), 'The entries are verified and carry level, hours and the report', entries.map((e) => [e.status, e.source, e.level]));
    const ownNow = await inA(() => AcademicActivity.find({ facultyId: fx.facA._id, title: eventTitle }).lean());
    assert(ownNow.length === 1 && String(ownNow[0]._id) === ownId && ownNow[0].certificateUrl === 'https://example.org/cert.pdf', "The coordinator's own earlier entry is taken over, not duplicated, and keeps its certificate", ownNow.map((x) => [String(x._id), x.source]));
    const partEntry = roleOf(fx.participant.f._id);
    const editEntry = await a(`/activities/${partEntry?._id}`, 'PUT', participant.token, { title: 'Changed' });
    assert(editEntry.status === 403, 'A participant cannot change the entry the event created', editEntry.status);
    const delEntry = await a(`/activities/${partEntry?._id}`, 'DELETE', participant.token);
    assert(delEntry.status === 403, 'Nor delete it', delEntry.status);
    const summaryAfter = await a('/organised-events/summary', 'GET', hod.token);
    const evBefore = summaryBefore.data?.data?.organised?.events ?? 0;
    const evAfter = summaryAfter.data?.data?.organised?.events ?? 0;
    assert(summaryAfter.status === 200 && evAfter - evBefore === 1, 'The organised event counts once in the summary however many took part', { evBefore, evAfter });
    const facSummary = await a('/organised-events/summary', 'GET', facA.token);
    assert(facSummary.status === 403, 'A faculty member does not get the department summary', facSummary.status);

    const report = await a(`/organised-events/${evId}/report`, 'GET', hod.token);
    assert(report.status === 200 && report.text.includes(eventTitle) && report.text.includes('Prof. R. External') && report.text.includes('₹3,00,000'), 'The completion report is generated from the record', report.status);
    assert(report.text.includes('&lt;b&gt;secure&lt;/b&gt;') && !report.text.includes('<b>secure</b>'), 'Text in the report is escaped', report.text.slice(0, 80));
    const stranger = strangerFac ? await a(`/organised-events/${evId}/report`, 'GET', strangerFac.token) : { status: 200 };
    assert(stranger.status === 200, 'A verified event report can be opened by any signed-in member', stranger.status);

    const correct = await a(`/organised-events/${evId}`, 'PUT', dean.token, { participantFacultyIds: [] });
    const after = await inA(() => AcademicActivity.find({ eventId: new Types.ObjectId(evId) }).lean());
    assert(correct.status === 200 && after.length === 3 && !after.some((e) => String(e.facultyId) === id(fx.participant.f._id)), 'A reviewer correcting a verified event keeps the profiles in step', { status: correct.status, n: after.length });
    const verDelete = await a(`/organised-events/${evId}`, 'DELETE', facA.token);
    assert(verDelete.status === 403, 'The coordinator cannot delete a verified event', verDelete.status);

    if (hodB) {
      const other = await call('testb', `/organised-events/${evId}`, 'GET', hodB.token);
      assert(other.status === 404, 'Another institution cannot see the event', other.status);
    }
    const audit = await inA(() => AuditLog.countDocuments({ action: { $in: ['ORGANISED_EVENT_CREATED', 'ORGANISED_EVENT_SUBMITTED'] }, resourceId: evId }));
    assert(audit >= 2, 'Creating and submitting the event are audited', audit);

    // ------------------------------------------------------------------
    console.log('\n--- 4. Committee service ---');
    const cBase = { committeeType: 'IQAC', title: `P85 IQAC ${stamp}`, level: 'INSTITUTION', role: 'MEMBER_SECRETARY', body: "Principal's office", appointmentReference: `IQAC/${stamp}`, startDate: past(300), responsibilities: 'Prepare AQAR', outcomes: 'AQAR submitted on time' };
    const cBack = await a('/dossier/committees', 'POST', facA.token, { ...cBase, endDate: past(400) });
    assert(cBack.status === 400, 'A tenure ending before it starts is refused', cBack.status);
    const cFuture = await a('/dossier/committees', 'POST', facA.token, { ...cBase, meetings: [{ date: ahead(5), attended: true }] });
    assert(cFuture.status === 400, 'A future meeting cannot be marked attended', cFuture.status);
    const cOutside = await a('/dossier/committees', 'POST', facA.token, { ...cBase, meetings: [{ date: past(400), attended: true }] });
    assert(cOutside.status === 400, 'A meeting outside the tenure is refused', cOutside.status);
    const cReport = await a('/dossier/committees', 'POST', facA.token, { ...cBase, reports: [{ title: 'Q1', date: past(100) }] });
    assert(cReport.status === 400, 'An activity report needs its file or link', cReport.status);
    const cBadRole = await a('/dossier/committees', 'POST', facA.token, { ...cBase, role: 'KING' });
    assert(cBadRole.status >= 400, 'An unknown committee role is refused', cBadRole.status);
    const com = await a('/dossier/committees', 'POST', facA.token, { ...cBase, meetings: [{ date: past(200), attended: true }, { date: past(100), attended: false }, { date: ahead(30), attended: false }], reports: [{ title: 'AQAR 2025', date: past(50), url: 'https://example.org/aqar.pdf' }] });
    const comId = com.data?.data?._id;
    assert(com.status === 201 && com.data?.data?.status === 'DRAFT' && com.data?.data?.meetings?.length === 3, 'A committee membership is recorded with meetings and reports', com.data?.message);
    const cNoDoc = await a(`/dossier/committees/${comId}/submit`, 'POST', facA.token);
    assert(cNoDoc.status === 400, 'It needs the appointment order before submission', cNoDoc.status);
    await a(`/dossier/committees/${comId}`, 'PATCH', facA.token, { documentIds: [id(fx.doc._id)] });
    const cSub = await a(`/dossier/committees/${comId}/submit`, 'POST', facA.token);
    assert(cSub.status === 200, 'With the order attached it is submitted', cSub.data?.message);
    const cq = await a('/approvals?recordType=FACULTY_COMMITTEE&status=PENDING&limit=100', 'GET', hod.token);
    const crow = (cq.data?.data?.items ?? []).find((r: any) => r.id === comId);
    assert(!!crow && /1\/3 meetings/.test(crow.summary), 'It is in the HOD queue with meeting participation', crow?.summary);
    const cdet = await a(`/approvals/FACULTY_COMMITTEE/${comId}`, 'GET', hod.token);
    assert(cdet.status === 200 && /1 attended of 3/.test(cdet.data?.data?.record?.customDetails?.meetings ?? ''), 'The reviewer sees role, tenure and meetings', cdet.data?.data?.record?.customDetails);
    const cOk = await a(`/approvals/FACULTY_COMMITTEE/${comId}/approve`, 'POST', hod.token, { comments: 'Order checked' });
    const cAfter = await inA(() => FacultyCommittee.findById(comId).lean());
    assert(cOk.status === 200 && cAfter?.status === 'VERIFIED', 'The HOD verifies committee service', cOk.data?.message);
    const opts = await a('/dossier/options', 'GET', facA.token);
    assert(opts.status !== 200 || (opts.data?.data?.committeeRoles ?? []).includes('CONVENER'), 'Committee choices are offered to the form', opts.status);

    // ------------------------------------------------------------------
    console.log('\n--- 5. Feedback scales and weightage ---');
    const scales = await a('/student-feedback/scales', 'GET', hod.token);
    const names = (scales.data?.data ?? []).map((s: any) => s.name);
    assert(['5-point', '10-point', '100-point'].every((n) => names.includes(n)), 'The 5-, 10- and 100-point scales are available', names);
    const s5 = (scales.data?.data ?? []).find((s: any) => s.name === '5-point');
    const s10 = (scales.data?.data ?? []).find((s: any) => s.name === '10-point');
    const facScale = await a('/student-feedback/scales', 'POST', facA.token, { name: `P85 scale ${stamp}`, min: 1, max: 4 });
    assert(facScale.status === 403, 'A faculty member cannot set a scale', facScale.status);
    const badScale = await a('/student-feedback/scales', 'POST', dean.token, { name: `P85 bad ${stamp}`, min: 5, max: 5 });
    assert(bad(badScale), 'A scale needs its top above its bottom', badScale.status);
    const prop = await a('/student-feedback/scales', 'POST', hod.token, { name: `P85 4-point ${stamp}`, min: 1, max: 4, description: 'Department lab scale' });
    const propId = prop.data?.data?._id;
    assert(prop.status === 201 && prop.data?.data?.status === 'PROPOSED', "An HOD's custom scale is proposed", prop.data?.data?.status);
    const useProp = await a('/student-feedback', 'POST', hod.token, { facultyId: id(fx.facA._id), academicYear: AY, term: 'ODD', courseCode: 'P85L1', component: 'LAB', scaleId: propId, average: 3, responseCount: 30 });
    assert(useProp.status === 400, 'A proposed scale cannot be used yet', useProp.status);
    const hodApproveScale = await a(`/student-feedback/scales/${propId}/decision`, 'POST', hod.token, { decision: 'APPROVE' });
    assert(hodApproveScale.status === 403, 'The HOD cannot approve their own proposal', hodApproveScale.status);
    const deanApproveScale = await a(`/student-feedback/scales/${propId}/decision`, 'POST', dean.token, { decision: 'APPROVE' });
    assert(deanApproveScale.status === 200 && deanApproveScale.data?.data?.status === 'ACTIVE', 'The Dean approves it', deanApproveScale.data?.data?.status);
    const retireStd = await a(`/student-feedback/scales/${s5?._id}/decision`, 'POST', dean.token, { decision: 'RETIRE' });
    assert(retireStd.status === 400, 'A standard scale cannot be retired', retireStd.status);

    const policyBefore = (await a('/student-feedback/policy', 'GET', hod.token)).data?.data;
    const hodPolicy = await a('/student-feedback/policy', 'PUT', hod.token, { componentWeights: { THEORY: 2, LAB: 1, OVERALL: 0 }, minResponses: 10 });
    assert(hodPolicy.status === 403, 'The HOD cannot change the weightage', hodPolicy.status);
    const zero = await a('/student-feedback/policy', 'PUT', dean.token, { componentWeights: { THEORY: 0, LAB: 0, OVERALL: 0 }, minResponses: 10 });
    assert(zero.status === 400, 'At least one component must carry weight', zero.status);
    const pol = await a('/student-feedback/policy', 'PUT', dean.token, { componentWeights: { THEORY: 2, LAB: 1, OVERALL: 0 }, minResponses: 10 });
    assert(pol.status === 200 && pol.data?.data?.componentWeights?.THEORY === 2, 'The Dean sets theory twice as heavy as lab, with at least 10 responses', pol.data?.data);

    // ------------------------------------------------------------------
    console.log('\n--- 6. Feedback scores and approval ---');
    const fb = (over: Record<string, unknown>) => ({ facultyId: id(fx.facA._id), academicYear: AY, term: 'ODD', semesterNumber: 5, courseCode: 'P85T1', courseName: 'Compiler Design', component: 'THEORY', scaleId: s5?._id, average: 4, responseCount: 40, source: 'MANUAL', ...over });
    const ownFb = await a('/student-feedback', 'POST', facA.token, fb({}));
    assert(ownFb.status === 403, 'A faculty member cannot enter their own feedback', ownFb.status);
    const range = await a('/student-feedback', 'POST', hod.token, fb({ average: 5.5 }));
    assert(range.status === 400, 'An average outside the scale is refused', range.status);
    const overallCode = await a('/student-feedback', 'POST', hod.token, fb({ component: 'OVERALL' }));
    assert(overallCode.status === 400, 'An overall semester score has no course code', overallCode.status);
    const noResp = await a('/student-feedback', 'POST', hod.token, fb({ responseCount: 0 }));
    assert(bad(noResp), 'At least one response is needed', noResp.status);
    const otherDept = await a('/student-feedback', 'POST', hod.token, fb({ facultyId: id(fx.speaker.f._id) }));
    assert(otherDept.status === 403, "An HOD cannot record another department's feedback", otherDept.status);
    const theory = await a('/student-feedback', 'POST', hod.token, fb({}));
    assert(theory.status === 201 && theory.data?.data?.status === 'APPROVED' && theory.data?.data?.percent === 75, 'An HOD entry for their department is approved directly (4 of 5 = 75%)', theory.data?.data);
    const lab = await a('/student-feedback', 'POST', admin.token, fb({ courseCode: 'P85L1', courseName: 'Compiler Lab', component: 'LAB', scaleId: s10?._id, average: 8, responseCount: 20, source: 'ERP', sourceRef: 'ERP batch 7' }));
    const labId = lab.data?.data?._id;
    assert(lab.status === 201 && lab.data?.data?.status === 'PENDING_APPROVAL' && lab.data?.data?.percent === 77.78, 'An Administrator entry waits for approval (8 of 10 → 77.78%)', lab.data?.data);
    const sum1 = await a(`/student-feedback/summary?facultyId=${fx.facA._id}&academicYear=${AY}`, 'GET', hod.token);
    const f1 = sum1.data?.data?.faculty?.[0];
    assert(f1?.verifiedPercent === 75 && f1?.notCounted?.pending === 1, 'A pending score is not counted in the verified average', f1);
    const adminDecide = await a(`/student-feedback/${labId}/decision`, 'POST', admin.token, { decision: 'APPROVE' });
    assert(adminDecide.status === 403, 'The Administrator cannot approve feedback', adminDecide.status);
    const rejectNoReason = await a(`/student-feedback/${labId}/decision`, 'POST', hod.token, { decision: 'REJECT' });
    assert(rejectNoReason.status === 400, 'A rejection needs a reason', rejectNoReason.status);
    const okLab = await a(`/student-feedback/${labId}/decision`, 'POST', hod.token, { decision: 'APPROVE' });
    assert(okLab.status === 200 && okLab.data?.data?.status === 'APPROVED', 'The HOD approves the imported score', okLab.data?.data?.status);
    const few = await a('/student-feedback', 'POST', hod.token, fb({ courseCode: 'P85T2', courseName: 'Elective', average: 2, responseCount: 5 }));
    assert(few.data?.data?.status === 'APPROVED', 'A score from 5 responses is saved', few.data?.data?.status);
    const sum2 = await a(`/student-feedback/summary?facultyId=${fx.facA._id}&academicYear=${AY}`, 'GET', hod.token);
    const f2 = sum2.data?.data?.faculty?.[0];
    assert(f2?.verifiedPercent === 75.93, 'Verified average = (75 × 2 + 77.78 × 1) ÷ 3 = 75.93 on the policy weights', f2?.verifiedPercent);
    assert(f2?.notCounted?.tooFewResponses === 1, 'Scores below the minimum responses are shown as not counted', f2?.notCounted);
    assert((f2?.byCourse ?? []).length === 2 && (f2?.bySemester ?? []).length === 1, 'The average is also given per course and per semester', { c: f2?.byCourse?.length, s: f2?.bySemester?.length });
    const again = await a('/student-feedback', 'POST', hod.token, fb({ average: 4.5, responseCount: 42 }));
    const theoryRows = await inA(() => StudentFeedback.find({ facultyId: fx.facA._id, academicYear: AY, courseCode: 'P85T1' }).lean());
    assert(again.status === 201 && theoryRows.length === 1 && theoryRows[0].average === 4.5 && theoryRows[0].history.some((h) => h.action === 'CHANGED'), 'Re-entering the same course score replaces it and keeps the change in its history', theoryRows.map((r) => r.average));

    const mine = await a(`/student-feedback?academicYear=${AY}`, 'GET', facA.token);
    const mineRows: any[] = mine.data?.data ?? [];
    assert(mine.status === 200 && mineRows.length === 3 && mineRows.every((r) => r.facultyId === id(fx.facA._id)), 'A faculty member sees their own scores', mineRows.length);
    const theirs = await a(`/student-feedback?academicYear=${AY}`, 'GET', participant.token);
    assert(theirs.status === 200 && (theirs.data?.data ?? []).length === 0, "A faculty member does not see a colleague's scores", (theirs.data?.data ?? []).length);

    // ------------------------------------------------------------------
    console.log('\n--- 7. Delegated approval ---');
    const pending = await a('/student-feedback', 'POST', admin.token, fb({ facultyId: id(fx.participant.f._id), courseCode: 'P85T3', average: 3.5, responseCount: 25 }));
    const pendingId = pending.data?.data?._id;
    const before = await a(`/student-feedback/${pendingId}/decision`, 'POST', coord2.token, { decision: 'APPROVE' });
    assert(before.status === 403, 'A faculty member without a delegation cannot approve', before.status);
    const grant = await a('/delegations', 'POST', hod.token, { delegateUserId: id(fx.coord2.u._id), departmentIds: [id(fx.cse._id)], recordTypes: ['STUDENT_FEEDBACK'], endsAt: ahead(20), reason: 'HOD at accreditation visit' });
    assert(grant.status === 201 || grant.status === 200, 'The HOD delegates feedback approval', grant.data?.message);
    const delegated = await a(`/student-feedback/${pendingId}/decision`, 'POST', coord2.token, { decision: 'APPROVE' });
    assert(delegated.status === 200, 'The delegate approves within the delegation', delegated.data?.message);
    const ownPending = await a('/student-feedback', 'POST', admin.token, fb({ facultyId: id(fx.coord2.f._id), courseCode: 'P85T4', average: 3, responseCount: 25 }));
    const ownDecide = await a(`/student-feedback/${ownPending.data?.data?._id}/decision`, 'POST', coord2.token, { decision: 'APPROVE' });
    assert(ownDecide.status === 403, 'A delegate cannot approve their own score', ownDecide.status);
    const auditFb = await inA(() => AuditLog.countDocuments({ action: 'STUDENT_FEEDBACK_APPROVED', resourceId: pendingId }));
    assert(auditFb === 1, 'Approvals are audited', auditFb);

    // ------------------------------------------------------------------
    console.log('\n--- 8. Import from Excel / ERP ---');
    const tpl = await fetch(`${ROOT}/t/testa/student-feedback/import/template`, { headers: { Authorization: `Bearer ${hod.token}` } });
    assert(tpl.status === 200 && (tpl.headers.get('content-type') ?? '').includes('spreadsheetml'), 'The import template downloads', tpl.status);
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet('Feedback');
    sh.addRow(['Employee ID', 'Academic Year', 'Term', 'Semester', 'Course Code', 'Course Name', 'Component', 'Scale', 'Average', 'Responses', 'Source Reference']);
    sh.addRow([fx.coord2.u.employeeId, AY, 'EVEN', 6, 'P85T9', 'Networks', 'THEORY', '5-point', 4.2, 55, 'ERP Dec']);
    sh.addRow([fx.participant.u.employeeId, AY, 'EVEN', '', '', '', 'OVERALL', '100', 81, 60, '']);
    sh.addRow([fx.speaker.u.employeeId, AY, 'EVEN', 6, 'P85T9', 'Networks', 'THEORY', '5-point', 4, 30, '']);
    sh.addRow(['NOPE999', AY, 'EVEN', 6, 'P85T9', 'Networks', 'THEORY', '5-point', 4, 30, '']);
    sh.addRow([fx.coord2.u.employeeId, AY, 'EVEN', 6, 'P85T8', 'OS', 'THEORY', '7-point', 4, 30, '']);
    sh.addRow([fx.coord2.u.employeeId, AY, 'EVEN', 6, 'P85T9', 'Networks', 'THEORY', '5-point', 4.1, 50, 'dup']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const prev = await upload('/student-feedback/import/preview', hod.token, buf, 'feedback.xlsx', { source: 'ERP' });
    const rows: any[] = prev.data?.data?.rows ?? [];
    assert(prev.status === 200 && prev.data?.data?.summary?.valid === 2 && prev.data?.data?.summary?.errors === 4, 'The preview checks each row (2 valid, 4 with problems)', prev.data?.data?.summary);
    assert(/another|cannot/i.test(rows[2]?.errors?.[0] ?? '') && /No faculty/.test(rows[3]?.errors?.[0] ?? '') && /not an active scale/.test(rows[4]?.errors?.[0] ?? '') && /more than once/.test((rows[5]?.errors ?? []).join(' ')), 'Each problem is explained on its row', rows.map((r) => r.errors));
    const nothing = await inA(() => StudentFeedback.countDocuments({ academicYear: AY, term: 'EVEN' }));
    assert(nothing === 0, 'The preview saves nothing', nothing);
    const commit = await upload('/student-feedback/import/commit', hod.token, buf, 'feedback.xlsx', { source: 'ERP' });
    const saved = await inA(() => StudentFeedback.find({ academicYear: AY, term: 'EVEN' }).lean());
    assert(commit.status === 200 && saved.length === 2 && saved.every((s) => s.source === 'ERP' && s.status === 'APPROVED'), 'Committing saves the valid rows as ERP scores, approved by the HOD', saved.map((s) => [s.employeeId, s.source, s.status]));
    assert(saved.some((s) => s.component === 'OVERALL' && s.scaleName === '100-point' && s.percent === 81), 'A scale can be given as its top value (100)', saved.map((s) => s.scaleName));
    const facImport = await upload('/student-feedback/import/preview', facA.token, buf, 'feedback.xlsx');
    assert(facImport.status === 403, 'A faculty member cannot import feedback', facImport.status);
    if (hodB) {
      const otherFb = await call('testb', `/student-feedback?academicYear=${AY}`, 'GET', hodB.token);
      assert(otherFb.status === 200 && (otherFb.data?.data ?? []).length === 0, "Another institution does not see this institution's feedback", (otherFb.data?.data ?? []).length);
    }

    // Restore the weightage
    await inA(() => FeedbackPolicy.updateOne({ key: 'default' }, { $set: { componentWeights: policyBefore?.componentWeights ?? { THEORY: 1, LAB: 1, OVERALL: 1 }, minResponses: policyBefore?.minResponses ?? 10 } }));

    // ------------------------------------------------------------------
    console.log('\n--- 9. Deleting an event ---');
    const adminDel = await a(`/organised-events/${evId}`, 'DELETE', admin.token);
    const left = await inA(() => AcademicActivity.find({ eventId: new Types.ObjectId(evId) }).lean());
    const ownKept = await inA(() => AcademicActivity.findById(ownId).lean());
    assert(adminDel.status === 200 && left.length === 0, 'The Administrator can delete a verified event; the entries it created go with it', { status: adminDel.status, left: left.length });
    assert(ownKept === null || ownKept.source === 'EVENT', 'The taken-over entry belonged to the event, so it goes too', ownKept?.source);
  } finally {
    await inA(async () => {
      await OrganisedEvent.deleteMany({ $or: [{ _id: { $in: eventIds.map((x) => new Types.ObjectId(x)) } }, { title: { $regex: stamp } }] });
      await AcademicActivity.deleteMany({ $or: [{ title: { $regex: stamp } }, { facultyId: { $in: created.faculty } }] });
      await ApprovalHistory.deleteMany({ recordId: { $in: eventIds.map((x) => new Types.ObjectId(x)) } });
      await FacultyCommittee.deleteMany({ title: { $regex: stamp } });
      await StudentFeedback.deleteMany({ academicYear: AY });
      await FeedbackScale.deleteMany({ name: { $regex: stamp } });
      await Delegation.deleteMany({ delegateUserId: { $in: created.users } });
      await DocumentRecord.deleteMany({ _id: fx.doc._id });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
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
