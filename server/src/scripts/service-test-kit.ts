/** Shared by the service record, contribution and ERP suites (phases 93 to 95) */
import mongoose, { Types } from 'mongoose';
import fs from 'fs';
import dotenv from 'dotenv';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { DocumentRecord } from '../models/Document.js';
import { ServiceRecord, ServicePolicy } from '../models/ServiceRecord.js';
import { InstitutionalContribution, InstitutionalUnit } from '../models/InstitutionalContribution.js';
import { runInTenant, type TenantContext } from '../tenancy/context.js';
import { tenantDbName } from '../tenancy/dbNames.js';
import { generateToken } from '../utils/jwt.js';
import { hashPassword } from '../utils/password.js';

dotenv.config();
const ROOT = process.env.TEST_API_ROOT || 'http://localhost:5055/api';
export const A: TenantContext = { code: 'testa', dbName: tenantDbName('testa'), institutionId: '' };
export const B: TenantContext = { code: 'testb', dbName: tenantDbName('testb'), institutionId: '' };
export const inA = <R>(fn: () => Promise<R>) => runInTenant(A, fn);
export const stamp = String(Date.now()).slice(-6);

let passed = 0;
let failed = 0;
export function assert(ok: unknown, name: string, detail?: unknown) {
  if (ok) {
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 700)}` : ''}`);
    failed++;
  }
}
export const section = (t: string) => console.log(`\n--- ${t} ---`);

export interface Answer { status: number; data: any; d: any; headers: Headers; text: string }
export async function call(p: string, method = 'GET', token?: string, json?: unknown, o: { tenant?: string; form?: FormData; headers?: Record<string, string> } = {}): Promise<Answer> {
  const res = await fetch(`${ROOT}/t/${o.tenant ?? 'testa'}${p}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...o.headers },
    body: o.form ?? (json === undefined ? undefined : JSON.stringify(json)),
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, data, d: data?.data, headers: res.headers, text };
}

export interface Person { id: string; facultyId: string; token: string; name: string; email: string; employeeId: string }
export const tokenFor = (u: any) => generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as never);
export async function signIn(ctx: TenantContext, email: string): Promise<Person> {
  return runInTenant(ctx, async () => {
    const u = await User.findOne({ email }).lean();
    if (!u) throw new Error(`No user ${email}`);
    const f = await Faculty.findOne({ userId: u._id }).select('_id').lean();
    return { id: String(u._id), facultyId: String(f?._id ?? ''), token: tokenFor(u), name: u.name, email, employeeId: u.employeeId };
  });
}

const made: { users: Types.ObjectId[]; faculty: Types.ObjectId[] } = { users: [], faculty: [] };
export async function person(tag: string, deptCode = 'CSE', designation = 'Assistant Professor'): Promise<Person> {
  return inA(async () => {
    const dept = await Department.findOne({ code: deptCode }).lean();
    if (!dept) throw new Error(`Department ${deptCode} missing`);
    const name = `Dr. ${tag} ${stamp}`;
    const email = `${tag.toLowerCase()}.${stamp}@college.edu`;
    const employeeId = `${tag.toUpperCase()}${stamp}`;
    const u = await User.create({ employeeId, name, email, phone: '9876543210', role: 'FACULTY', status: 'ACTIVE', departmentId: dept._id, designation, passwordHash: await hashPassword(`T#Pw${stamp}!a`), lastLogin: new Date(), emailVerified: true } as never);
    const f = await Faculty.create({ userId: u._id, departmentId: dept._id, employeeId, name, designation } as never);
    made.users.push(u._id);
    made.faculty.push(f._id);
    return { id: String(u._id), facultyId: String(f._id), token: tokenFor(u), name, email, employeeId };
  });
}

let n = 0;
const uploaded: string[] = [];
export async function file(p: Person, title = 'Order'): Promise<string> {
  const f = new FormData();
  f.append('file', new Blob([new Uint8Array(Buffer.from(`%PDF-1.4\n% ${stamp}-${p.id}-${++n}\n1 0 obj << >> endobj\n%%EOF`))], { type: 'application/pdf' }), 'order.pdf');
  f.append('title', title);
  f.append('documentType', 'CERTIFICATE');
  const r = await call('/documents/upload', 'POST', p.token, undefined, { form: f });
  const id = r.d?._id ?? r.d?.document?._id;
  if (!id) throw new Error(`Upload failed: ${r.status} ${r.text.slice(0, 300)}`);
  uploaded.push(String(id));
  return String(id);
}

export async function main(title: string, body: () => Promise<void>, cleanup: () => Promise<void> = async () => undefined) {
  console.log(`================================================================\n  ${title}\n================================================================`);
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/kpriet-fms-test');
  try {
    await body();
  } catch (e) {
    failed++;
    console.error('  ✗ FAIL: suite crashed:', e);
  } finally {
    await inA(async () => {
      await cleanup();
      for (const d of await DocumentRecord.find({ _id: { $in: uploaded } }).lean()) if (d.storagePath) fs.rmSync(d.storagePath, { force: true });
      await DocumentRecord.deleteMany({ _id: { $in: uploaded } });
      await ServiceRecord.deleteMany({ facultyId: { $in: made.faculty } });
      await InstitutionalContribution.deleteMany({ facultyId: { $in: made.faculty } });
      await InstitutionalUnit.deleteMany({ name: { $regex: stamp } });
      await ServicePolicy.deleteMany({});
      await Faculty.deleteMany({ _id: { $in: made.faculty } });
      await User.deleteMany({ _id: { $in: made.users } });
    }).catch((e) => console.error('cleanup:', e));
    await mongoose.disconnect();
  }
  console.log(`\n  RESULTS: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
