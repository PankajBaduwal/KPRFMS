// PHASE 93 — APPOINTMENT, JOINING, PROMOTION, CLASSIFICATION AND SERVICE HISTORY
import './dev-seed/requireDevEnvironment.js';
import { A, B, assert, call, file, inA, main, person, section, signIn, stamp } from './service-test-kit.js';
import { runInTenant } from '../tenancy/context.js';
import { Faculty } from '../models/Faculty.js';
import { User } from '../models/User.js';
import { AuditLog } from '../models/AuditLog.js';
import { ServiceRecord } from '../models/ServiceRecord.js';
import { SystemMasterItem } from '../models/SystemMasterItem.js';
import { migrateService, undoServiceMigration } from './tenant-migrate-service.js';
import { serviceRecordService } from '../services/service-record.service.js';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const SR = '/service-records';

void main(
  'PHASE 93 — APPOINTMENT, JOINING, PROMOTION, CLASSIFICATION, HISTORY',
  async () => {
    const admin = await signIn(A, 'admin@college.edu');
    const principal = await signIn(A, 'principal@college.edu');
    const dean = await signIn(A, 'dean.acad@college.edu');
    const hod = await signIn(A, 'hod.cse@college.edu');
    const x = await person('P93X');
    const y = await person('P93Y');
    const emp = (p = x) => inA(async () => (await Faculty.findById(p.facultyId).lean()) as any);
    const approve = (id: string, t: string, body: object = { action: 'APPROVE' }) => call(`${SR}/${id}/decision`, 'POST', t, body);
    const latest = async (p: typeof x, kind: string) => String((await inA(() => ServiceRecord.findOne({ facultyId: p.facultyId, kind } as never).sort({ createdAt: -1 }).lean()))!._id);

    section('1. Appointment order');
    assert((await call('/faculty-affiliations/categories/defaults', 'POST', admin.token)).status < 300, 'The administrator loads the usual classifications');
    const opts = await call(`${SR}/options`, 'GET', admin.token);
    assert(opts.status === 200 && opts.d.canManage && opts.d.classifications.some((c: any) => c.code === 'REGULAR'), 'The form options come from the institution', opts.data);
    const base = { kind: 'INITIAL_APPOINTMENT', facultyId: x.facultyId, orderNumber: `AO-${stamp}`, orderDate: day(-400), effectiveDate: day(-380), designation: 'Assistant Professor', classification: 'REGULAR', appointmentType: 'Permanent', appointingAuthority: 'Governing Council', probationEnd: day(-15), workLocation: 'Main block' };
    assert((await call(SR, 'POST', x.token, base)).status === 403, 'A faculty member cannot record their own appointment order');
    assert((await call(SR, 'POST', y.token, base)).status === 403, 'Nor one for a colleague');
    const noFile = await call(SR, 'POST', admin.token, { ...base, submit: true });
    assert(noFile.status === 400 && /PDF or image/.test(noFile.data.message), 'An order without its document is not submitted', noFile.data);
    const aid = await latest(x, 'INITIAL_APPOINTMENT');
    const order = await file(admin, 'Appointment order');
    const upd = await call(`${SR}/${aid}`, 'PUT', admin.token, { documentIds: [order] });
    assert(upd.status === 200, 'The order is attached to the draft', upd.data);
    const sub = await call(`${SR}/${aid}/submit`, 'POST', admin.token);
    assert(sub.d?.status === 'SUBMITTED', 'The appointment is submitted', sub.data);
    assert(!(await emp()).employment?.status, 'Uploading and submitting an order does not change the employment status');
    assert((await approve(aid, admin.token)).status === 403, 'The person who entered it cannot approve it');
    assert((await approve(aid, hod.token)).status === 403, 'An HOD cannot approve an order left to the Principal');
    const q1 = await call(`${SR}?scope=team&waiting=me`, 'GET', principal.token);
    assert(q1.d?.items.some((r: any) => r._id === aid), 'It is in the Principal’s queue', q1.data);
    const ap = await approve(aid, principal.token);
    assert(ap.d?.status === 'APPROVED', 'The Principal approves it', ap.data);
    assert((await emp()).employment.status === 'AWAITING_JOINING', 'An approved appointment awaits joining', (await emp()).employment);
    const dupe = await call(SR, 'POST', admin.token, base);
    assert(dupe.status === 409 && dupe.data.code === 'DUPLICATE_SERVICE_RECORD', 'The same order cannot be recorded twice', dupe.data);
    const overlap = await call(SR, 'POST', admin.token, { ...base, orderNumber: `AO2-${stamp}`, effectiveDate: day(-200) });
    assert(overlap.status === 409 && overlap.data.code === 'OVERLAP_NEEDS_REASON', 'A second running appointment needs a recorded reason', overlap.data);

    section('2. The order opens only for those allowed');
    const see = async (t: string) => (await call(`/documents/${order}/download`, 'GET', t)).status;
    assert((await see(x.token)) === 200, 'The person opens their own order', await see(x.token));
    assert((await see(hod.token)) === 200, 'The HOD of the department opens it', await see(hod.token));
    assert([403, 404].includes(await see(y.token)), 'A colleague cannot', await see(y.token));
    assert((await call(`${SR}/${aid}`, 'GET', y.token)).status === 404, 'A colleague cannot open the record either');
    const arch = await call(`/documents/${order}`, 'DELETE', admin.token);
    assert(arch.status === 409, 'A file behind an approved order cannot be archived', arch.data);

    section('3. Joining');
    const early = await call(SR, 'POST', admin.token, { kind: 'JOINING', facultyId: x.facultyId, orderId: aid, effectiveDate: day(3) });
    assert(early.status === 400, 'Nobody joins in advance', early.data);
    const j = await call(SR, 'POST', x.token, { kind: 'JOINING', orderId: aid, effectiveDate: day(-379), reportNumber: `JR-${stamp}`, documentIds: [await file(x, 'Joining report')], submit: true });
    assert(j.status === 201 && j.d.status === 'SUBMITTED', 'The faculty member submits the joining report', j.data);
    const jid = j.d?._id;
    assert((await approve(jid, x.token)).status === 403, 'Nobody approves their own joining');
    assert((await approve(jid, admin.token)).status === 403, 'The institution waits for the department’s check');
    assert((await approve(jid, hod.token, { action: 'RETURN' })).status === 400, 'Returning needs a reason');
    const h1 = await approve(jid, hod.token, { action: 'APPROVE', comment: 'Reported on time' });
    assert(h1.d?.status === 'UNDER_REVIEW' && (await emp()).employment.status === 'AWAITING_JOINING', 'After the HOD verifies, the status still has not changed', h1.data);
    const h2 = await approve(jid, admin.token);
    const e1 = (await emp()).employment;
    assert(h2.d?.status === 'APPROVED' && e1.status === 'ON_PROBATION', 'After institution approval the person is on probation', [h2.data?.message, e1]);
    assert(e1.joiningDate?.toISOString().startsWith(day(-379)), 'The joining date comes from the report', e1.joiningDate);
    assert((await emp()).facultyCategory === 'REGULAR' && e1.employmentType === 'REGULAR', 'The classification is set from the order');
    const j2 = await call(SR, 'POST', x.token, { kind: 'JOINING', orderId: aid, effectiveDate: day(-379) });
    assert(j2.status === 409, 'The same order cannot be joined twice', j2.data);
    const conf = await call(SR, 'POST', admin.token, { kind: 'CONFIRMATION', facultyId: x.facultyId, orderNumber: `CF-${stamp}`, effectiveDate: day(-14), documentIds: [await file(admin)], submit: true });
    await approve(conf.d?._id, principal.token);
    assert((await emp()).employment.status === 'ACTIVE', 'Confirmation ends probation', (await emp()).employment);

    section('4. An order that is not valid cannot be joined');
    const oy = await call(SR, 'POST', admin.token, { ...base, facultyId: y.facultyId, orderNumber: `AOY-${stamp}`, classification: 'CONTRACT', contractStart: day(-30), contractEnd: day(335), effectiveDate: day(-30), orderDate: day(-40), probationEnd: undefined, documentIds: [await file(admin)], submit: true });
    assert(oy.status === 201, 'A contract appointment is submitted', oy.data);
    const before = await call(SR, 'POST', y.token, { kind: 'JOINING', orderId: oy.d?._id, effectiveDate: day(-1) });
    assert(before.status === 409 && before.data.code === 'ORDER_NOT_VALID', 'Joining an order that is not approved is refused', before.data);
    await approve(oy.d?._id, principal.token);
    await call(`${SR}/${oy.d?._id}/cancel`, 'POST', principal.token, { reason: 'Issued in error' });
    const cancelled = await call(SR, 'POST', y.token, { kind: 'JOINING', orderId: oy.d?._id, effectiveDate: day(-1) });
    assert(cancelled.status === 409, 'Joining a cancelled order is refused', cancelled.data);
    const ey = (await emp(y)).employment;
    assert(!ey.status && !ey.serviceManaged, 'Cancelling the only order leaves no employment status behind', ey);

    section('5. Promotion');
    const noCat = await call(SR, 'POST', admin.token, { kind: 'PROMOTION', facultyId: x.facultyId, orderNumber: `PR-${stamp}`, orderDate: day(-12), effectiveDate: day(-10), designation: 'Associate Professor', documentIds: [await file(admin)], submit: true });
    assert(noCat.status === 400 && /promotion category/.test(noCat.data.message), 'A promotion names its category', noCat.data);
    const pid = await latest(x, 'PROMOTION');
    assert((await call(`${SR}/${pid}`, 'PUT', admin.token, { payLevel: '13A' })).status === 400, 'Pay level is refused while the institution does not record it');
    await call(`${SR}/${pid}`, 'PUT', admin.token, { promotionCategory: 'CAS promotion' });
    await call(`${SR}/${pid}/submit`, 'POST', admin.token);
    const pr = await approve(pid, principal.token);
    const u = await inA(() => User.findById(x.id).lean());
    assert(pr.d?.status === 'APPROVED' && (await emp()).designation === 'Associate Professor' && u!.designation === 'Associate Professor', 'An approved promotion updates the profile and the account', pr.data);
    const tl = await call(`${SR}/timeline`, 'GET', x.token);
    const p0 = tl.d?.events.find((e: any) => e.kind === 'PROMOTION');
    assert(tl.d?.events.length === 4 && p0?.previousDesignation === 'Assistant Professor', 'The appointment, joining, confirmation and promotion all stay in the history', tl.data);
    const fin = await call(SR, 'POST', admin.token, { kind: 'DESIGNATION_CHANGE', facultyId: x.facultyId, orderNumber: `DC-${stamp}`, effectiveDate: day(-5), designation: 'Professor', documentIds: [await file(admin)], submit: true });
    await approve(fin.d?._id, principal.token);
    assert((await emp()).designation === 'Professor', 'A designation change takes effect');
    await call(`${SR}/${fin.d?._id}/cancel`, 'POST', principal.token, { reason: 'Issued in error' });
    assert((await emp()).designation === 'Associate Professor', 'Cancelling it brings the earlier designation back', (await emp()).designation);

    section('6. Corrections keep the earlier version');
    const rev = await call(`${SR}/${pid}/correct`, 'POST', admin.token, { reason: 'Wrong order date' });
    assert(rev.status === 201 && rev.d.version === 2 && rev.d.status === 'DRAFT', 'A correction starts as a new version', rev.data);
    assert((await call(`${SR}/${pid}`, 'PUT', admin.token, { orderDate: day(-11) })).status === 409, 'The approved version itself cannot be edited');
    const ru = await call(`${SR}/${rev.d?._id}`, 'PUT', admin.token, { orderDate: day(-11) });
    const rs = await call(`${SR}/${rev.d?._id}/submit`, 'POST', admin.token);
    const rv = await approve(rev.d?._id, principal.token);
    const old = await inA(() => ServiceRecord.findById(pid).lean());
    assert(rv.d?.status === 'APPROVED' && old!.status === 'SUPERSEDED', 'Once approved it replaces the old version, which is kept', [ru.data?.message, rs.data?.message, rv.data?.message, old!.status]);
    assert(rv.d?.previousDesignation === 'Assistant Professor', 'The corrected order still says what it changed from', rv.d?.previousDesignation);
    assert((await emp()).designation === 'Associate Professor', 'The profile is unchanged by a date correction');

    section('7. Classification with history');
    assert((await call(`${SR}/classifications`, 'PUT', dean.token, { code: `P93_${stamp}`, name: 'Professor of practice' })).status === 403, 'A Dean cannot add a classification');
    const cl = await call(`${SR}/classifications`, 'PUT', admin.token, { code: `P93_${stamp}`, name: 'Professor of practice', contractual: true });
    assert(cl.status === 200 && cl.d.some((c: any) => c.code === `P93_${stamp}`), 'The institution adds its own classification', cl.data);
    const c1 = await call(SR, 'POST', admin.token, { kind: 'CLASSIFICATION_CHANGE', facultyId: x.facultyId, orderNumber: `CC-${stamp}`, effectiveDate: day(-3), classification: `P93_${stamp}`, documentIds: [await file(admin)], submit: true });
    assert(c1.status === 400 && /contract start/.test(c1.data.message), 'A contractual classification needs its contract dates', c1.data);
    const cid = await latest(x, 'CLASSIFICATION_CHANGE');
    await call(`${SR}/${cid}`, 'PUT', admin.token, { contractStart: day(-3), contractEnd: day(360) });
    await call(`${SR}/${cid}/submit`, 'POST', admin.token);
    assert((await emp()).facultyCategory === 'REGULAR', 'The classification does not change before approval');
    const ca = await approve(cid, principal.token);
    const per = (await call(`${SR}/timeline/${x.facultyId}`, 'GET', hod.token)).d?.classifications ?? [];
    assert((await emp()).facultyCategory === `P93_${stamp}` && per.length === 2 && per[0].code === 'REGULAR' && per[0].to?.startsWith(day(-4)) && !per[1].to, 'The earlier classification period is kept with its end date', [ca.data?.message, per]);

    section('8. Other ways of changing these fields');
    const direct = await call(`/admin/users/${x.id}`, 'PUT', admin.token, { designation: 'Lecturer' });
    assert(direct.status === 409 && direct.data.code === 'SERVICE_RECORD_REQUIRED', 'The user form cannot change a designation that comes from an order', direct.data);
    const same = await call(`/admin/users/${x.id}`, 'PUT', admin.token, { designation: 'Associate Professor', phone: '9876500000' });
    assert(same.status === 200, 'Other details can still be edited there', same.data);

    const cat = await call(`/faculty-affiliations/${x.facultyId}`, 'PUT', admin.token, { facultyCategory: 'ADJUNCT' });
    assert(cat.status === 409 && cat.data.code === 'SERVICE_RECORD_REQUIRED', 'Nor can the affiliation form change the classification', cat.data);

    section('9. Orders dated in the future, transfer, leaving');
    const future = await call(SR, 'POST', admin.token, { kind: 'DESIGNATION_CHANGE', facultyId: x.facultyId, orderNumber: `FU-${stamp}`, effectiveDate: day(20), designation: 'Professor', documentIds: [await file(admin)], submit: true });
    await approve(future.d?._id, principal.token);
    assert((await emp()).designation === 'Associate Professor', 'An order dated in the future does not take effect yet');
    await inA(() => ServiceRecord.updateOne({ _id: future.d?._id }, { $set: { effectiveDate: new Date(Date.now() - 3600_000) } }));
    const applied = await inA(() => serviceRecordService.applyDue());
    assert(applied.applied >= 1 && (await emp()).designation === 'Professor', 'It takes effect on its day through the daily run', applied);
    assert((await inA(() => serviceRecordService.applyDue())).applied === 0, 'Running it again applies nothing twice');
    const other = opts.d.departments.find((d: any) => d.code !== 'CSE');
    const tr = await call(SR, 'POST', admin.token, { kind: 'TRANSFER', facultyId: x.facultyId, orderNumber: `TR-${stamp}`, effectiveDate: day(-1), newDepartmentId: other._id, documentIds: [await file(admin)], submit: true });
    const trA = await approve(tr.d?._id, principal.token);
    const moved = await inA(() => User.findById(x.id).lean());
    assert(String((await emp()).departmentId) === other._id && String(moved!.departmentId) === other._id, 'An approved transfer moves the profile and the account', trA.data?.message);
    const res = await call(SR, 'POST', admin.token, { kind: 'RESIGNATION', facultyId: x.facultyId, orderNumber: `RS-${stamp}`, effectiveDate: day(0), documentIds: [await file(admin)], submit: true });
    await approve(res.d?._id, principal.token);
    assert((await emp()).employment.status === 'RESIGNED', 'A resignation order ends the service');

    section('10. Reports');
    const rep = (k: string, qs = '', t = principal.token) => call(`/service-reports/${k}?${qs}`, 'GET', t);
    const prom = await rep('promotions', `from=${day(-30)}&to=${day(1)}`);
    assert(prom.d?.rows.some((r: any) => r.orderNumber === `PR-${stamp}`) && !prom.d.rows.some((r: any) => r.orderNumber === `DC-${stamp}`), 'The promotion report lists approved orders and not cancelled ones', prom.data);
    const st = await rep('strength');
    const real = await inA(() => Faculty.countDocuments({ 'employment.status': { $nin: ['RESIGNED', 'RETIRED', 'TERMINATED', 'TRANSFERRED'] } } as never));
    assert(st.d?.totals.total === real, 'Faculty strength equals the real count and leaves out those who left', [st.d?.totals, real]);
    const csv = await rep('service', 'format=csv');
    assert(csv.status === 200 && /text\/csv/.test(csv.headers.get('content-type') ?? '') && csv.text.includes(`AO-${stamp}`), 'It exports as CSV');
    const xl = await rep('service', 'format=xlsx');
    assert(xl.status === 200 && xl.text.startsWith('PK'), 'and as Excel');
    const pdf = await rep('service', 'format=pdf');
    assert(pdf.status === 200 && pdf.text.includes('Print or save as PDF') && pdf.text.includes(`AO-${stamp}`), 'and as a page to print or save as PDF');
    assert((await rep('strength', '', y.token)).status === 403, 'Faculty cannot open institution reports');
    const mine = await rep('service', 'scope=mine', x.token);
    assert(mine.status === 200 && mine.d.rows.length > 3 && mine.d.rows.every((r: any) => r.name === x.name), 'but can open reports about themselves', mine.data?.message);
    const ov = await call('/service-reports/overview', 'GET', principal.token);
    assert(ov.status === 200 && ov.d.strength === real, 'The overview shows the same strength', ov.data);
    const hodRep = await rep('classification', '', hod.token);
    assert(hodRep.status === 200 && new Set(hodRep.d.rows.map((r: any) => r.department)).size === 1, 'An HOD’s report covers only their department', hodRep.data?.message);

    section('11. Policy');
    const pol = opts.d.policy;
    const keys = ['orderSteps', 'joiningSteps', 'contributionSteps', 'joiningRequired', 'documentRequired', 'recordPayLevel', 'promotionCategories', 'appointmentTypes', 'eventTypes'];
    const put = (body: object, t = principal.token) => call(`${SR}/policy`, 'PUT', t, { ...Object.fromEntries(keys.map((k) => [k, pol[k]])), ...body });
    assert((await put({}, hod.token)).status === 403, 'An HOD cannot change the approval steps');
    assert((await put({ joiningSteps: [{ label: 'Department', roles: ['HOD'] }] })).status === 400, 'A step only an HOD can take is refused');
    const two = await put({ orderSteps: [{ label: 'Dean check', roles: ['DEAN'] }, { label: 'Principal approval', roles: ['PRINCIPAL'] }], recordPayLevel: true });
    assert(two.status === 200, 'The institution sets its own approval steps', two.data);
    const pay = await call(SR, 'POST', admin.token, { kind: 'PROMOTION', facultyId: y.facultyId, orderNumber: `PY-${stamp}`, orderDate: day(-4), effectiveDate: day(-2), designation: 'Associate Professor', promotionCategory: 'Regular promotion', payLevel: '13A', documentIds: [await file(admin)], submit: true });
    assert((await approve(pay.d?._id, principal.token)).status === 403, 'The second step cannot go first', pay.data);
    const hodSees = await call(`${SR}/${pay.d?._id}`, 'GET', hod.token);
    assert(hodSees.status === 200 && hodSees.d.payLevel === undefined, 'Pay level is not shown to the HOD', hodSees.d?.payLevel);
    await approve(pay.d?._id, dean.token);
    const two2 = await approve(pay.d?._id, principal.token);
    assert(two2.d?.status === 'APPROVED' && two2.d.approvals.length === 2, 'Both steps are recorded', two2.data);

    section('12. Records from before');
    const z = await person('P93Z');
    const was = JSON.stringify(await emp(z));
    const n0 = await inA(() => ServiceRecord.countDocuments({}));
    const dry = await inA(() => migrateService(false));
    assert(dry.drafts > 0 && (await inA(() => ServiceRecord.countDocuments({}))) === n0, 'The migration first only shows what it would make', dry);
    await inA(() => migrateService(true));
    const md = await inA(() => ServiceRecord.findOne({ facultyId: z.facultyId }).lean());
    assert(md?.status === 'DRAFT' && md.source === 'MIGRATION' && JSON.stringify(await emp(z)) === was, 'Earlier data becomes an unverified draft and the profile is untouched', md);
    assert((await inA(() => migrateService(true))).drafts === 0, 'Running it again makes nothing twice');
    assert((await call(`${SR}/${md!._id}/submit`, 'POST', admin.token)).status === 400, 'A draft cannot be submitted without the order itself');
    await call(`${SR}/${md!._id}`, 'PUT', admin.token, { orderNumber: `MG-${stamp}` });
    await inA(() => undoServiceMigration());
    assert((await inA(() => ServiceRecord.countDocuments({ source: 'MIGRATION' } as never))) === 1, 'Undo removes only the drafts nobody has worked on');

    section('13. Isolation and audit');
    const pb = await signIn(B, 'principal@college.edu');
    assert((await call(`${SR}/${pid}`, 'GET', pb.token, undefined, { tenant: 'testb' })).status === 404, 'Another institution cannot read the record');
    assert([401, 403].includes((await call(`${SR}/${pid}`, 'GET', pb.token)).status), 'Its sign-in does not work here');
    assert((await runInTenant(B, () => ServiceRecord.countDocuments({}))) === 0, 'Nothing was written to the other institution');
    const acts = new Set((await inA(() => AuditLog.find({ module: 'SERVICE_RECORDS' }).select('action').lean())).map((a: any) => a.action));
    const want = ['SERVICE_RECORD_CREATED', 'SERVICE_RECORD_SUBMITTED', 'SERVICE_RECORD_DECIDED', 'SERVICE_RECORD_CANCELLED', 'SERVICE_RECORD_CORRECTION', 'SERVICE_RECORD_VIEWED', 'EMPLOYMENT_UPDATED', 'SERVICE_POLICY_CHANGED', 'CLASSIFICATION_CREATED'];
    assert(want.every((w) => acts.has(w)), 'Every step is audited, including opening a record', want.filter((w) => !acts.has(w)));
  },
  async () => {
    await SystemMasterItem.deleteMany({ code: { $regex: stamp } });
  }
);
