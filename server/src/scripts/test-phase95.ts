// PHASE 95 — ERP, HRMS AND PAYROLL CONNECTIONS
// The other system is a stand-in on this machine; no real ERP is contacted.
import './dev-seed/requireDevEnvironment.js';
import http from 'node:http';
import { A, B, assert, call, file, inA, main, person, section, signIn, stamp } from './service-test-kit.js';
import { runInTenant } from '../tenancy/context.js';
import { ApiKey } from '../models/ApiKey.js';
import { AuditLog } from '../models/AuditLog.js';
import { ErpConflict, ErpConnection, ErpLink, ErpSyncRun, PayrollReference, isBlockedSource } from '../models/ErpConnection.js';
import { Faculty } from '../models/Faculty.js';
import { ServiceRecord } from '../models/ServiceRecord.js';
import { User } from '../models/User.js';
import { erpSyncService } from '../services/erp-sync.service.js';
import { isPrivateAddress } from '../services/erp-http.js';

const PORT = Number(process.env.TEST_STUB_PORT || 5098);
const SECRET = `stub-secret-${stamp}`;
const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
const E = '/erp-connections';

let people: any[] = [];
let failNext = 0;
const seen: string[] = [];
const stub = http.createServer((req, res) => {
  const u = new URL(req.url!, 'http://x');
  seen.push(req.url!);
  const send = (code: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  if (req.headers['x-hr-key'] !== SECRET) return send(401, { error: 'no' });
  if (u.pathname === '/redirect') return send(302, {}, { Location: 'http://127.0.0.1:1/' });
  if (u.pathname === '/broken') return send(500, {});
  if (failNext > 0) {
    failNext--;
    return send(429, {}, { 'Retry-After': '0' });
  }
  const page = Number(u.searchParams.get('page') ?? 1);
  const size = Number(u.searchParams.get('size') ?? 50);
  send(200, { data: { employees: people.slice((page - 1) * size, page * size) } });
});

void main(
  'PHASE 95 — ERP, HRMS AND PAYROLL CONNECTIONS',
  async () => {
    await new Promise<void>((r) => stub.listen(PORT, '127.0.0.1', r));
    const admin = await signIn(A, 'admin@college.edu');
    const principal = await signIn(A, 'principal@college.edu');
    const hod = await signIn(A, 'hod.cse@college.edu');
    await call('/faculty-affiliations/categories/defaults', 'POST', admin.token);
    const x = await person('P95X');
    const y = await person('P95Y');
    const fac = (id: string) => inA(async () => (await Faculty.findById(id).lean()) as any);
    const conn = {
      name: `P95 HR ${stamp}`, purpose: 'HRMS', transport: 'REST', url: `http://127.0.0.1:${PORT}/employees`, authType: 'API_KEY', authHeader: 'X-HR-Key', secret: SECRET, itemsPath: 'data.employees',
      paging: { mode: 'PAGE', param: 'page', sizeParam: 'size', size: 2 }, createPeople: true, valueMap: { COMP: 'CSE', Permanent: 'REGULAR' },
      mapping: [['employeeId', 'empNo'], ['externalId', 'id'], ['name', 'name'], ['email', 'mail'], ['phone', 'mobile'], ['department', 'dept.code'], ['designation', 'title'], ['classification', 'category'], ['employmentStatus', 'state'], ['effectiveDate', 'changed']].map(([field, source]) => ({ field, source })),
    };
    const row = (p: { employeeId: string; name: string; email: string }, over: object = {}) => ({ id: `H-${p.employeeId}`, empNo: p.employeeId, name: p.name, mail: p.email, mobile: '9876543210', dept: { code: 'COMP' }, title: 'Assistant Professor', salary: 90000, bankAccount: '123456', ...over });
    const sync = (id: string, t = admin.token) => call(`${E}/${id}/sync`, 'POST', t, { mode: 'FULL', wait: true });

    section('1. Who may set one up, and what is refused');
    assert((await call(E, 'GET', hod.token)).status === 403 && (await call(E, 'GET', x.token)).status === 403, 'Only the Administrator and Principal manage connections');
    const inner = await call(E, 'POST', admin.token, { ...conn, url: 'https://10.0.0.8/hr' });
    assert(inner.status === 400 && /private network/.test(inner.data.message), 'An address inside the server’s network is refused', inner.data);
    assert((await call(E, 'POST', admin.token, { ...conn, url: 'http://hr.example.com/x' })).status === 400, 'Only https is accepted');
    assert((await call(E, 'POST', admin.token, { ...conn, mapping: [...conn.mapping, { field: 'joiningDate', source: 'bankAccount' }] })).status === 400, 'A bank column cannot be mapped');
    assert(['basicPay', 'PAN', 'Net Salary', 'bank_account', 'taxId', 'Aadhaar'].every(isBlockedSource) && !['designation', 'panel', 'payGrade', 'Company'].some(isBlockedSource), 'Salary, bank and tax columns are recognised, ordinary ones are not');
    assert(['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:192.168.1.1', 'fd00::1'].every(isPrivateAddress) && !isPrivateAddress('8.8.8.8'), 'Private addresses are recognised');
    const c = await call(E, 'POST', admin.token, conn);
    assert(c.status === 201, 'The connection is saved', c.data);
    const id = c.d?._id;

    section('2. Credentials');
    const listed = await call(E, 'GET', principal.token);
    const stored = await inA(() => ErpConnection.findById(id).select('+secret').lean());
    assert(!c.text.includes(SECRET) && !listed.text.includes(SECRET) && c.d.hasSecret === true && c.d.secret === undefined, 'The credential is never sent back');
    assert(stored!.secret && !stored!.secret.includes(SECRET), 'and is stored encrypted');
    const logs = await inA(async () => JSON.stringify(await AuditLog.find({ module: 'INTEGRATIONS' }).lean()));
    assert(!logs.includes(SECRET) && !logs.includes(stored!.secret!), 'and never reaches the audit log');
    const movedHost = await call(`${E}/${id}`, 'PUT', admin.token, { ...conn, secret: undefined, url: 'https://other.example.com/x' });
    assert(movedHost.status === 400 && /another host/.test(movedHost.data.message), 'It does not follow the connection to another host', movedHost.data);

    section('3. Test and first import');
    people = [row(x), row(y), row({ employeeId: `NEW${stamp}`, name: 'Dr. New Person', email: `new.${stamp}@college.edu` }, { category: 'Permanent' })];
    const t = await call(`${E}/${id}/test`, 'POST', admin.token);
    assert(t.d?.ok === true, 'The connection test succeeds', t.data);
    failNext = 1;
    const s1 = await sync(id);
    assert(s1.d?.status === 'SUCCESS' && s1.d.counts.received === 3 && s1.d.counts.created === 1, 'All pages are read, a busy answer is tried again, and the new person is created', s1.data);
    const created = await inA(() => User.findOne({ employeeId: `NEW${stamp}` }).lean());
    const cf = created && (await inA(() => Faculty.findOne({ userId: created._id }).lean()));
    assert(cf?.facultyCategory === 'REGULAR' && created!.role === 'FACULTY', 'with the classification translated', cf?.facultyCategory);
    const dump = await inA(async () => JSON.stringify([await ErpSyncRun.find({}).lean(), await ErpConflict.find({}).lean(), cf]));
    assert(!/90000|123456/.test(dump), 'Salary and bank values sent along are not kept anywhere');

    section('4. The same data again');
    const users = await inA(() => User.countDocuments({}));
    const s2 = await sync(id);
    assert(s2.d?.counts.unchanged === 3 && s2.d.counts.created === 0 && (await inA(() => User.countDocuments({}))) === users, 'Repeating the sync changes nothing and creates no duplicates', s2.data);
    people[0].empNo = x.employeeId;
    people[1] = row({ ...y, name: `${y.name} Kumar` });
    const s3 = await sync(id);
    assert(s3.d?.counts.updated === 1 && (await fac(y.facultyId)).name === `${y.name} Kumar`, 'An ordinary field owned by the HRMS is updated', s3.data);

    section('5. Approved records are protected');
    const o = await call('/service-records', 'POST', admin.token, { kind: 'DESIGNATION_CHANGE', facultyId: x.facultyId, orderNumber: `P95-${stamp}`, effectiveDate: day(-40), designation: 'Associate Professor', documentIds: [await file(admin)], submit: true });
    await call(`/service-records/${o.d?._id}/decision`, 'POST', principal.token, { action: 'APPROVE' });
    people = [row(x, { title: 'Professor', changed: day(-2) })];
    const s4 = await sync(id);
    assert(s4.d?.counts.conflicts === 1 && (await fac(x.facultyId)).designation === 'Associate Professor', 'A different HRMS value does not overwrite an approved one', s4.data);
    await sync(id);
    const cons = await call(`${E}/conflicts?search=${x.employeeId}`, 'GET', admin.token);
    assert(cons.d?.total === 1 && cons.d.items[0].reason === 'VERIFIED', 'It becomes one difference to decide, however often it is received', cons.data);
    const keep = await call(`${E}/conflicts/${cons.d.items[0]._id}`, 'POST', admin.token, { action: 'KEEP', note: 'Order not issued' });
    await sync(id);
    assert(keep.d?.status === 'KEPT' && (await call(`${E}/conflicts?search=${x.employeeId}`, 'GET', admin.token)).d.total === 0, 'A value someone decided to keep is not asked about again', keep.data);
    people = [row(x, { title: 'Senior Professor', changed: day(-1) })];
    await sync(id);
    const c2 = (await call(`${E}/conflicts?search=${x.employeeId}`, 'GET', admin.token)).d?.items[0];
    const acc = await call(`${E}/conflicts/${c2?._id}`, 'POST', admin.token, { action: 'ACCEPT' });
    const tl = await call(`/service-records/timeline/${x.facultyId}`, 'GET', admin.token);
    assert(acc.d?.status === 'ACCEPTED' && (await fac(x.facultyId)).designation === 'Senior Professor' && tl.d.events.some((e: any) => e.source === 'HRMS'), 'Accepting it adds a service record that says where it came from', [acc.data?.message, tl.d?.events]);
    people = [row(x, { title: 'Senior Professor', state: 'On leave', changed: day(0) })];
    await sync(id);
    assert((await fac(x.facultyId)).employment.status !== 'ON_LEAVE', 'An employment status is never applied by itself');

    section('6. Errors, history, retry');
    people = [row(x, { title: 'Senior Professor' }), row({ employeeId: `BAD${stamp}`, name: 'Dr. Bad', email: `bad.${stamp}@college.edu` }, { dept: { code: 'NODEPT' } })];
    const s5 = await sync(id);
    assert(s5.d?.status === 'PARTIAL' && s5.d.failedRows.some((f: any) => /Unknown department/.test(f.error)), 'One bad row does not stop the others', s5.data);
    assert(s5.d.failedRows.every((f: any) => f.data === undefined), 'The log shows the problem, not the stored values');
    await call(`${E}/${id}`, 'PUT', admin.token, { ...conn, secret: undefined, valueMap: { ...conn.valueMap, NODEPT: 'CSE' } });
    const rt = await call(`${E}/runs/${s5.d._id}/retry`, 'POST', admin.token);
    assert(rt.d?.trigger === 'RETRY' && rt.d.counts.created === 1, 'After the cause is fixed the failed row is tried again', rt.data);
    assert((await call(`${E}/runs/${s5.d._id}/retry`, 'POST', admin.token)).status === 400, 'and then nothing is left to retry');
    const broken = await call(E, 'POST', admin.token, { ...conn, name: `P95 Broken ${stamp}`, url: `http://127.0.0.1:${PORT}/broken`, everyHours: 1 });
    const red = await call(E, 'POST', admin.token, { ...conn, name: `P95 Redirect ${stamp}`, url: `http://127.0.0.1:${PORT}/redirect` });
    assert(/redirects/.test((await call(`${E}/${red.d?._id}/test`, 'POST', admin.token)).d?.message), 'Redirects are not followed');
    const due = await inA(() => erpSyncService.runDue());
    assert(due.some((d) => d.includes('Broken') && d.includes('failed')), 'The schedule runs connections whose interval has passed and records the failure', due);
    assert((await inA(() => erpSyncService.runDue())).length === 0, 'and does not run them again before it is time');
    const hist = await call(`${E}/runs?connectionId=${broken.d?._id}`, 'GET', admin.token);
    assert(hist.d?.items[0]?.status === 'FAILED' && hist.d.items[0].trigger === 'SCHEDULED' && hist.d.items[0].error, 'The history shows it', hist.data);

    section('7. Files and data sent by the other system');
    const fileConn = await call(E, 'POST', admin.token, { name: `P95 File ${stamp}`, purpose: 'HRMS', transport: 'FILE', mapping: [{ field: 'employeeId', source: 'Emp No' }, { field: 'phone', source: 'Mobile' }] });
    const form = (body: string) => {
      const f = new FormData();
      f.append('file', new Blob([body], { type: 'text/csv' }), 'hr.csv');
      return f;
    };
    const csv = `Emp No,Mobile,Salary\n${y.employeeId},9000000001,5000\n${y.employeeId},9000000002,1\nNOBODY9,9000000003,1\n`;
    const pv = await call(`${E}/${fileConn.d?._id}/preview`, 'POST', admin.token, undefined, { form: form(csv) });
    const phone = async () => (await inA(() => User.findById(y.id).lean()))!.phone;
    assert(pv.d?.counts.updated === 1 && pv.d.counts.failed === 2 && (await phone()) === '9876543210', 'A file is checked first and nothing is saved', pv.data);
    const im = await call(`${E}/${fileConn.d?._id}/import`, 'POST', admin.token, undefined, { form: form(csv) });
    assert(im.d?.status === 'PARTIAL' && (await phone()) === '9000000001', 'Importing applies the good rows', im.data);
    const tpl = await call(`${E}/${fileConn.d?._id}/template`, 'GET', admin.token);
    assert(tpl.text.trim() === 'Emp No,Mobile', 'A template with the right columns can be downloaded', tpl.text);
    const keyRes = await call('/governance/api-keys', 'POST', admin.token, { name: `P95 key ${stamp}`, scopes: ['PAYROLL'] });
    const key = JSON.stringify(keyRes.data).match(/"(?:key|token|secret)":"([^"]+)"/)?.[1] ?? '';
    const pay = await call(E, 'POST', admin.token, { name: `P95 Payroll ${stamp}`, purpose: 'PAYROLL', transport: 'PUSH', mapping: [{ field: 'employeeId', source: 'emp' }, { field: 'payrollReference', source: 'ref' }, { field: 'payGrade', source: 'grade' }, { field: 'payrollStatus', source: 'status' }] });
    const push = (cid: string, mode: string, k = key) => call(`/erp/v1/connections/${cid}/${mode}`, 'POST', undefined, { rows: [{ emp: x.employeeId, ref: 'PR-1', grade: '13A', status: 'Active', netPay: 70000, bank: 'X' }] }, { headers: { Authorization: `Bearer ${k}`, 'X-API-Key': k } });
    assert(key && pay.status === 201, 'A payroll connection and a key with only the payroll scope are made', [keyRes.data?.message, pay.data?.message]);
    assert([401, 403].includes((await push(pay.d?._id, 'commit', 'wrong')).status), 'A wrong key is refused');
    const p1 = await push(pay.d?._id, 'commit');
    assert(p1.d?.counts?.created === 1, 'The payroll system sends its references', p1.data);
    const p2 = await push(pay.d?._id, 'commit');
    assert(p2.d?.counts?.unchanged === 1, 'Sending them again changes nothing', p2.data);
    const fx = await call(E, 'POST', admin.token, { name: `P95 Push HR ${stamp}`, purpose: 'HRMS', transport: 'PUSH', mapping: [{ field: 'employeeId', source: 'emp' }] });
    assert((await push(fx.d?._id, 'commit')).status === 403, 'A payroll key cannot send staff data');
    const pl = await call(`${E}/payroll`, 'GET', admin.token);
    assert(pl.d?.total === 1 && !/70000|netPay|bank|13A/i.test(pl.text), 'No salary or bank data is stored, and no pay grade while the institution does not record it', pl.data);
    assert((await call(`${E}/payroll`, 'GET', hod.token)).status === 403, 'Payroll references are for the Administrator and Principal');

    section('8. Switching off, isolation, audit');
    await call(`${E}/${id}/status`, 'POST', admin.token, { status: 'DISABLED' });
    assert((await sync(id)).status === 409, 'A disabled connection does not run');
    await call(`${E}/${id}/status`, 'POST', admin.token, { status: 'REVOKED' });
    const gone = await inA(() => ErpConnection.findById(id).select('+secret').lean());
    assert(!gone!.secret && !gone!.hasSecret, 'Revoking destroys the stored credential');
    const ab = await signIn(B, 'admin@college.edu');
    const lb = await call(E, 'GET', ab.token, undefined, { tenant: 'testb' });
    assert(lb.status === 200 && lb.d.connections.length === 0, 'Another institution sees none of the connections', lb.data?.message);
    assert((await call(`${E}/${id}/test`, 'POST', ab.token, undefined, { tenant: 'testb' })).status === 404, 'and cannot use one by its id');
    assert((await runInTenant(B, () => ErpSyncRun.countDocuments({}))) === 0, 'Nothing ran in the other institution');
    const h = await inA(() => erpSyncService.health());
    assert(Object.values(h).every((v) => v === null || typeof v === 'number' || v instanceof Date || typeof v === 'string') && !JSON.stringify(h).includes('P95'), 'The platform sees counts and state only', h);
    const acts = new Set((await inA(() => AuditLog.find({ module: 'INTEGRATIONS' }).select('action').lean())).map((a: any) => a.action));
    const want = ['ERP_CONNECTION_CREATED', 'ERP_CONNECTION_UPDATED', 'ERP_CONNECTION_TESTED', 'ERP_SYNC_FINISHED', 'ERP_CONFLICT_RESOLVED', 'ERP_CONNECTION_REVOKED', 'PAYROLL_REFERENCES_VIEWED'];
    assert(want.every((a) => acts.has(a)), 'All of it is audited', want.filter((a) => !acts.has(a)));
  },
  async () => {
    stub.close();
    const extra = await User.find({ employeeId: { $in: [`NEW${stamp}`, `BAD${stamp}`] } }).select('_id').lean();
    const ids = extra.map((u) => u._id);
    await Faculty.deleteMany({ userId: { $in: ids } });
    await User.deleteMany({ _id: { $in: ids } });
    await ServiceRecord.deleteMany({ userId: { $in: ids } });
    await Promise.all([ErpConnection.deleteMany({}), ErpSyncRun.deleteMany({}), ErpConflict.deleteMany({}), ErpLink.deleteMany({}), PayrollReference.deleteMany({}), ApiKey.deleteMany({ name: { $regex: stamp } })]);
  }
);
