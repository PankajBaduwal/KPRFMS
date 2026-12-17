import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import {
  ErpConnection,
  ErpSyncRun,
  ErpConflict,
  ErpLink,
  PayrollReference,
  ERP_AUTH_TYPES,
  ERP_FIELDS,
  ERP_PAGING,
  ERP_PURPOSES,
  ERP_TRANSPORTS,
  FIELD_OWNERS,
  isBlockedSource,
  type ErpPurpose,
  type FieldOwner,
  type IErpConnection,
  type IErpConflict,
  type IErpSyncRun,
} from '../models/ErpConnection.js';
import { EMPLOYMENT_STATUSES, SETTABLE_STATUSES, type EmploymentStatus, type IServiceRecord } from '../models/ServiceRecord.js';
import { SystemMasterItem, MASTER_CATEGORIES } from '../models/SystemMasterItem.js';
import { Department } from '../models/Department.js';
import { Faculty } from '../models/Faculty.js';
import { User } from '../models/User.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { encryptSecret, decryptSecret } from '../utils/totp.js';
import { recordAudit } from '../audit/auditLogger.js';
import { adminService } from './admin.service.js';
import { assignmentService } from './assignment.service.js';
import { allowedEmailDomains, emailInDomains } from './institution-domains.js';
import { cellText, readWorkbook } from './faculty-import.service.js';
import { serviceRecordService } from './service-record.service.js';
import { notifyPeople, servicePolicy, type Actor } from './approval-steps.js';
import { checkErpUrl, erpGet } from './erp-http.js';

/**
 * One pipeline for everything an ERP, HRMS or payroll system sends: read (REST, file or push) →
 * map → check → compare → apply or raise a conflict. Running it twice with the same data changes
 * nothing the second time. Values that come from approved service records or a verified profile
 * are never overwritten; a person decides.
 */

const EDITORS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL];
const MAX_ROWS = 10_000;
const MAX_PAGES = 200;
const KEEP_FAILED = 500;
const LOCK_MS = 30 * 60_000;
const txt = (n: number) => z.string().trim().max(n);

