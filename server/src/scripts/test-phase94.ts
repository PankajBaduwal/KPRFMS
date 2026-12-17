// PHASE 94 — INSTITUTIONAL CONTRIBUTIONS, LABORATORIES AND CENTRES, APPRAISAL
import './dev-seed/requireDevEnvironment.js';
import { Types } from 'mongoose';
import { A, B, assert, call, file, inA, main, person, section, signIn, stamp, type Person } from './service-test-kit.js';
import { AuditLog } from '../models/AuditLog.js';
import { Delegation } from '../models/Delegation.js';
import { FacultyCommittee } from '../models/FacultyCommittee.js';
import { InstitutionalContribution } from '../models/InstitutionalContribution.js';
import { Notification } from '../models/Notification.js';
import { Student } from '../models/Student.js';
import { loadMetrics, loadSources } from '../services/appraisal-metrics.js';
import { evaluate } from '../services/appraisal-engine.js';

const AY = '2025-2026';
const C = '/contributions';

void main(
  'PHASE 94 — INSTITUTIONAL CONTRIBUTIONS, UNITS, APPRAISAL',
  async () => {
    const admin = await signIn(A, 'admin@college.edu');
    const principal = await signIn(A, 'principal@college.edu');
    const dean = await signIn(A, 'dean.acad@college.edu');
    const hod = await signIn(A, 'hod.cse@college.edu');
    const x = await person('P94X');
    const y = await person('P94Y');
    const z = await person('P94Z');
    const dec = (id: string, p: Person, body: object = { action: 'APPROVE' }) => call(`${C}/${id}/decision`, 'POST', p.token, body);
    const entry = async (p: Person, over: object) => ({ role: 'COORDINATOR', startDate: '2025-09-10', endDate: '2025-09-12', description: 'Work done for the institution', documentIds: [await file(p, 'Evidence')], submit: true, ...over });

    section('1. Committee work with evidence');
    const opt = await call(`${C}/options`, 'GET', x.token);
    assert(opt.status === 200 && opt.d.categories.length === 7, 'All kinds of contribution are offered', opt.data?.message);
    const dept = (await call('/service-records/options', 'GET', hod.token)).d.departments.find((d: any) => d.code === 'CSE')._id;
    const committee = await inA(async () => String(((await FacultyCommittee.create({ facultyId: x.facultyId, userId: x.id, facultyName: x.name, departmentId: dept, title: `P94 IQAC ${stamp}`, committeeType: 'IQAC', level: 'INSTITUTION', role: 'COORDINATOR', startDate: new Date('2025-08-01'), academicYear: AY, status: 'SUBMITTED' } as never)) as any)._id));
    const noEv = await call(C, 'POST', x.token, { ...(await entry(x, { category: 'ACCREDITATION', title: `P94 SSR ${stamp}`, details: { framework: 'NAAC', criterion: '2.1' }, committeeId: committee })), documentIds: [] });
    assert(noEv.status === 400 && /evidence/.test(noEv.data.message), 'Nothing is submitted without evidence', noEv.data);
    const draft = (await call(`${C}?scope=mine`, 'GET', x.token)).d.items[0];
    assert(draft?.status === 'DRAFT', 'What was entered is kept as a draft');
    assert((await call(`${C}/${draft._id}`, 'GET', hod.token)).status === 404, 'Nobody else sees a draft');
    const ev = await file(x, 'SSR evidence');
    const acc = await call(`${C}/${draft._id}`, 'PUT', x.token, await entry(x, { category: 'ACCREDITATION', title: `P94 SSR ${stamp}`, details: { framework: 'NAAC', criterion: '2.1' }, committeeId: committee, documentIds: [ev], participants: [{ facultyId: y.facultyId, role: 'COMMITTEE_MEMBER' }] }));
    assert(acc.d?.status === 'SUBMITTED', 'With evidence it is submitted', acc.data);
    const cid = acc.d?._id;
    const told = await inA(() => Notification.countDocuments({ userId: hod.id, 'metadata.recordId': cid } as never).catch(() => 0));
    const toldAny = told || (await inA(async () => (await Notification.find({}).sort({ createdAt: -1 }).limit(30).lean()).some((n) => JSON.stringify(n).includes(cid))));
    assert(toldAny, 'The HOD is notified');

    section('2. Return, correct, approve');
    assert((await dec(cid, x)).status === 403, 'The owner cannot verify it');
    assert((await dec(cid, y)).status === 403, 'Nor can a colleague listed on it');
    assert((await dec(cid, z)).status === 404, 'Anyone else in the department does not even see it');
    assert((await dec(cid, hod, { action: 'RETURN' })).status === 400, 'Returning needs a reason');
    const back = await dec(cid, hod, { action: 'RETURN', comment: 'Add the criterion report' });
    assert(back.d?.status === 'RETURNED_FOR_CORRECTION', 'The HOD returns it for correction', back.data);
    const again = await call(`${C}/${cid}/submit`, 'POST', x.token);
    assert(again.d?.status === 'SUBMITTED' && again.d.history.some((h: any) => h.comment === 'Add the criterion report'), 'It is submitted again and the comment stays in the history', again.data);
    const early = await dec(cid, hod);
    assert(early.status === 409 && /committee/.test(early.data.message), 'It waits until the linked committee record is verified', early.data);
    await inA(() => FacultyCommittee.updateOne({ _id: committee }, { $set: { status: 'VERIFIED' } }));
    const ok = await dec(cid, hod);
    assert(ok.d?.status === 'VERIFIED', 'The HOD verifies it', ok.data);
    assert((await call(`${C}/${cid}`, 'PUT', x.token, await entry(x, { category: 'ACCREDITATION', title: 'Changed' }))).status === 409, 'A verified record cannot be changed quietly');
    assert((await call(`/documents/${ev}/download`, 'GET', hod.token)).status === 200, 'The HOD opens the evidence');
    assert([403, 404].includes((await call(`/documents/${ev}/download`, 'GET', z.token)).status), 'An uninvolved colleague cannot');
    assert((await call(`/documents/${ev}`, 'DELETE', x.token)).status === 409, 'Evidence of a verified record cannot be archived');

    section('3. Every kind of contribution');
    const student = await inA(() => Student.findOne({}).lean());
    const made: Record<string, string> = {};
    for (const [category, over] of Object.entries({
      ADMISSION: { title: `P94 School visits ${stamp}`, details: { activityType: 'School or college visit', peopleReached: 120 } },
      INTERNSHIP: { title: `P94 Internships ${stamp}`, details: { organisation: 'Acme Ltd', studentCount: 1, completion: 'Completed' }, studentIds: student ? [String(student._id)] : [] },
      PLACEMENT: { title: `P94 Mock interviews ${stamp}`, details: { activityType: 'Mock interview', studentsSupported: 40 } },
      ADMINISTRATION: { title: `P94 Hostel warden ${stamp}`, role: 'IN_CHARGE', details: { responsibility: 'Hostel' } },
    })) {
      const r = await call(C, 'POST', x.token, await entry(x, { category, ...over }));
      made[category] = r.d?._id;
      const v = r.d ? await dec(r.d._id, hod) : r;
      assert(v.d?.status === 'VERIFIED', `${r.d?.categoryLabel ?? category} is recorded and verified`, v.data);
    }
    const bad = await call(C, 'POST', x.token, await entry(x, { category: 'ADMISSION', title: `P94 Names ${stamp}`, details: { activityType: 'Counselling', applicantName: 'A. Student' } }));
    assert(bad.status === 400, 'Applicant details have nowhere to go', bad.data);
    const dup = await call(C, 'POST', y.token, await entry(y, { category: 'ADMISSION', title: `P94 school VISITS ${stamp}`, details: { activityType: 'School or college visit' }, participants: [{ facultyId: x.facultyId, role: 'VOLUNTEER' }] }));
    assert(dup.status === 409 && dup.data.code === 'DUPLICATE_CONTRIBUTION', 'A colleague cannot record the same shared work again', dup.data);

    section('4. Laboratories');
    assert((await call('/units', 'POST', x.token, { kind: 'LAB', name: `P94 Lab ${stamp}`, departmentId: dept })).status === 403, 'Faculty cannot add a laboratory');
    const lab = await call('/units', 'POST', hod.token, { kind: 'LAB', name: `P94 Lab ${stamp}`, departmentId: dept, equipmentReferences: ['ASSET-1001'] });
    assert(lab.status === 201 && lab.d.status === 'ACTIVE', 'The HOD adds it', lab.data);
    const lid = lab.d?._id;
    const m = (p: Person, role: string) => call(`/units/${lid}/members`, 'POST', hod.token, { facultyId: p.facultyId, role, from: '2025-07-01' });
    await m(x, 'LAB_IN_CHARGE');
    const two = await m(y, 'CO_IN_CHARGE');
    assert(two.d?.members.length === 2, 'Several people share one laboratory', two.data);
    assert((await m(y, 'CO_IN_CHARGE')).status === 409, 'The same assignment is not made twice');
    const log = { type: 'STOCK_VERIFICATION', date: '2025-12-01', title: 'Annual stock check', reference: 'STK-9' };
    assert((await call(`/units/${lid}/log`, 'POST', x.token, log)).status === 201, 'The person in charge writes in the register');
    assert((await call(`/units/${lid}/log`, 'POST', z.token, log)).status === 403, 'Others cannot');
    const lw = await call(C, 'POST', x.token, await entry(x, { category: 'LABORATORY', role: 'LAB_IN_CHARGE', title: `P94 Lab work ${stamp}`, unitId: lid, details: { workType: 'Safety' } }));
    assert((await dec(lw.d?._id, hod)).d?.status === 'VERIFIED', 'Laboratory work links to the laboratory', lw.data);
    const end = await call(`/units/${lid}/members/${two.d.members[1]._id}/end`, 'POST', hod.token, { to: '2026-01-31' });
    assert(end.d?.members.length === 2 && end.d.members[1].to, 'An ended assignment stays in the history', end.data);

    section('5. Centres');
    const centre = await call('/units', 'POST', x.token, { kind: 'CENTRE', name: `P94 AI Centre ${stamp}`, centreType: 'RESEARCH', departmentId: dept, purpose: 'Applied research' });
    const ceid = centre.d?._id;
    assert(centre.d?.status === 'PROPOSED', 'A faculty member proposes a centre', centre.data);
    assert((await call(`/units/${ceid}`, 'GET', z.token)).status === 404, 'A proposal is not public');
    assert((await call(`/units/${ceid}/status`, 'POST', hod.token, { status: 'ACTIVE' })).status === 403, 'An HOD cannot approve it');
    const cw = await call(C, 'POST', x.token, await entry(x, { category: 'CENTRE', role: 'FOUNDER', title: `P94 Centre set up ${stamp}`, unitId: ceid, details: { workType: 'Centre establishment' }, participants: [{ facultyId: y.facultyId, role: 'TEAM_MEMBER' }] }));
    assert((await dec(cw.d?._id, hod)).status === 409, 'Work on it cannot be verified before the centre is approved');
    const app = await call(`/units/${ceid}/status`, 'POST', principal.token, { status: 'ACTIVE', approvalOrder: `CO-${stamp}`, establishmentDate: '2025-09-01' });
    assert(app.d?.status === 'ACTIVE' && app.d.approvalOrder === `CO-${stamp}`, 'The Principal approves it under an order', app.data);
    assert((await dec(cw.d?._id, hod)).d?.status === 'VERIFIED', 'Then the work is verified');
    const shown = await call(`/units/${ceid}`, 'GET', y.token);
    assert(shown.d?.contributions.length === 1, 'The centre lists its verified contributions', shown.data?.message);
    const closed = await call(`/units/${ceid}/status`, 'POST', principal.token, { status: 'CLOSED', comment: 'Merged into another centre' });
    assert(closed.d?.status === 'CLOSED' && closed.d.history.length >= 3, 'Closing keeps its history', closed.data);

    section('6. Appraisal: approved work, counted once');
    const rules = [
      { key: 'COM', label: 'Committees', categoryKey: 'S', metric: 'COMMITTEES', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 2 }, sign: 'ADD' },
      { key: 'ACC', label: 'Accreditation', categoryKey: 'S', metric: 'CONTRIBUTIONS', measure: 'COUNT', filter: { contributionCategories: ['ACCREDITATION'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 3 }, sign: 'ADD' },
      { key: 'ADM', label: 'Admission', categoryKey: 'S', metric: 'CONTRIBUTIONS', measure: 'COUNT', filter: { contributionCategories: ['ADMISSION'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 3 }, sign: 'ADD' },
      { key: 'ANY', label: 'Any contribution', categoryKey: 'S', metric: 'CONTRIBUTIONS', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 1 }, sign: 'ADD' },
    ] as any[];
    const policy = { name: 'P94', version: 1, categories: [{ key: 'S', label: 'Service', order: 1 }], targets: [], rules } as any;
    const score = (p: Person, r = rules) => inA(async () => evaluate({ ...policy, rules: r }, await loadSources(r, { facultyId: new Types.ObjectId(p.facultyId), academicYear: AY } as never), { designation: 'Assistant Professor', experienceYears: 5 }));
    const pend = await call(C, 'POST', x.token, await entry(x, { category: 'PLACEMENT', title: `P94 Campus drive ${stamp}`, details: { activityType: 'Campus drive' } }));
    const sx = await score(x);
    const it = (s: any, k: string) => s.items.find((i: any) => i.ruleKey === k);
    assert(it(sx, 'COM').verified.value === 1 && it(sx, 'ACC').verified.value === 0 && /already scored/.test(it(sx, 'ACC').note), 'Work linked to a scored committee record is not scored again', [it(sx, 'COM').verified, it(sx, 'ACC')]);
    assert(it(sx, 'ADM').verified.value === 1 && it(sx, 'ANY').verified.value === 5 && it(sx, 'ANY').provisional.value === 6, 'A record scores under one rule only, and pending work counts only provisionally', [it(sx, 'ADM').verified, it(sx, 'ANY').verified, it(sx, 'ANY').provisional]);
    const sAcc = await score(x, rules.slice(1));
    assert(it(sAcc, 'ACC').verified.value === 1, 'Without a committee rule the contribution itself is scored');
    const sy = await score(y);
    assert(it(sy, 'ACC').verified.value === 1, 'A colleague on the same work gets their own credit', it(sy, 'ACC'));
    const dep = await inA(async () => (await loadMetrics(rules, { facultyIds: [x, y].map((p) => new Types.ObjectId(p.facultyId)), academicYears: [AY] } as never))(rules[3]));
    const keys = dep.filter((r: any) => r.title.includes('SSR'));
    assert(keys.length === 2 && new Set(keys.map((k: any) => k.key)).size === 1, 'For a department the shared work is one record');
    await dec(pend.d?._id, hod, { action: 'REJECT', comment: 'Did not take place' });
    assert(it(await score(x), 'ANY').provisional.value === 5, 'A rejected record does not count at all');

    section('7. Changing a verified record');
    const re = await call(`${C}/${made.ADMISSION}/reopen`, 'POST', x.token, { reason: 'Two more schools visited' });
    assert(re.d?.status === 'DRAFT' && re.d.verifiedSnapshot && re.d.version === 2, 'Reopening keeps the verified version and needs approval again', re.data);
    assert(it(await score(x), 'ADM').verified.value === 0, 'Meanwhile it does not count');

    section('8. Approval levels, approval queue, delegates');
    const queue = await call('/approval-queue?recordType=CONTRIBUTION&status=ALL&limit=100', 'GET', hod.token);
    const w = await call(C, 'POST', x.token, await entry(x, { category: 'ADMINISTRATION', role: 'MEMBER', title: `P94 Transport ${stamp}`, details: { responsibility: 'Transport' } }));
    const q2 = await call('/approval-queue?recordType=CONTRIBUTION&limit=100', 'GET', hod.token);
    assert(JSON.stringify(q2.data).includes(w.d?._id), 'It appears in the common approval queue', [queue.status, q2.status, q2.data?.message]);
    const det = await call(`/approval-queue/CONTRIBUTION/${w.d?._id}`, 'GET', hod.token);
    assert(det.status === 200 && JSON.stringify(det.data).includes('Transport'), 'and opens there', det.data?.message);
    const del = await inA(() => Delegation.create({ delegateUserId: z.id, delegateName: z.name, capability: 'VERIFY_RECORDS', departmentIds: [dept], recordTypes: [], startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 86_400_000), reason: 'P94', grantedBy: hod.id, grantedByName: hod.name, grantedByRole: 'HOD', status: 'ACTIVE' } as never));
    assert((await dec(w.d?._id, z)).status === 404, 'A delegation that does not name contributions does not cover them');
    await inA(() => Delegation.updateOne({ _id: (del as any)._id }, { $set: { recordTypes: ['CONTRIBUTION'] } }));
    const zq = await call('/approval-queue?limit=100', 'GET', z.token);
    assert(JSON.stringify(zq.data).includes(w.d?._id), 'A delegate named for contributions sees them in the queue', zq.data?.message);
    const zv = await call(`/approval-queue/CONTRIBUTION/${w.d?._id}/action`, 'POST', z.token, { action: 'APPROVE' });
    assert(zv.status === 200 && zv.data.data?.newStatus === 'VERIFIED', 'and can verify', zv.data);
    const pol = (await call('/service-records/options', 'GET', admin.token)).d.policy;
    const body = Object.fromEntries(['orderSteps', 'joiningSteps', 'contributionSteps', 'joiningRequired', 'documentRequired', 'recordPayLevel', 'promotionCategories', 'appointmentTypes', 'eventTypes'].map((k) => [k, pol[k]]));
    await call('/service-records/policy', 'PUT', admin.token, { ...body, contributionSteps: [{ label: 'Department', roles: ['HOD', 'PRINCIPAL'] }, { label: 'Dean', roles: ['DEAN', 'PRINCIPAL'] }] });
    const l2 = await call(C, 'POST', y.token, await entry(y, { category: 'ADMINISTRATION', role: 'MEMBER', title: `P94 Canteen ${stamp}`, details: { responsibility: 'Canteen' } }));
    const s1 = await dec(l2.d?._id, hod);
    assert(s1.d?.status === 'APPROVED' && (await dec(l2.d?._id, hod)).status === 403, 'With two levels, the first approval is not the last, and one person cannot give both', s1.data);
    assert((await dec(l2.d?._id, dean)).d?.status === 'VERIFIED', 'The Dean completes it');

    section('9. Reports, isolation, audit');
    const rep = await call(`/service-reports/contributions?academicYear=${AY}&category=ACCREDITATION`, 'GET', principal.token);
    const rows = rep.d?.rows.filter((r: any) => r.title === `P94 SSR ${stamp}`) ?? [];
    assert(rows.length === 1 && rows[0].people.includes(y.name), 'Shared work is one line in the report, with everyone on it', rep.data?.message);
    const labs = await call('/service-reports/labs', 'GET', hod.token);
    assert(labs.d?.rows.filter((r: any) => r.unit === `P94 Lab ${stamp}`).length === 2, 'The laboratory report lists its people', labs.data?.message);
    assert((await call(`${C}?scope=team`, 'GET', z.token)).d?.items.every((r: any) => r.status !== 'DRAFT'), 'Drafts never appear to others');
    const pb = await signIn(B, 'principal@college.edu');
    assert((await call(`${C}/${cid}`, 'GET', pb.token, undefined, { tenant: 'testb' })).status === 404 && (await call(`/units/${lid}`, 'GET', pb.token, undefined, { tenant: 'testb' })).status === 404, 'Another institution sees neither contributions nor laboratories');
    const acts = new Set((await inA(() => AuditLog.find({ module: 'CONTRIBUTIONS' }).select('action').lean())).map((a: any) => a.action));
    const want = ['CONTRIBUTION_CREATED', 'CONTRIBUTION_SUBMITTED', 'CONTRIBUTION_DECIDED', 'CONTRIBUTION_REOPENED', 'LAB_CREATED', 'CENTRE_PROPOSED', 'UNIT_STATUS_CHANGED', 'UNIT_MEMBER_ADDED', 'UNIT_LOG_ADDED'];
    assert(want.every((a) => acts.has(a)), 'All of it is audited', want.filter((a) => !acts.has(a)));
  },
  async () => {
    await FacultyCommittee.deleteMany({ title: { $regex: stamp } });
    await InstitutionalContribution.deleteMany({ title: { $regex: stamp } });
    await Delegation.deleteMany({ reason: 'P94' });
  }
);