export const connectionInput = z.object({
  name: txt(80).min(2),
  purpose: z.enum(ERP_PURPOSES),
  provider: txt(80).optional(),
  transport: z.enum(ERP_TRANSPORTS),
  url: txt(500).optional(),
  authType: z.enum(ERP_AUTH_TYPES).default('NONE'),
  authHeader: txt(60).regex(/^[A-Za-z0-9-]*$/, 'Header names have letters, digits and hyphens only').optional(),
  authUser: txt(120).optional(),
  /** Written only: leave out to keep the stored one */
  secret: z.string().min(1).max(2000).optional(),
  itemsPath: txt(120).optional(),
  paging: z.object({ mode: z.enum(ERP_PAGING), param: txt(40).optional(), sizeParam: txt(40).optional(), size: z.number().int().min(1).max(1000).optional(), cursorPath: txt(120).optional() }).default({ mode: 'NONE' }),
  sinceParam: txt(40).optional(),
  mapping: z.array(z.object({ field: txt(40), source: txt(120).min(1) })).min(1).max(20),
  owners: z.record(z.string(), z.enum(FIELD_OWNERS)).default({}),
  valueMap: z.record(z.string().max(120), z.string().max(120)).default({}),
  createPeople: z.boolean().default(false),
  everyHours: z.number().int().min(0).max(720).default(0),
});
export const runQuery = z.object({
  connectionId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  status: z.enum(['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const conflictQuery = z.object({
  connectionId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  status: z.enum(['OPEN', 'ACCEPTED', 'KEPT', 'WITHDRAWN']).default('OPEN'),
  search: txt(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const conflictDecision = z.object({ action: z.enum(['ACCEPT', 'KEEP']), effectiveDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date').optional(), note: txt(500).optional() });

type Row = Record<string, string>;
type Counts = IErpSyncRun['counts'];
type Outcome = 'created' | 'updated' | 'unchanged';
interface PlanRow {
  ref: string;
  outcome: Outcome | 'conflict' | 'failed';
  changes: Array<{ field: string; from: string; to: string; decision: 'APPLY' | 'CONFLICT' | 'IGNORED' }>;
  error?: string;
}
const emptyCounts = (): Counts => ({ received: 0, created: 0, updated: 0, unchanged: 0, conflicts: 0, failed: 0 });
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const iso = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : '');
const rx = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/** Accepts 2024-07-01, 01/07/2024 and 01-07-2024 (day first) */
export function readDate(v: string): string {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  const s = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v.slice(0, 10);
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== s) throw new Error(`"${v}" is not a date; use YYYY-MM-DD or DD/MM/YYYY`);
  return s;
}

/** Own properties only, so a path can never reach into the object's prototype */
function at(value: unknown, path: string): unknown {
  let v = value;
  for (const k of path.split('.')) {
    if (v === null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, k)) return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return v;
}

class ErpSyncService {
  assertEditor(user: Actor) {
    if (!EDITORS.includes(user.role)) throw AppError.forbidden('Only the Administrator or Principal can manage ERP and HRMS connections.');
  }

  private view(c: IErpConnection) {
    const { secret: _s, lockUntil, ...rest } = c;
    return { ...rest, running: Boolean(lockUntil && +lockUntil > Date.now()), nextSyncAt: c.status === 'ACTIVE' && c.transport === 'REST' && c.everyHours ? new Date(+(c.lastSyncAt ?? new Date()) + (c.lastSyncAt ? c.everyHours * 3_600_000 : 0)) : undefined };
  }

  // ───────── connections ─────────

  async list() {
    const [rows, open] = await Promise.all([ErpConnection.find({}).sort({ name: 1 }).lean(), ErpConflict.aggregate([{ $match: { status: 'OPEN' } }, { $group: { _id: '$connectionId', n: { $sum: 1 } } }])]);
    const n = new Map(open.map((o) => [String(o._id), o.n as number]));
    return { connections: rows.map((c) => ({ ...this.view(c), openConflicts: n.get(String(c._id)) ?? 0 })), fields: ERP_FIELDS, transports: ERP_TRANSPORTS, authTypes: ERP_AUTH_TYPES, paging: ERP_PAGING, owners: FIELD_OWNERS };
  }

  private async find(id: string, withSecret = false) {
    const c = Types.ObjectId.isValid(id) ? await ErpConnection.findById(id).select(withSecret ? '+secret' : '') : null;
    if (!c) throw AppError.notFound('Connection not found.');
    return c;
  }

  /** Which key scope a pushed connection needs; an unknown id is treated like any other, so ids cannot be probed */
  async purposeOf(id: string): Promise<ErpPurpose> {
    const c = Types.ObjectId.isValid(id) ? await ErpConnection.findById(id).select('purpose').lean() : null;
    return c?.purpose ?? 'HRMS';
  }

  private check(input: z.infer<typeof connectionInput>) {
    const fields = ERP_FIELDS[input.purpose];
    const seen = new Set<string>();
    for (const m of input.mapping) {
      if (!fields.some((f) => f.key === m.field)) throw AppError.badRequest(`"${m.field}" is not a field this connection can fill.`);
      if (seen.has(m.field)) throw AppError.badRequest(`"${m.field}" is mapped twice.`);
      seen.add(m.field);
      if (isBlockedSource(m.source)) throw AppError.badRequest(`"${m.source}" looks like salary, bank or tax data, which is never imported.`);
    }
    if (!seen.has('employeeId')) throw AppError.badRequest('Map the Employee ID column.');
    if (input.purpose === 'PAYROLL' && input.createPeople) throw AppError.badRequest('A payroll connection cannot create people.');
    for (const k of Object.keys(input.owners)) if (!fields.some((f) => f.key === k && f.owner)) throw AppError.badRequest(`"${k}" has no owner setting.`);
    if (input.owners.employmentStatus === 'HRMS') throw AppError.badRequest('Employment status changes only through a service record, so it cannot be applied without a decision.');
    if (input.transport === 'REST') {
      if (!input.url) throw AppError.badRequest('Enter the address to read from.');
      checkErpUrl(input.url);
      if (input.authType === 'BASIC' && !input.authUser) throw AppError.badRequest('Enter the user name.');
      if (input.paging.mode !== 'NONE' && !input.paging.param) throw AppError.badRequest('Enter the name of the paging parameter.');
      if (input.paging.mode === 'CURSOR' && !input.paging.cursorPath) throw AppError.badRequest('Enter where the next cursor is found in the answer.');
      if (input.paging.mode === 'OFFSET' && !input.paging.size) throw AppError.badRequest('Enter the page size.');
    } else if (input.everyHours) throw AppError.badRequest('Only a REST connection can run on a schedule.');
  }

  async create(input: z.infer<typeof connectionInput>, user: Actor, req?: Request) {
    this.assertEditor(user);
    this.check(input);
    if (await ErpConnection.exists({ name: input.name })) throw AppError.conflict('Another connection already has this name.');
    const { secret, ...rest } = input;
    if (rest.transport === 'REST' && rest.authType !== 'NONE' && !secret) throw AppError.badRequest('Enter the key, token or password.');
    const doc = await ErpConnection.create({ ...rest, ...(secret ? { secret: encryptSecret(secret) } : {}), hasSecret: Boolean(secret), createdBy: new Types.ObjectId(user.id), createdByName: user.name ?? '' } as never);
    await this.audit('ERP_CONNECTION_CREATED', String(doc._id), user, { name: input.name, purpose: input.purpose, transport: input.transport }, req);
    return this.view((await ErpConnection.findById(doc._id).lean())!);
  }

  async update(id: string, input: z.infer<typeof connectionInput>, user: Actor, req?: Request) {
    this.assertEditor(user);
    const c = await this.find(id);
    if (c.status === 'REVOKED') throw AppError.conflict('A revoked connection cannot be changed. Create a new one.');
    if (input.purpose !== c.purpose) throw AppError.badRequest('The purpose of a connection cannot be changed.');
    this.check(input);
    if (await ErpConnection.exists({ name: input.name, _id: { $ne: c._id } } as never)) throw AppError.conflict('Another connection already has this name.');
    const { secret, ...rest } = input;
    // A stored credential belongs to the address it was given for; it must not follow a new one
    const moved = c.hasSecret && input.transport === 'REST' && new URL(input.url!).host !== (c.url ? new URL(c.url).host : '');
    const keep = input.authType !== 'NONE' && c.hasSecret && !moved;
    if (input.transport === 'REST' && input.authType !== 'NONE' && !secret && !keep) throw AppError.badRequest(moved ? 'The address is on another host. Enter the key, token or password again.' : 'Enter the key, token or password.');
    const before = this.view(c.toObject() as IErpConnection);
    await ErpConnection.updateOne(
      { _id: c._id },
      secret ? { $set: { ...rest, secret: encryptSecret(secret), hasSecret: true } } : keep ? { $set: rest } : { $set: { ...rest, hasSecret: false }, $unset: { secret: 1 } }
    );
    await this.audit('ERP_CONNECTION_UPDATED', id, user, { name: input.name, credentialChanged: Boolean(secret), before: { url: before.url, mapping: before.mapping, owners: before.owners, everyHours: before.everyHours } }, req);
    return this.view((await ErpConnection.findById(c._id).lean())!);
  }

  async setStatus(id: string, status: 'ACTIVE' | 'DISABLED' | 'REVOKED', user: Actor, req?: Request) {
    this.assertEditor(user);
    const c = await this.find(id);
    if (c.status === 'REVOKED') throw AppError.conflict('This connection has been revoked. Create a new one.');
    // Revoking destroys the stored credential; the history stays
    await ErpConnection.updateOne({ _id: c._id }, status === 'REVOKED' ? { $set: { status, hasSecret: false, everyHours: 0 }, $unset: { secret: 1 } } : { $set: { status } });
    await this.audit(`ERP_CONNECTION_${status}`, id, user, { name: c.name }, req);
    return this.view((await ErpConnection.findById(c._id).lean())!);
  }

  // ───────── reading from the other system ─────────

  private headers(c: IErpConnection): Record<string, string> {
    if (c.authType === 'NONE' || !c.secret) return {};
    const secret = decryptSecret(c.secret);
    if (c.authType === 'BEARER') return { Authorization: `Bearer ${secret}` };
    if (c.authType === 'BASIC') return { Authorization: `Basic ${Buffer.from(`${c.authUser ?? ''}:${secret}`).toString('base64')}` };
    return { [c.authHeader || 'X-API-Key']: secret };
  }

  private items(body: unknown, path?: string): unknown[] {
    const list = path ? at(body, path) : body;
    if (!Array.isArray(list)) throw new AppError(path ? `No list was found at "${path}" in the answer.` : 'The answer is not a list. Enter where the list is found in it.', 502, 'ERP_UNEXPECTED_ANSWER');
    return list;
  }

  private async pull(c: IErpConnection, since?: Date, firstPageOnly = false): Promise<unknown[]> {
    const headers = this.headers(c);
    const { mode, param, sizeParam, size, cursorPath } = c.paging ?? { mode: 'NONE' };
    const out: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const u = new URL(c.url!);
      if (since && c.sinceParam) u.searchParams.set(c.sinceParam, since.toISOString());
      if (sizeParam && size) u.searchParams.set(sizeParam, String(size));
      if (mode === 'PAGE') u.searchParams.set(param!, String(page + 1));
      if (mode === 'OFFSET') u.searchParams.set(param!, String(page * size!));
      if (mode === 'CURSOR' && cursor) u.searchParams.set(param!, cursor);
      const body = await erpGet(u, headers, firstPageOnly ? 1 : undefined);
      const items = this.items(body, c.itemsPath);
      out.push(...items);
      if (firstPageOnly || mode === 'NONE' || !items.length) return out;
      if (out.length > MAX_ROWS) throw new AppError(`More than ${MAX_ROWS} people were sent in one sync.`, 502, 'ERP_TOO_LARGE');
      if (size && sizeParam && mode !== 'CURSOR' && items.length < size) return out;
      if (mode === 'CURSOR') {
        const next = at(body, cursorPath!);
        if (next === undefined || next === null || next === '' || String(next) === cursor) return out;
        cursor = String(next);
      }
    }
    throw new AppError(`The other system sent more than ${MAX_PAGES} pages.`, 502, 'ERP_TOO_LARGE');
  }

  /** Only mapped columns are taken over; everything else in the row is dropped here */
  private map(c: Pick<IErpConnection, 'mapping' | 'purpose'>, raw: unknown): Row {
    const row: Row = {};
    for (const m of c.mapping) {
      if (isBlockedSource(m.source)) continue;
      const own = raw !== null && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, m.source);
      const v = own ? (raw as Record<string, unknown>)[m.source] : at(raw, m.source);
      if (v === undefined || v === null || typeof v === 'object') continue;
      const s = String(v).trim().slice(0, 300);
      if (s) row[m.field] = s;
    }
    return row;
  }

  async test(id: string, user: Actor, req?: Request) {
    this.assertEditor(user);
    const c = (await this.find(id, true)).toObject() as IErpConnection;
    if (c.transport !== 'REST') throw AppError.badRequest('Only a REST connection can be tested. Use the file preview instead.');
    if (c.status === 'REVOKED') throw AppError.conflict('This connection has been revoked.');
    let result: { ok: boolean; message: string; received?: number; fieldsFound?: string[]; fieldsMissing?: string[] };
    try {
      const list = await this.pull(c, undefined, true);
      const found = new Set(list.slice(0, 50).flatMap((r) => Object.keys(this.map(c, r))));
      const missing = c.mapping.map((m) => m.field).filter((f) => !found.has(f));
      result = { ok: list.length === 0 || found.has('employeeId'), message: !list.length ? 'Connected, but the list is empty.' : found.has('employeeId') ? `Connected. ${list.length} people on the first page.` : 'Connected, but the Employee ID column was not found.', received: list.length, fieldsFound: [...found], fieldsMissing: list.length ? missing : [] };
    } catch (e) {
      result = { ok: false, message: errText(e) };
    }
    await this.audit('ERP_CONNECTION_TESTED', id, user, { name: c.name, ok: result.ok, message: result.message }, req);
    return result;
  }

  // ───────── the pipeline ─────────

  private async context(c: IErpConnection) {
    const [departments, classes, policy, domains] = await Promise.all([
      Department.find({ isActive: true }).select('code name').lean(),
      SystemMasterItem.find({ category: MASTER_CATEGORIES.FACULTY_CATEGORY, isActive: true }).select('code name').lean(),
      servicePolicy(),
      allowedEmailDomains(),
    ]);
    const valueMap = new Map(Object.entries(c.valueMap ?? {}).map(([k, v]) => [k.trim().toLowerCase(), String(v).trim()]));
    const pick = <T extends { code: string; name: string }>(list: T[], v: string) => {
      const s = (valueMap.get(v.toLowerCase()) ?? v).toLowerCase();
      return list.find((x) => x.code.toLowerCase() === s || x.name.toLowerCase() === s);
    };
    return { departments, classes, policy, domains, valueMap, pick, deptCode: new Map(departments.map((d) => [String(d._id), d.code])) };
  }

  /** Turns the sent values into ours; throws with every problem of the row */
  private normalise(c: IErpConnection, row: Row, x: Awaited<ReturnType<ErpSyncService['context']>>): Row {
    const out: Row = { ...row };
    const errors: string[] = [];
    const attempt = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        errors.push(errText(e));
      }
    };
    if (!row.employeeId) errors.push('Employee ID is missing');
    else out.employeeId = row.employeeId.toUpperCase();
    for (const f of ERP_FIELDS[c.purpose]) if (f.date && row[f.key]) attempt(() => (out[f.key] = readDate(row[f.key])));
    if (c.purpose === 'HRMS') {
      if (row.department) {
        const d = x.pick(x.departments, row.department);
        if (d) out.department = d.code;
        else errors.push(`Unknown department "${row.department}"`);
      }
      if (row.classification) {
        const k = x.pick(x.classes, row.classification);
        if (k) out.classification = k.code;
        else errors.push(`Unknown classification "${row.classification}"`);
      }
      if (row.employmentStatus) {
        const s = (x.valueMap.get(row.employmentStatus.toLowerCase()) ?? row.employmentStatus).toUpperCase().replace(/[\s-]+/g, '_');
        if ((EMPLOYMENT_STATUSES as readonly string[]).includes(s)) out.employmentStatus = s;
        else errors.push(`Unknown employment status "${row.employmentStatus}"`);
      }
      if (row.phone) {
        out.phone = row.phone.replace(/[\s-]/g, '');
        if (!/^\+?\d{7,15}$/.test(out.phone)) errors.push('Mobile number is not valid');
      }
      if (row.email) {
        out.email = row.email.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email) || !emailInDomains(out.email, x.domains)) errors.push('Email is not an address of this institution');
      }
      if (row.name) out.name = row.name.replace(/\s+/g, ' ');
    }
    if (errors.length) throw new Error(errors.join('; '));
    return out;
  }

  private async one(c: IErpConnection, raw: Row, x: Awaited<ReturnType<ErpSyncService['context']>>, actor: Actor, commit: boolean, req?: Request): Promise<PlanRow> {
    const row = this.normalise(c, raw, x);
    const ext = row.externalId;
    const link = ext ? await ErpLink.findOne({ connectionId: c._id, externalId: ext }).lean() : null;
    const f = (link && (await Faculty.findById(link.facultyId))) || (await Faculty.findOne({ employeeId: row.employeeId }));
    const ref = row.employeeId;
    if (c.purpose === 'PAYROLL') return this.payroll(c, row, f, x.policy.recordPayLevel, commit);
    if (!f) return this.createPerson(c, row, x, actor, commit, req);
    if (!link && ext && commit) await ErpLink.updateOne({ connectionId: c._id, externalId: ext }, { $set: { facultyId: f._id, lastSeenAt: new Date() } }, { upsert: true });
    if (link && commit) await ErpLink.updateOne({ _id: link._id }, { $set: { lastSeenAt: new Date() } });

    const u = await User.findById(f.userId).select('name email phone designation').lean();
    if (!u) throw new Error('This person has no account');
    const managed = Boolean(f.employment?.serviceManaged);
    const current: Row = {
      name: f.name,
      email: u.email,
      phone: u.phone ?? '',
      department: x.deptCode.get(String(f.departmentId)) ?? '',
      designation: f.designation ?? '',
      classification: f.facultyCategory ?? '',
      joiningDate: iso(f.employment?.joiningDate),
      employmentStatus: f.employment?.status ?? '',
    };
    const plan: PlanRow = { ref, outcome: 'unchanged', changes: [] };
    const apply: Row = {};
    for (const def of ERP_FIELDS.HRMS) {
      const to = row[def.key];
      if (!def.owner || !to || to.toLowerCase() === (current[def.key] ?? '').toLowerCase()) continue;
      const owner: FieldOwner = c.owners?.[def.key] ?? def.owner;
      if (owner === 'SYSTEM') {
        plan.changes.push({ field: def.key, from: current[def.key], to, decision: 'IGNORED' });
        continue;
      }
      const verified = ['department', 'designation', 'classification', 'joiningDate', 'employmentStatus'].includes(def.key) ? managed : def.key === 'name' && f.verificationStatus === 'VERIFIED';
      const ask = owner === 'ASK' || def.key === 'email' || def.key === 'employmentStatus';
      if (verified || ask) {
        plan.changes.push({ field: def.key, from: current[def.key], to, decision: 'CONFLICT' });
        continue;
      }
      apply[def.key] = to;
      plan.changes.push({ field: def.key, from: current[def.key], to, decision: 'APPLY' });
    }
    if (commit) {
      if (Object.keys(apply).length) await this.applyFields(f._id, String(f.userId), apply, actor, `${c.name} sync`, req);
      for (const ch of plan.changes) if (ch.decision === 'CONFLICT') {
        const now = new Date();
        const key = { connectionId: c._id, facultyId: f._id, field: ch.field, incoming: ch.to };
        // A difference someone already decided on stays decided; one withdrawn earlier opens again
        await ErpConflict.updateOne(
          key,
          { $set: { current: ch.from, lastSeenAt: now, facultyName: f.name, employeeId: f.employeeId, ...(row.effectiveDate ? { effectiveDate: new Date(row.effectiveDate) } : {}) }, $setOnInsert: { connectionName: c.name, reason: verifiedReason(ch.field, managed, f.verificationStatus), status: 'OPEN', firstSeenAt: now } },
          { upsert: true }
        );
        await ErpConflict.updateOne({ ...key, status: 'WITHDRAWN' }, { $set: { status: 'OPEN' } });
      }
      // Anything the other system no longer disagrees about needs no decision any more
      const still = plan.changes.filter((ch) => ch.decision === 'CONFLICT').map((ch) => ({ field: ch.field, incoming: ch.to }));
      const sent = ERP_FIELDS.HRMS.filter((d) => d.owner && row[d.key]).map((d) => d.key);
      await ErpConflict.updateMany({ connectionId: c._id, facultyId: f._id, status: 'OPEN', field: { $in: sent }, ...(still.length ? { $nor: still } : {}) } as never, { $set: { status: 'WITHDRAWN' } });
      // An accepted value that the other system sends again after we moved on is a new difference
      for (const s of still) await ErpConflict.updateOne({ connectionId: c._id, facultyId: f._id, ...s, status: 'ACCEPTED', $or: [{ effectiveDate: null }, { effectiveDate: { $lte: new Date() } }] } as never, { $set: { status: 'OPEN' }, $unset: { resolvedAt: 1, resolvedByName: 1 } });
    }
    const waiting = plan.changes.some((ch) => ch.decision === 'CONFLICT') && (!commit || (await ErpConflict.exists({ connectionId: c._id, facultyId: f._id, status: 'OPEN' })));
    plan.outcome = Object.keys(apply).length ? 'updated' : waiting ? 'conflict' : 'unchanged';
    return plan;
  }

  private async applyFields(facultyId: Types.ObjectId, userId: string, v: Row, actor: Actor, source: string, req?: Request) {
    if (v.department) {
      const d = await Department.findOne({ code: v.department }).select('_id').lean();
      await assignmentService.apply(userId, { departmentId: String(d!._id) }, { id: actor.id, label: source }, {}, req);
    }
    const user: Record<string, unknown> = {};
    const fac: Record<string, unknown> = {};
    if (v.name) user.name = fac.name = v.name;
    if (v.phone) user.phone = v.phone;
    if (v.designation) user.designation = fac.designation = v.designation;
    if (v.classification) {
      fac.facultyCategory = v.classification;
      fac['employment.employmentType'] = ['REGULAR', 'CONTRACT', 'ADJUNCT', 'VISITING', 'PART_TIME'].includes(v.classification) ? v.classification : 'OTHER';
    }
    if (v.joiningDate) fac['employment.joiningDate'] = new Date(v.joiningDate);
    if (Object.keys(user).length) await User.updateOne({ _id: userId }, { $set: user });
    if (Object.keys(fac).length) await Faculty.updateOne({ _id: facultyId }, { $set: fac });
    await recordAudit({ userId: actor.id, action: 'ERP_PROFILE_UPDATED', module: 'INTEGRATIONS', resource: 'Faculty', resourceId: String(facultyId), details: { source, fields: Object.keys(v) }, newState: v, req } as never);
  }

  private async createPerson(c: IErpConnection, row: Row, x: Awaited<ReturnType<ErpSyncService['context']>>, actor: Actor, commit: boolean, req?: Request): Promise<PlanRow> {
    if (!c.createPeople) throw new Error(`No faculty member has employee ID ${row.employeeId}`);
    const missing = (['name', 'email', 'department'] as const).filter((k) => !row[k]);
    if (missing.length) throw new Error(`Cannot create ${row.employeeId}: ${missing.join(', ')} missing`);
    if (!/^[A-Z0-9-]{3,20}$/.test(row.employeeId)) throw new Error('Employee ID must be 3-20 letters, numbers or hyphens');
    const clash = await User.findOne({ $or: [{ email: row.email }, { employeeId: row.employeeId }] }).select('email').lean();
    if (clash) throw new Error(clash.email === row.email ? 'The email already belongs to another account' : 'The employee ID belongs to an account without a faculty profile');
    const plan: PlanRow = { ref: row.employeeId, outcome: 'created', changes: ['name', 'email', 'department', 'designation', 'classification', 'joiningDate'].filter((k) => row[k]).map((k) => ({ field: k, from: '', to: row[k], decision: 'APPLY' })) };
    if (!commit) return plan;
    const d = x.departments.find((y) => y.code === row.department)!;
    const { user } = await adminService.createUser({ employeeId: row.employeeId, name: row.name, email: row.email, role: ROLES.FACULTY, departmentId: String(d._id), designation: row.designation || 'Assistant Professor', phone: row.phone, status: 'ACTIVE' } as never, actor.id, req);
    const f = await Faculty.findOne({ userId: user!._id }).select('_id').lean();
    if (!f) throw new Error('The faculty profile was not created');
    const rest = Object.fromEntries(['classification', 'joiningDate'].filter((k) => row[k]).map((k) => [k, row[k]]));
    if (Object.keys(rest).length) await this.applyFields(f._id, String(user!._id), rest, actor, `${c.name} sync`, req);
    if (row.externalId) await ErpLink.updateOne({ connectionId: c._id, externalId: row.externalId }, { $set: { facultyId: f._id, lastSeenAt: new Date() } }, { upsert: true });
    return plan;
  }

  private async payroll(c: IErpConnection, row: Row, f: { _id: Types.ObjectId; name: string; employeeId: string } | null, payLevels: boolean, commit: boolean): Promise<PlanRow> {
    if (!f) throw new Error(`No faculty member has employee ID ${row.employeeId}`);
    const before = (await PayrollReference.findOne({ facultyId: f._id }).lean()) as Record<string, unknown> | null;
    const set: Record<string, unknown> = {};
    const plan: PlanRow = { ref: row.employeeId, outcome: 'unchanged', changes: [] };
    for (const def of ERP_FIELDS.PAYROLL) {
      const v = row[def.key];
      if (def.key === 'employeeId' || !v) continue;
      const from = def.date ? iso(before?.[def.key]) : String(before?.[def.key] ?? '');
      if (def.key === 'payGrade' && !payLevels) {
        plan.changes.push({ field: def.key, from: '', to: '(not recorded here)', decision: 'IGNORED' });
        continue;
      }
      const to = v.slice(0, 80);
      if (to === from) continue;
      set[def.key] = def.date ? new Date(to) : to;
      plan.changes.push({ field: def.key, from, to, decision: 'APPLY' });
    }
    plan.outcome = !Object.keys(set).length ? 'unchanged' : before ? 'updated' : 'created';
    if (commit && Object.keys(set).length) await PayrollReference.updateOne({ facultyId: f._id }, { $set: { ...set, employeeId: f.employeeId, facultyName: f.name, connectionId: c._id, connectionName: c.name } }, { upsert: true });
    return plan;
  }

  /** Checks rows without saving anything */
  private async preview(c: IErpConnection, rows: Row[], actor: Actor) {
    const x = await this.context(c);
    const counts = emptyCounts();
    const out: PlanRow[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      counts.received++;
      const p = await this.guarded(seen, r, () => this.one(c, r, x, actor, false));
      this.tally(counts, p);
      out.push(p);
    }
    return { counts, rows: out.slice(0, 500) };
  }

  private async guarded(seen: Set<string>, r: Row, fn: () => Promise<PlanRow>): Promise<PlanRow> {
    const key = (r.employeeId ?? '').toUpperCase();
    if (key && seen.has(key)) return { ref: key, outcome: 'failed', changes: [], error: 'The same employee ID appears more than once; only the first row was read' };
    seen.add(key);
    try {
      return await fn();
    } catch (e) {
      return { ref: key || '(no ID)', outcome: 'failed', changes: [], error: errText(e) };
    }
  }

  private tally(counts: Counts, p: PlanRow) {
    if (p.outcome === 'failed') counts.failed++;
    else if (p.outcome !== 'conflict') counts[p.outcome]++;
    if (p.outcome === 'conflict' || (p.outcome === 'updated' && p.changes.some((c) => c.decision === 'CONFLICT'))) counts.conflicts++;
  }

  /** One run at a time per connection: the lock is taken in the database, so it holds across servers */
  private async start(id: string, o: { trigger: IErpSyncRun['trigger']; mode?: 'FULL' | 'INCREMENTAL'; fileName?: string; retryOf?: Types.ObjectId }, actor: Actor) {
    const now = new Date();
    const c = await ErpConnection.findOneAndUpdate(
      { _id: id, status: 'ACTIVE', $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] } as never,
      { $set: { lockUntil: new Date(+now + LOCK_MS), ...(o.trigger === 'RETRY' ? {} : { lastSyncAt: now }) } },
      { returnDocument: 'after' }
    ).select('+secret').lean();
    if (!c) {
      const found = await this.find(id);
      throw AppError.conflict(found.status !== 'ACTIVE' ? `This connection is ${found.status.toLowerCase()}.` : 'A sync for this connection is already running.');
    }
    const run = await ErpSyncRun.create({ connectionId: c._id, connectionName: c.name, purpose: c.purpose, trigger: o.trigger, mode: o.mode ?? 'FULL', fileName: o.fileName?.slice(0, 200), retryOf: o.retryOf, status: 'RUNNING', counts: emptyCounts(), byName: actor.name ?? 'Schedule', startedAt: now } as never);
    // A run cut off by a restart never reports back; its lock has expired, so it is over
    await ErpSyncRun.updateMany({ connectionId: c._id, status: 'RUNNING', _id: { $ne: run._id } } as never, { $set: { status: 'FAILED', error: 'Interrupted before it finished', finishedAt: now } });
    return { c: c as IErpConnection, run: run.toObject() as IErpSyncRun };
  }

  private async finish(c: IErpConnection, run: IErpSyncRun, actor: Actor, read: () => Promise<Row[]>, req?: Request) {
    const counts = emptyCounts();
    const failed: IErpSyncRun['failedRows'] = [];
    let error: string | undefined;
    try {
      const rows = await read();
      if (rows.length > MAX_ROWS) throw new AppError(`At most ${MAX_ROWS} rows in one sync.`, 400, 'ERP_TOO_LARGE');
      const x = await this.context(c);
      const seen = new Set<string>();
      for (const [i, r] of rows.entries()) {
        counts.received++;
        const p = await this.guarded(seen, r, () => this.one(c, r, x, actor, true, req));
        this.tally(counts, p);
        if (p.outcome === 'failed' && failed.length < KEEP_FAILED) failed.push({ ref: p.ref, data: r, error: p.error ?? 'Failed', attempts: 1 });
        if (i % 25 === 24) await ErpSyncRun.updateOne({ _id: run._id }, { $set: { counts } });
      }
    } catch (e) {
      error = errText(e);
    }
    const status: IErpSyncRun['status'] = error || (counts.failed && counts.failed === counts.received) ? 'FAILED' : counts.failed ? 'PARTIAL' : 'SUCCESS';
    const now = new Date();
    await ErpSyncRun.updateOne({ _id: run._id }, { $set: { status, counts, failedRows: failed, error, finishedAt: now } });
    const bad = status === 'FAILED';
    const summary = error ?? `${counts.failed} of ${counts.received} rows failed`;
    const isSync = run.trigger !== 'RETRY';
    await ErpConnection.updateOne(
      { _id: c._id },
      { $set: { ...(isSync ? { lastStatus: status, failures: bad ? (c.failures ?? 0) + 1 : 0 } : {}), ...(bad && isSync ? { lastError: summary } : {}), ...(!bad && isSync ? { lastSuccessAt: run.startedAt } : {}) }, $unset: { lockUntil: 1, ...(!bad && isSync ? { lastError: 1 } : {}) } }
    );
    await this.audit('ERP_SYNC_FINISHED', String(c._id), actor, { name: c.name, run: String(run._id), trigger: run.trigger, status, counts, error }, req);
    // People hear about a failure once, not on every scheduled attempt
    if (bad && run.trigger === 'SCHEDULED' && (c.failures ?? 0) === 0) {
      const admins = await User.find({ status: 'ACTIVE', role: { $in: EDITORS } } as never).select('_id').lean();
      await notifyPeople(admins.map((a) => String(a._id)), { title: `${c.name} sync failed`, message: summary, url: '/portal/governance?tab=erp', type: 'ERP_CONNECTION', id: String(c._id), kind: 'REJECTED' });
    }
    return (await ErpSyncRun.findById(run._id).lean()) as IErpSyncRun;
  }

  async sync(id: string, o: { mode: 'FULL' | 'INCREMENTAL'; trigger?: 'MANUAL' | 'SCHEDULED'; wait?: boolean }, user: Actor, req?: Request) {
    const found = await this.find(id);
    if (found.transport !== 'REST') throw AppError.badRequest('This connection is filled from a file or by the other system. Upload a file instead.');
    const since = o.mode === 'INCREMENTAL' && found.sinceParam ? found.lastSuccessAt : undefined;
    const { c, run } = await this.start(id, { trigger: o.trigger ?? 'MANUAL', mode: since ? 'INCREMENTAL' : 'FULL' }, user);
    const work = this.finish(c, run, user, async () => (await this.pull(c, since)).map((r) => this.map(c, r)), req);
    if (o.wait) return this.runView(await work);
    work.catch((e) => logger.error(`ERP sync ${c.name}: ${errText(e)}`));
    return this.runView(run);
  }

  async readFile(c: Pick<IErpConnection, 'mapping' | 'purpose'>, file: { buffer: Buffer; originalname: string }): Promise<Row[]> {
    const sheet = await readWorkbook(file.buffer, file.originalname);
    const heads = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, col) => {
      const h = cellText(cell.value).replace(/\s*\*$/, '').toLowerCase();
      if (h && !heads.has(h)) heads.set(h, col);
    });
    const missing = c.mapping.filter((m) => m.field === 'employeeId' && !heads.has(m.source.toLowerCase()));
    if (missing.length) throw AppError.badRequest(`The column "${missing[0].source}" was not found in the first row.`);
    const rows: Row[] = [];
    sheet.eachRow((r, n) => {
      if (n === 1) return;
      const raw = Object.fromEntries(c.mapping.filter((m) => heads.has(m.source.toLowerCase())).map((m) => [m.source, cellText(r.getCell(heads.get(m.source.toLowerCase())!).value)]));
      const row = this.map(c, raw);
      if (Object.keys(row).length) rows.push(row);
    });
    if (!rows.length) throw AppError.badRequest('No rows found below the header row.');
    return rows;
  }

  /** A file (any transport), or rows the other system sent with its API key */
  async receive(id: string, src: { file?: { buffer: Buffer; originalname: string }; rows?: unknown[] }, commit: boolean, user: Actor, req?: Request, trigger: 'FILE' | 'PUSH' = 'FILE') {
    const c = (await this.find(id)).toObject() as IErpConnection;
    if (c.status !== 'ACTIVE') throw AppError.conflict(`This connection is ${c.status.toLowerCase()}.`);
    if (trigger === 'PUSH' && c.transport !== 'PUSH') throw AppError.badRequest('This connection does not accept data sent by the other system.');
    if (src.rows && src.rows.length > MAX_ROWS) throw AppError.badRequest(`At most ${MAX_ROWS} rows in one request.`);
    const rows = src.file ? await this.readFile(c, src.file) : (src.rows ?? []).map((r) => this.map(c, r));
    if (!rows.length) throw AppError.badRequest('No rows were sent.');
    if (!commit) return this.preview(c, rows, user);
    const { c: locked, run } = await this.start(id, { trigger, fileName: src.file?.originalname }, user);
    return this.runView(await this.finish(locked, run, user, async () => rows, req));
  }

  async template(id: string): Promise<string> {
    const c = await this.find(id);
    return `${c.mapping.map((m) => (/[",\n]/.test(m.source) ? `"${m.source.replace(/"/g, '""')}"` : m.source)).join(',')}\r\n`;
  }

  // ───────── history, retry ─────────

  private runView(r: IErpSyncRun) {
    return { ...r, failedRows: r.failedRows.map(({ data: _d, ...rest }) => rest), retryable: r.status !== 'RUNNING' && r.failedRows.some((f) => !f.resolvedAt && f.data) };
  }

  async runs(p: z.infer<typeof runQuery>) {
    const where = { ...(p.connectionId ? { connectionId: p.connectionId } : {}), ...(p.status ? { status: p.status } : {}) } as never;
    const [rows, total] = await Promise.all([ErpSyncRun.find(where).sort({ startedAt: -1 }).skip((p.page - 1) * p.limit).limit(p.limit).lean(), ErpSyncRun.countDocuments(where)]);
    return { items: rows.map((r) => this.runView(r as IErpSyncRun)), total, page: p.page, pages: Math.max(1, Math.ceil(total / p.limit)) };
  }

  async run(id: string) {
    const r = Types.ObjectId.isValid(id) ? await ErpSyncRun.findById(id).lean() : null;
    if (!r) throw AppError.notFound('Sync run not found.');
    return this.runView(r as IErpSyncRun);
  }

  /** Tries the failed rows of one run again, with the values received then */
  async retry(id: string, user: Actor, req?: Request) {
    const old = Types.ObjectId.isValid(id) ? ((await ErpSyncRun.findById(id).lean()) as IErpSyncRun | null) : null;
    if (!old) throw AppError.notFound('Sync run not found.');
    const todo = old.failedRows.filter((r) => !r.resolvedAt && r.data);
    if (!todo.length) throw AppError.badRequest('No failed rows are left to try again. If the whole sync failed, start it again.');
    const { c, run } = await this.start(String(old.connectionId), { trigger: 'RETRY', retryOf: old._id }, user);
    const done = await this.finish(c, run, user, async () => todo.map((r) => r.data!), req);
    const still = new Map(done.failedRows.map((r) => [r.ref, r.error]));
    const now = new Date();
    const failedRows = old.failedRows.map((r) => (r.resolvedAt || !r.data ? r : still.has(r.ref) || done.error ? { ...r, error: still.get(r.ref) ?? r.error, attempts: r.attempts + 1 } : { ref: r.ref, error: r.error, attempts: r.attempts + 1, resolvedAt: now }));
    await ErpSyncRun.updateOne({ _id: old._id }, { $set: { failedRows } });
    // What still fails is retried from the first run, not from both
    await ErpSyncRun.updateOne({ _id: run._id }, { $set: { failedRows: done.failedRows.map(({ data: _d, ...r }) => r) } });
    return this.run(String(run._id));
  }

  // ───────── conflicts ─────────

  async conflicts(p: z.infer<typeof conflictQuery>) {
    const where = { status: p.status, ...(p.connectionId ? { connectionId: p.connectionId } : {}), ...(p.search ? { $or: [{ facultyName: rx(p.search) }, { employeeId: rx(p.search) }] } : {}) } as never;
    const [rows, total] = await Promise.all([ErpConflict.find(where).sort({ lastSeenAt: -1, _id: -1 }).skip((p.page - 1) * p.limit).limit(p.limit).lean(), ErpConflict.countDocuments(where)]);
    const managed = new Set((await Faculty.find({ _id: { $in: rows.map((r) => r.facultyId) }, 'employment.serviceManaged': true } as never).select('_id').lean()).map((f) => String(f._id)));
    return {
      items: rows.map((r) => ({ ...r, label: ERP_FIELDS.HRMS.find((f) => f.key === r.field)?.label ?? r.field, needsDate: !r.effectiveDate && (managed.has(String(r.facultyId)) || r.field === 'employmentStatus') && ['department', 'designation', 'classification', 'employmentStatus'].includes(r.field), blocked: this.blocked(r as IErpConflict, managed.has(String(r.facultyId))) })),
      total,
      page: p.page,
      pages: Math.max(1, Math.ceil(total / p.limit)),
    };
  }

  /** Values that cannot be accepted here, with what to do instead */
  private blocked(r: Pick<IErpConflict, 'field' | 'incoming'>, managed: boolean): string | undefined {
    if (r.field === 'joiningDate' && managed) return 'The joining date comes from the approved joining report. Correct that report instead.';
    if (r.field === 'employmentStatus' && r.incoming === 'AWAITING_JOINING') return 'This status follows from an appointment order. Record the order instead.';
    return undefined;
  }

  async resolve(id: string, d: z.infer<typeof conflictDecision>, user: Actor, req?: Request) {
    this.assertEditor(user);
    const r = Types.ObjectId.isValid(id) ? await ErpConflict.findById(id) : null;
    if (!r) throw AppError.notFound('Conflict not found.');
    if (r.status !== 'OPEN') throw AppError.conflict('This difference has already been decided.');
    const f = await Faculty.findById(r.facultyId);
    if (!f) throw AppError.notFound('Faculty member not found.');
    if (String(f.userId) === user.id) throw AppError.forbidden('Someone else must decide on a change to your own record.');
    if (d.action === 'ACCEPT') {
      const managed = Boolean(f.employment?.serviceManaged);
      const blocked = this.blocked(r, managed);
      if (blocked) throw AppError.conflict(blocked);
      const official = r.field === 'employmentStatus' || (managed && ['department', 'designation', 'classification'].includes(r.field));
      if (official) {
        const when = d.effectiveDate ? new Date(d.effectiveDate) : r.effectiveDate;
        if (!when) throw AppError.badRequest('Enter the date the change took effect.');
        r.effectiveDate = when;
        await serviceRecordService.recordFromHrms(f._id, { ...(await this.asServiceEvent(r)), effectiveDate: when, remarks: `Accepted from ${r.connectionName}${d.note ? `: ${d.note}` : ''}` }, user, req);
      } else if (r.field === 'email') await adminService.updateUser(String(f.userId), { email: r.incoming } as never, user.id, req);
      else await this.applyFields(f._id, String(f.userId), { [r.field]: r.incoming }, user, `${r.connectionName} (accepted)`, req);
    }
    r.status = d.action === 'ACCEPT' ? 'ACCEPTED' : 'KEPT';
    r.resolvedByName = user.name ?? '';
    r.resolvedAt = new Date();
    r.note = d.note;
    await r.save();
    await recordAudit({ userId: user.id, action: 'ERP_CONFLICT_RESOLVED', module: 'INTEGRATIONS', resource: 'ErpConflict', resourceId: id, details: { employeeId: r.employeeId, field: r.field, decision: r.status, from: r.current, to: r.incoming, note: d.note }, req } as never);
    return r.toObject();
  }

  private async asServiceEvent(r: Pick<IErpConflict, 'field' | 'incoming'>): Promise<{ kind: IServiceRecord['kind'] } & Partial<IServiceRecord>> {
    const v = r.incoming;
    if (r.field === 'designation') return { kind: 'DESIGNATION_CHANGE', designation: v };
    if (r.field === 'classification') return { kind: 'CLASSIFICATION_CHANGE', classification: v };
    if (r.field === 'department') return { kind: 'TRANSFER', newDepartmentId: (await Department.findOne({ code: v }).select('_id').lean())!._id as Types.ObjectId };
    if (v === 'RESIGNED') return { kind: 'RESIGNATION' };
    if (v === 'RETIRED') return { kind: 'RETIREMENT' };
    if (v === 'TERMINATED') return { kind: 'TERMINATION' };
    if (v === 'TRANSFERRED') return { kind: 'TRANSFER', leavesInstitution: true };
    if (!SETTABLE_STATUSES.includes(v as EmploymentStatus)) throw AppError.badRequest('This status cannot be recorded.');
    return { kind: 'STATUS_CHANGE', newStatus: v as EmploymentStatus };
  }

  // ───────── payroll references ─────────

  async payrollList(user: Actor, p: { search?: string; page: number; limit: number }, req?: Request) {
    this.assertEditor(user);
    const where = (p.search ? { $or: [{ facultyName: rx(p.search) }, { employeeId: rx(p.search) }] } : {}) as never;
    const [rows, total, policy] = await Promise.all([PayrollReference.find(where).sort({ facultyName: 1 }).skip((p.page - 1) * p.limit).limit(p.limit).lean(), PayrollReference.countDocuments(where), servicePolicy()]);
    await recordAudit({ userId: user.id, action: 'PAYROLL_REFERENCES_VIEWED', module: 'INTEGRATIONS', resource: 'PayrollReference', details: { count: rows.length }, req } as never);
    return { items: rows.map((r) => (policy.recordPayLevel ? r : { ...r, payGrade: undefined })), total, page: p.page, pages: Math.max(1, Math.ceil(total / p.limit)) };
  }

  // ───────── schedule, health ─────────

  /** Called hourly by the automation; runs the connections whose interval has passed */
  async runDue(now = new Date()): Promise<string[]> {
    const rows = await ErpConnection.find({ status: 'ACTIVE', transport: 'REST', everyHours: { $gt: 0 } } as never).lean();
    const out: string[] = [];
    for (const c of rows) {
      if (c.lastSyncAt && +now - +c.lastSyncAt < c.everyHours * 3_600_000 - 60_000) continue;
      const owner = await User.findOne({ _id: c.createdBy, status: 'ACTIVE', role: { $in: EDITORS } } as never).select('name role').lean();
      if (!owner) {
        await ErpConnection.updateOne({ _id: c._id }, { $set: { lastSyncAt: now, lastStatus: 'FAILED', lastError: 'The person who set this up no longer has the right to run it. Another administrator must set the connection up again.' } });
        out.push(`${c.name}: no active owner`);
        continue;
      }
      try {
        const r = await this.sync(String(c._id), { mode: 'INCREMENTAL', trigger: 'SCHEDULED', wait: true }, { id: String(owner._id), name: `${c.name} (schedule)`, role: owner.role });
        out.push(`${c.name}: ${r.status.toLowerCase()}`);
      } catch (e) {
        out.push(`${c.name}: ${errText(e)}`);
      }
    }
    return out;
  }

  /** For the platform console: how the connections are doing, without names, addresses or data */
  async health() {
    const [byStatus, failing, last, conflicts] = await Promise.all([
      ErpConnection.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      ErpConnection.countDocuments({ status: 'ACTIVE', failures: { $gt: 0 } } as never),
      ErpSyncRun.findOne({}).sort({ startedAt: -1 }).select('startedAt status').lean(),
      ErpConflict.countDocuments({ status: 'OPEN' }),
    ]);
    const n = (s: string) => (byStatus.find((b) => b._id === s)?.n as number | undefined) ?? 0;
    return { active: n('ACTIVE'), disabled: n('DISABLED'), failing, lastRunAt: last?.startedAt ?? null, lastRunStatus: last?.status ?? null, openConflicts: conflicts };
  }

  private audit(action: string, id: string, user: Actor, details: Record<string, unknown>, req?: Request) {
    return recordAudit({ userId: user.id, action, module: 'INTEGRATIONS', resource: 'ErpConnection', resourceId: id, details, req } as never);
  }
}

const verifiedReason = (field: string, managed: boolean, profile: string): 'VERIFIED' | 'ASK' =>
  (managed && ['department', 'designation', 'classification', 'joiningDate', 'employmentStatus'].includes(field)) || (field === 'name' && profile === 'VERIFIED') ? 'VERIFIED' : 'ASK';

export const erpSyncService = new ErpSyncService();
export type { ErpPurpose };
