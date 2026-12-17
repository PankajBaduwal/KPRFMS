import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import {
  ServiceRecord,
  ServicePolicy,
  SERVICE_KINDS,
  SERVICE_STATUSES,
  EMPLOYMENT_STATUSES,
  SETTABLE_STATUSES,
  JOINABLE_KINDS,
  APPOINTMENT_KINDS,
  PROMOTION_KINDS,
  type EmploymentStatus,
  type IServiceRecord,
  type ServiceKind,
} from '../models/ServiceRecord.js';
import { SystemMasterItem, MASTER_CATEGORIES } from '../models/SystemMasterItem.js';
import { Faculty } from '../models/Faculty.js';
import { User } from '../models/User.js';
import { Department } from '../models/Department.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { assignmentService } from './assignment.service.js';
import { rolePermissionService } from './role-permission.service.js';
import { alreadyActed, checkDocuments, documentList, event, holdsStep, INSTITUTION_WIDE, notifyPeople, notifyStep, servicePolicy, type Actor } from './approval-steps.js';

/**
 * Appointments, joining reports, promotions and every other official service event.
 *
 *   administrator records an order → approved by someone else → takes effect on its date
 *   appointment approved → joining report (by the person or an administrator) → verified →
 *   approved → only then does the employment status change
 *
 * Uploading a file changes nothing by itself. The profile's employment fields are worked out again
 * from the approved records in date order, so an older order entered late lands in the right place.
 */

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid reference');
const day = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date');
const txt = (max: number) => z.string().trim().max(max);
// An empty string or null from a form means "not given"
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === '' || v === null ? undefined : v), s.optional());
const optionalFields = {
  orderNumber: opt(txt(120)),
  orderDate: opt(day),
  appointingAuthority: opt(txt(200)),
  appointmentType: opt(txt(80)),
  classification: opt(txt(40)),
  contractStart: opt(day),
  contractEnd: opt(day),
  probationEnd: opt(day),
  designation: opt(txt(100)),
  newDepartmentId: opt(objectId),
  promotionCategory: opt(txt(80)),
  payLevel: opt(txt(40)),
  reportingOfficerId: opt(objectId),
  workLocation: opt(txt(200)),
  newStatus: opt(z.enum(SETTABLE_STATUSES as [EmploymentStatus, ...EmploymentStatus[]])),
  leavesInstitution: opt(z.boolean()),
  reportNumber: opt(txt(120)),
  eventLabel: opt(txt(120)),
  remarks: opt(txt(2000)),
  overlapReason: opt(txt(500)),
};

export const serviceInput = z.object({
  ...optionalFields,
  kind: z.enum(SERVICE_KINDS),
  facultyId: opt(objectId),
  orderId: opt(objectId),
  effectiveDate: day,
  documentIds: z.array(objectId).max(20).optional(),
  submit: z.boolean().optional(),
});
export const serviceUpdate = z.object({ ...optionalFields, effectiveDate: day.optional(), documentIds: z.array(objectId).max(20).optional() });
export const serviceDecision = z.object({ action: z.enum(['APPROVE', 'RETURN', 'REJECT']), comment: z.string().trim().max(2000).optional() });
export const serviceQuery = z.object({
  scope: z.enum(['mine', 'team']).default('mine'),
  group: z.enum(['all', 'appointments', 'joining', 'promotions', 'other']).default('all'),
  kind: z.enum(SERVICE_KINDS).optional(),
  status: z.enum(SERVICE_STATUSES).optional(),
  waiting: z.enum(['me']).optional(),
  facultyId: objectId.optional(),
  departmentId: objectId.optional(),
  classification: z.string().max(40).optional(),
  search: z.string().trim().max(100).optional(),
  from: day.optional(),
  to: day.optional(),
  sort: z.enum(['effectiveDate', 'facultyName', 'orderNumber', 'updatedAt', 'status']).default('effectiveDate'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const stepInput = z.array(z.object({ label: txt(80).min(2), roles: z.array(z.enum(['HOD', 'DEAN', 'PRINCIPAL', 'ADMIN'])).min(1) })).min(1).max(4);
const words = z.array(txt(80).min(2)).max(30).transform((a) => [...new Set(a)]);
export const servicePolicyInput = z.object({
  orderSteps: stepInput,
  joiningSteps: stepInput,
  contributionSteps: stepInput,
  joiningRequired: z.boolean(),
  documentRequired: z.boolean(),
  recordPayLevel: z.boolean(),
  promotionCategories: words,
  appointmentTypes: words,
  eventTypes: words,
});
export const classificationInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'Use capital letters, digits and underscores'),
  name: txt(80).min(2),
  description: opt(txt(300)),
  fullTime: z.boolean().default(true),
  contractual: z.boolean().default(false),
  appointmentType: opt(txt(80)),
  isActive: z.boolean().default(true),
});

const DATE_FIELDS = ['orderDate', 'effectiveDate', 'contractStart', 'contractEnd', 'probationEnd'] as const;
const REF_FIELDS = ['newDepartmentId', 'reportingOfficerId', 'orderId'] as const;
const OPEN = ['SUBMITTED', 'UNDER_REVIEW'];
const EDITABLE = ['DRAFT', 'RETURNED_FOR_CORRECTION'];
const LIVE = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'RETURNED_FOR_CORRECTION', 'APPROVED'];
const PROFILE_TYPES = ['REGULAR', 'CONTRACT', 'ADJUNCT', 'VISITING', 'PART_TIME'];
export const human = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
export const kindLabel = (r: { kind: string; eventLabel?: string }) => (r.kind === 'OTHER' && r.eventLabel ? r.eventLabel : human(r.kind));
const link = (tab: string, id: string) => `/portal/service?tab=${tab}&open=${id}`;
const groupOf = (r: Pick<IServiceRecord, '_id' | 'groupId'>) => String(r.groupId ?? r._id);
const endsService = (r: Pick<IServiceRecord, 'kind' | 'leavesInstitution'>) => ['RESIGNATION', 'RETIREMENT', 'TERMINATION'].includes(r.kind) || (r.kind === 'TRANSFER' && Boolean(r.leavesInstitution));
const q = (o: Record<string, unknown>) => o as never;

function toDoc(input: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...input };
  for (const k of DATE_FIELDS) if (out[k]) out[k] = new Date(String(out[k]));
  for (const k of REF_FIELDS) if (out[k]) out[k] = new Types.ObjectId(String(out[k]));
  return out;
}

async function classificationOf(code: string) {
  const m = await SystemMasterItem.findOne({ category: MASTER_CATEGORIES.FACULTY_CATEGORY, code: code.toUpperCase(), isActive: true }).lean();
  if (!m) throw AppError.badRequest(`"${code}" is not an active faculty classification.`);
  return { code: m.code, name: m.name, contractual: Boolean((m.metadata as Record<string, unknown> | undefined)?.contractual ?? m.code === 'CONTRACT') };
}

class ServiceRecordService {
  // ───────── access ─────────

  private canSee(user: Actor, r: Pick<IServiceRecord, 'userId' | 'departmentId' | 'status' | 'createdBy' | 'kind' | 'reportingOfficerId' | 'newDepartmentId'>) {
    if (String(r.createdBy) === user.id) return true;
    if (r.status === 'DRAFT') return user.role === ROLES.ADMIN || user.role === ROLES.PRINCIPAL;
    if (String(r.userId) === user.id || INSTITUTION_WIDE.includes(user.role)) return true;
    if (r.kind === 'JOINING' && String(r.reportingOfficerId ?? '') === user.id) return true;
    return user.role === ROLES.HOD && Boolean(user.departmentId) && [String(r.departmentId), String(r.newDepartmentId ?? '')].includes(user.departmentId!);
  }

  private async assertManage(user: Actor, departmentId: unknown) {
    await rolePermissionService.assert(user, 'MANAGE_SERVICE_RECORDS', 'Your role cannot record service orders at this institution.');
    if (user.role === ROLES.HOD && String(departmentId) !== user.departmentId) throw AppError.forbidden('An HOD can record service orders only for their own department.');
  }

  /** Whether this person is the one the current step waits for */
  private mayDecide(user: Actor, r: IServiceRecord, steps: Array<{ label: string; roles: string[] }>) {
    if (!OPEN.includes(r.status)) return false;
    if (String(r.userId) === user.id || String(r.createdBy ?? '') === user.id || alreadyActed(user, r.approvals)) return false;
    if (holdsStep(user, steps[r.step], r.departmentId)) return true;
    return r.kind === 'JOINING' && r.step === 0 && steps.length > 1 && String(r.reportingOfficerId ?? '') === user.id;
  }

  /** Pay level is for administrators, the Principal and the person */
  private shown(user: Actor, r: IServiceRecord): IServiceRecord {
    if (r.payLevel && ![ROLES.ADMIN, ROLES.PRINCIPAL].includes(user.role as never) && String(r.userId) !== user.id) return { ...r, payLevel: undefined };
    return r;
  }

  private stepsFor(policy: Awaited<ReturnType<typeof servicePolicy>>, kind: ServiceKind) {
    return kind === 'JOINING' ? policy.joiningSteps : policy.orderSteps;
  }

  private async load(id: string, user: Actor) {
    const r = Types.ObjectId.isValid(id) ? await ServiceRecord.findById(id) : null;
    if (!r || !this.canSee(user, r)) throw AppError.notFound('Service record not found.');
    return r;
  }

  // ───────── policy, classification list ─────────

  async updatePolicy(input: z.infer<typeof servicePolicyInput>, user: Actor, req?: Request) {
    if (![ROLES.ADMIN, ROLES.PRINCIPAL].includes(user.role as never)) throw AppError.forbidden('Only the Administrator or Principal can change the service policy.');
    // Nobody approves the same record twice, so two steps left to the one Principal could never finish
    for (const [what, steps] of [['Orders', input.orderSteps], ['Joining reports', input.joiningSteps], ['Contributions', input.contributionSteps]] as const) {
      if (steps.some((s) => s.roles.length === 1 && s.roles[0] === 'HOD')) throw AppError.badRequest(`${what}: a step cannot be left to the HOD alone, because an HOD cannot approve their own record. Add the Dean or Principal.`);
      if (steps.filter((s) => s.roles.length === 1 && s.roles[0] === 'PRINCIPAL').length > 1) throw AppError.badRequest(`${what}: only one step can be left to the Principal alone, because nobody approves the same record twice.`);
    }
    const before = await servicePolicy();
    await ServicePolicy.updateOne({ key: 'default' }, { $set: { ...input, updatedByName: user.name } }, { upsert: true });
    await recordAudit({ userId: user.id, action: 'SERVICE_POLICY_CHANGED', module: 'SERVICE_RECORDS', resource: 'ServicePolicy', previousState: before, newState: input, req } as never);
    return servicePolicy();
  }

  async classifications(all = false) {
    const rows = await SystemMasterItem.find({ category: MASTER_CATEGORIES.FACULTY_CATEGORY, ...(all ? {} : { isActive: true }) }).sort({ order: 1, name: 1 }).lean();
    const counts = new Map((await Faculty.aggregate([{ $group: { _id: '$facultyCategory', n: { $sum: 1 } } }])).map((c) => [c._id as string, c.n as number]));
    return rows.map((m) => {
      const d = (m.metadata ?? {}) as Record<string, unknown>;
      return {
        _id: String(m._id),
        code: m.code,
        name: m.name,
        description: m.description,
        isActive: m.isActive,
        fullTime: (d.fullTime as boolean | undefined) ?? !['VISITING', 'PART_TIME', 'ADJUNCT'].includes(m.code),
        contractual: (d.contractual as boolean | undefined) ?? m.code === 'CONTRACT',
        appointmentType: d.appointmentType as string | undefined,
        faculty: counts.get(m.code) ?? 0,
      };
    });
  }

  async saveClassification(input: z.infer<typeof classificationInput>, user: Actor, req?: Request) {
    if (user.role !== ROLES.ADMIN && user.role !== ROLES.PRINCIPAL) throw AppError.forbidden('Only the Administrator or Principal can change faculty classifications.');
    const key = { category: MASTER_CATEGORIES.FACULTY_CATEGORY, code: input.code };
    const before = await SystemMasterItem.findOne(key).lean();
    const order = before?.order ?? (await SystemMasterItem.countDocuments({ category: MASTER_CATEGORIES.FACULTY_CATEGORY })) + 1;
    await SystemMasterItem.updateOne(
      key,
      {
        $set: { name: input.name, description: input.description, isActive: input.isActive, order, 'metadata.fullTime': input.fullTime, 'metadata.contractual': input.contractual, 'metadata.appointmentType': input.appointmentType ?? null },
        $setOnInsert: { isSystem: false },
      },
      { upsert: true }
    );
    await recordAudit({ userId: user.id, action: before ? 'CLASSIFICATION_UPDATED' : 'CLASSIFICATION_CREATED', module: 'SERVICE_RECORDS', resource: 'SystemMasterItem', previousState: before, newState: input, req } as never);
    return this.classifications(true);
  }

  async options(user: Actor) {
    const [policy, classifications, designations, departments, canManage] = await Promise.all([
      servicePolicy(),
      this.classifications(),
      SystemMasterItem.find({ category: MASTER_CATEGORIES.DESIGNATION, isActive: true }).select('name').sort({ order: 1, name: 1 }).lean(),
      Department.find({ isActive: true }).select('code name').sort({ code: 1 }).lean(),
      rolePermissionService.can(user.role, 'MANAGE_SERVICE_RECORDS'),
    ]);
    return {
      kinds: SERVICE_KINDS.map((k) => ({ code: k, label: human(k) })),
      joinable: JOINABLE_KINDS,
      statuses: EMPLOYMENT_STATUSES,
      settableStatuses: SETTABLE_STATUSES,
      policy,
      classifications,
      designations: designations.map((d) => d.name),
      departments: departments.map((d) => ({ _id: String(d._id), code: d.code, name: d.name })),
      canManage,
      canConfigure: user.role === ROLES.ADMIN || user.role === ROLES.PRINCIPAL,
    };
  }

  /** People an order can be recorded for, or who can be named as reporting officer */
  async people(search: string, user: Actor, kind: 'faculty' | 'officer') {
    const rx = new RegExp(search.trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (kind === 'officer') {
      const rows = await User.find({ status: 'ACTIVE', role: { $in: [ROLES.HOD, ROLES.DEAN, ROLES.PRINCIPAL] }, $or: [{ name: rx }, { employeeId: rx }] }).select('name employeeId role').limit(20).lean();
      return rows.map((u) => ({ _id: String(u._id), name: u.name, employeeId: u.employeeId, detail: human(u.role) }));
    }
    await rolePermissionService.assert(user, 'MANAGE_SERVICE_RECORDS');
    const scope = user.role === ROLES.HOD ? { departmentId: new Types.ObjectId(user.departmentId) } : {};
    const rows = await Faculty.find(q({ ...scope, $or: [{ name: rx }, { employeeId: rx }] })).select('name employeeId designation').limit(20).lean();
    return rows.map((f) => ({ _id: String(f._id), name: f.name, employeeId: f.employeeId, detail: f.designation }));
  }

  // ───────── reading ─────────

  private scope(user: Actor, o: Pick<z.infer<typeof serviceQuery>, 'scope' | 'facultyId' | 'departmentId'>): Record<string, unknown>[] {
    const me = new Types.ObjectId(user.id);
    const and: Record<string, unknown>[] = [];
    if (o.scope === 'mine') and.push({ userId: me, $or: [{ status: { $ne: 'DRAFT' } }, { createdBy: me }] });
    else {
      if (user.role === ROLES.FACULTY) and.push({ kind: 'JOINING', reportingOfficerId: me });
      else if (user.role === ROLES.HOD) {
        if (!user.departmentId) throw AppError.forbidden('Your account is not linked to a department.');
        const d = new Types.ObjectId(user.departmentId);
        and.push({ $or: [{ departmentId: d }, { newDepartmentId: d }, { kind: 'JOINING', reportingOfficerId: me }] });
      }
      if (user.role !== ROLES.ADMIN && user.role !== ROLES.PRINCIPAL) and.push({ $or: [{ status: { $ne: 'DRAFT' } }, { createdBy: me }] });
      if (o.departmentId) and.push({ departmentId: new Types.ObjectId(o.departmentId) });
    }
    if (o.facultyId) and.push({ facultyId: new Types.ObjectId(o.facultyId) });
    return and;
  }

  async list(user: Actor, p: z.infer<typeof serviceQuery>) {
    const and = this.scope(user, p);
    if (p.group === 'appointments') and.push({ kind: { $in: APPOINTMENT_KINDS } });
    if (p.group === 'promotions') and.push({ kind: { $in: PROMOTION_KINDS } });
    if (p.group === 'joining') and.push({ kind: 'JOINING' });
    if (p.group === 'other') and.push({ kind: { $nin: [...APPOINTMENT_KINDS, ...PROMOTION_KINDS, 'JOINING'] } });
    if (p.kind) and.push({ kind: p.kind });
    and.push({ status: p.status ?? { $ne: 'SUPERSEDED' } });
    if (p.classification) and.push({ classification: p.classification });
    if (p.from) and.push({ effectiveDate: { $gte: new Date(p.from) } });
    if (p.to) and.push({ effectiveDate: { $lte: new Date(p.to) } });
    if (p.search) {
      const rx = new RegExp(p.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      and.push({ $or: [{ facultyName: rx }, { employeeId: rx }, { orderNumber: rx }, { designation: rx }] });
    }
    const policy = await servicePolicy();
    const sort = { [p.sort]: p.dir === 'asc' ? 1 : -1, _id: -1 } as never;
    const row = (r: IServiceRecord) => ({
      ...this.shown(user, r),
      history: undefined,
      label: kindLabel(r),
      canDecide: this.mayDecide(user, r, this.stepsFor(policy, r.kind)),
      waitingFor: OPEN.includes(r.status) ? this.stepsFor(policy, r.kind)[r.step]?.label : undefined,
    });
    if (p.waiting === 'me') {
      // Who may decide depends on each record's step and history, so it is worked out per record
      const open = (await ServiceRecord.find(q({ $and: [...and, { status: { $in: OPEN } }] })).sort(sort).limit(1000).lean()).map((r) => row(r as IServiceRecord)).filter((r) => r.canDecide);
      return { items: open.slice((p.page - 1) * p.limit, p.page * p.limit), total: open.length, page: p.page, pages: Math.max(1, Math.ceil(open.length / p.limit)) };
    }
    const [rows, total] = await Promise.all([
      ServiceRecord.find(q({ $and: and })).sort(sort).skip((p.page - 1) * p.limit).limit(p.limit).lean(),
      ServiceRecord.countDocuments(q({ $and: and })),
    ]);
    return { items: rows.map((r) => row(r as IServiceRecord)), total, page: p.page, pages: Math.max(1, Math.ceil(total / p.limit)) };
  }

  async get(id: string, user: Actor, req?: Request) {
    const r = (await this.load(id, user)).toObject() as IServiceRecord;
    const steps = this.stepsFor(await servicePolicy(), r.kind);
    const [documents, versions, order, joining, departments, manage] = await Promise.all([
      documentList(r.documentIds),
      ServiceRecord.find({ groupId: r.groupId ?? r._id }).select('version status orderNumber effectiveDate approvedAt').sort({ version: -1 }).lean(),
      r.orderId ? ServiceRecord.findById(r.orderId).select('kind orderNumber orderDate effectiveDate designation status').lean() : null,
      JOINABLE_KINDS.includes(r.kind) ? this.joiningFor(r) : null,
      Department.find({ _id: { $in: [r.departmentId, r.newDepartmentId, r.previousDepartmentId].filter(Boolean) as Types.ObjectId[] } }).select('code name').lean(),
      rolePermissionService.can(user.role, 'MANAGE_SERVICE_RECORDS'),
    ]);
    const self = String(r.userId) === user.id;
    const mine = String(r.createdBy ?? '') === user.id;
    const mayManage = manage && !self && (user.role !== ROLES.HOD || String(r.departmentId) === user.departmentId);
    if (!self) await recordAudit({ userId: user.id, action: 'SERVICE_RECORD_VIEWED', module: 'SERVICE_RECORDS', resource: 'ServiceRecord', resourceId: id, details: { kind: r.kind, faculty: r.facultyName }, req } as never);
    return {
      ...this.shown(user, r),
      label: kindLabel(r),
      documents,
      versions: versions.filter((v) => v.status !== 'DRAFT' || mayManage || mine),
      order,
      joining: joining ? { _id: joining._id, status: joining.status, effectiveDate: joining.effectiveDate } : null,
      departments: Object.fromEntries(departments.map((d) => [String(d._id), d.name])),
      steps: steps.map((s, i) => ({ ...s, done: r.approvals.find((a) => a.step === i) ?? null, current: OPEN.includes(r.status) && r.step === i })),
      canDecide: this.mayDecide(user, r, steps),
      canEdit: EDITABLE.includes(r.status) && (mine || mayManage),
      canCancel: r.status === 'APPROVED' ? [ROLES.ADMIN, ROLES.PRINCIPAL].includes(user.role as never) && !self : LIVE.includes(r.status) && (mine || mayManage),
      canRevise: r.status === 'APPROVED' && mayManage,
      canJoin: r.status === 'APPROVED' && JOINABLE_KINDS.includes(r.kind) && !joining && (self || mayManage),
    };
  }

  private async facultyFor(facultyId: string, user: Actor) {
    const f = Types.ObjectId.isValid(facultyId) ? await Faculty.findById(facultyId).select('name employeeId designation departmentId userId facultyCategory employment').lean() : null;
    if (!f || (String(f.userId) !== user.id && !INSTITUTION_WIDE.includes(user.role) && !(user.role === ROLES.HOD && String(f.departmentId) === user.departmentId))) throw AppError.notFound('Faculty member not found.');
    return f;
  }

  async myFacultyId(user: Actor) {
    const f = await Faculty.findOne({ userId: user.id }).select('_id').lean();
    return f ? String(f._id) : null;
  }

  /** Official service in date order, the classification periods, and what is still waiting */
  async timeline(facultyId: string, user: Actor) {
    const f = await this.facultyFor(facultyId, user);
    const rows = (await ServiceRecord.find({ facultyId: f._id, status: 'APPROVED' }).sort({ effectiveDate: 1, createdAt: 1 }).lean()) as IServiceRecord[];
    const [pending, departments, names] = await Promise.all([
      ServiceRecord.find(q({ facultyId: f._id, status: { $in: [...OPEN, 'RETURNED_FOR_CORRECTION'] } })).select('kind eventLabel effectiveDate status orderNumber').sort({ effectiveDate: 1 }).lean(),
      Department.find({}).select('code name').lean(),
      this.classifications(true),
    ]);
    const dept = new Map(departments.map((d) => [String(d._id), d.name]));
    const cls = new Map(names.map((c) => [c.code, c.name]));
    const className = (code?: string) => (code ? (cls.get(code) ?? code) : undefined);
    const e = (f.employment ?? {}) as Record<string, unknown>;
    const managed = Boolean(e.serviceManaged);
    return {
      faculty: { _id: String(f._id), name: f.name, employeeId: f.employeeId, designation: f.designation, department: dept.get(String(f.departmentId)), classification: className(f.facultyCategory) },
      employment: {
        recorded: managed,
        status: e.status,
        // The old profile field defaults to the day the profile was made, so it is shown as unconfirmed
        joiningDate: managed ? (rows.some((r) => r.kind === 'JOINING' || r.kind === 'INITIAL_APPOINTMENT') && e.status !== 'AWAITING_JOINING' ? e.joiningDate : undefined) : undefined,
        profileJoiningDate: managed ? undefined : e.joiningDate,
        contractStart: e.contractStart,
        contractEnd: e.contractEnd,
        probationEnd: e.probationEnd,
        workLocation: e.workLocation,
      },
      events: rows.map((r) => ({
        _id: String(r._id),
        kind: r.kind,
        label: kindLabel(r),
        effectiveDate: r.effectiveDate,
        orderNumber: r.orderNumber ?? r.reportNumber,
        designation: r.designation,
        previousDesignation: r.previousDesignation,
        department: r.newDepartmentId ? dept.get(String(r.newDepartmentId)) : undefined,
        previousDepartment: r.newDepartmentId && r.previousDepartmentId ? dept.get(String(r.previousDepartmentId)) : undefined,
        classification: className(r.classification),
        status: r.newStatus,
        documents: r.documentIds.length,
        source: r.source,
        // Approved but not in force yet
        pendingEffect: !r.appliedAt,
        approvedAt: r.approvedAt,
        approvedBy: r.approvals[r.approvals.length - 1]?.byName,
      })),
      classifications: this.periods(rows).map((p) => ({ ...p, name: className(p.code) })),
      pending: pending.map((p) => ({ ...p, label: kindLabel(p) })),
    };
  }

  /** Classification periods: each lasts until the day before the next one, or until service ends */
  periods(rows: IServiceRecord[]) {
    const out: Array<{ code: string; from: Date; to?: Date; orderNumber?: string; recordId: string; contractEnd?: Date; designation?: string }> = [];
    for (const r of rows) {
      const open = out[out.length - 1];
      const ends = endsService(r);
      if (open && !open.to && (r.classification || ends)) open.to = new Date(+new Date(r.effectiveDate) - (ends ? 0 : 86_400_000));
      if (r.classification) out.push({ code: r.classification, from: r.effectiveDate, orderNumber: r.orderNumber, recordId: String(r._id), contractEnd: r.contractEnd, designation: r.designation });
    }
    return out;
  }

  // ───────── checks ─────────

  private async joiningFor(order: Pick<IServiceRecord, '_id' | 'groupId'>) {
    const all = await ServiceRecord.find({ groupId: order.groupId ?? order._id }).select('_id').lean();
    return ServiceRecord.findOne(q({ kind: 'JOINING', orderId: { $in: [order._id, ...all.map((x) => x._id)] }, status: { $in: LIVE } })).lean();
  }

  private async orderToJoin(orderId: unknown, facultyId: unknown) {
    const order = orderId ? ((await ServiceRecord.findById(orderId as string).lean()) as IServiceRecord | null) : null;
    if (!order || String(order.facultyId) !== String(facultyId)) throw AppError.badRequest('Choose the order this person is joining under.');
    if (!JOINABLE_KINDS.includes(order.kind)) throw AppError.badRequest('A joining report can only be made for an appointment, renewal, promotion or transfer order.');
    if (order.status === 'APPROVED') return order;
    // The order may have been corrected since: its current version counts
    const current = order.status === 'SUPERSEDED' ? ((await ServiceRecord.findOne({ groupId: order.groupId, status: 'APPROVED' }).lean()) as IServiceRecord | null) : null;
    if (current) return current;
    throw new AppError(`This order is ${human(order.status).toLowerCase()}; a joining report needs an approved order.`, 409, 'ORDER_NOT_VALID');
  }

  /** The same order twice, or two service periods that overlap, unless the reason is recorded */
  private async conflicts(r: IServiceRecord) {
    const others = (await ServiceRecord.find(q({ facultyId: r.facultyId, status: { $in: LIVE }, _id: { $ne: r._id }, groupId: { $ne: r.groupId ?? r._id } })).lean()) as IServiceRecord[];
    const hard: string[] = [];
    const soft: string[] = [];
    const same = others.filter((o) => o.kind === r.kind);
    const at = (d: Date) => +new Date(d);
    if (r.orderNumber && same.some((o) => o.orderNumber?.toLowerCase() === r.orderNumber!.toLowerCase())) hard.push(`Order ${r.orderNumber} is already recorded for this person.`);
    if (r.kind === 'JOINING' && same.some((o) => String(o.orderId) === String(r.orderId))) hard.push('A joining report for this order already exists.');
    if (!['JOINING', 'OTHER'].includes(r.kind) && same.some((o) => at(o.effectiveDate) === at(r.effectiveDate))) soft.push(`Another ${human(r.kind).toLowerCase()} already takes effect on this date.`);
    if (r.kind === 'INITIAL_APPOINTMENT') {
      const past = others.filter((o) => at(o.effectiveDate) <= at(r.effectiveDate)).sort((a, b) => at(b.effectiveDate) - at(a.effectiveDate));
      const started = past.find((o) => o.kind === 'INITIAL_APPOINTMENT');
      const ended = past.find(endsService);
      if (started && (!ended || at(ended.effectiveDate) < at(started.effectiveDate))) soft.push('This person already has an appointment that has not ended.');
    }
    if (r.contractStart && r.contractEnd) {
      const clash = others.find((o) => o.contractStart && o.contractEnd && at(o.contractStart) <= at(r.contractEnd!) && at(o.contractEnd) >= at(r.contractStart!));
      if (clash) soft.push(`The contract period overlaps the one under order ${clash.orderNumber ?? ''}.`);
    }
    if (hard.length) throw new AppError(hard.join(' '), 409, 'DUPLICATE_SERVICE_RECORD');
    if (soft.length && (r.overlapReason?.length ?? 0) < 10) throw new AppError(`${soft.join(' ')} If this is correct, record why the overlap is permitted (at least 10 characters).`, 409, 'OVERLAP_NEEDS_REASON');
  }

  /** Everything an order must say before anyone is asked to approve it */
  private async problems(r: IServiceRecord) {
    const policy = await servicePolicy();
    const out: string[] = [];
    const need = (ok: unknown, what: string) => {
      if (!ok) out.push(what);
    };
    if (r.source !== 'HRMS') {
      if (r.kind !== 'JOINING') need(r.orderNumber, 'the order number');
      if (['INITIAL_APPOINTMENT', 'CONTRACT_RENEWAL', 'PROMOTION'].includes(r.kind)) need(r.orderDate, 'the order date');
      if (policy.documentRequired) need(r.documentIds.length, r.kind === 'JOINING' ? 'the joining report (PDF or image)' : 'the order (PDF or image)');
    }
    if (['INITIAL_APPOINTMENT', 'PROMOTION', 'DESIGNATION_CHANGE'].includes(r.kind)) need(r.designation, 'the designation');
    if (['INITIAL_APPOINTMENT', 'CLASSIFICATION_CHANGE'].includes(r.kind)) need(r.classification, 'the classification');
    if (r.kind === 'PROMOTION') need(r.promotionCategory, 'the promotion category');
    if (r.kind === 'TRANSFER') need(r.newDepartmentId || r.leavesInstitution, 'the new department (or that the person is leaving the institution)');
    if (r.kind === 'STATUS_CHANGE') need(r.newStatus, 'the new employment status');
    if (r.kind === 'OTHER') need(r.eventLabel, 'the name of the event');
    const contractual = r.classification && r.source !== 'HRMS' ? (await classificationOf(r.classification)).contractual : false;
    if (r.kind === 'CONTRACT_RENEWAL' || contractual) need(r.contractStart && r.contractEnd, 'the contract start and end dates');
    if (out.length) throw AppError.badRequest(`Add ${out.join(', ')} before submitting.`);
  }

  private async checkFields(r: IServiceRecord) {
    const policy = await servicePolicy();
    const bad = (m: string): never => {
      throw AppError.badRequest(m);
    };
    const at = (d: Date) => +new Date(d);
    if (r.payLevel && !policy.recordPayLevel) bad('This institution does not record pay levels here.');
    if (r.contractStart && r.contractEnd && at(r.contractEnd) <= at(r.contractStart)) bad('The contract ends before it starts.');
    if (r.probationEnd && at(r.probationEnd) <= at(r.effectiveDate)) bad('Probation ends before the effective date.');
    if (r.orderDate && at(r.orderDate) > Date.now() + 86_400_000) bad('The order date is in the future.');
    if (r.promotionCategory && !policy.promotionCategories.includes(r.promotionCategory)) bad('Choose one of the institution’s promotion categories.');
    if (r.appointmentType && !policy.appointmentTypes.includes(r.appointmentType)) bad('Choose one of the institution’s appointment types.');
    if (r.kind === 'OTHER' && r.eventLabel && !policy.eventTypes.includes(r.eventLabel)) bad('Choose one of the institution’s own event types.');
    if (r.classification) r.classification = (await classificationOf(r.classification)).code;
    if (r.newDepartmentId && !(await Department.exists({ _id: r.newDepartmentId, isActive: true }))) bad('The department was not found or is inactive.');
    if (r.reportingOfficerId) {
      if (String(r.reportingOfficerId) === String(r.userId)) bad('A person cannot be their own reporting officer.');
      const o = await User.findOne({ _id: r.reportingOfficerId, status: 'ACTIVE' }).select('name').lean();
      if (!o) bad('The reporting officer was not found.');
      r.reportingOfficerName = o!.name;
    }
    if (r.kind === 'JOINING') {
      const order = await this.orderToJoin(r.orderId, r.facultyId);
      if (at(r.effectiveDate) > Date.now()) bad('The joining date is in the future. Report joining on or after the day itself.');
      if (order.orderDate && at(r.effectiveDate) < at(order.orderDate)) bad('The joining date is before the order was issued.');
      r.orderId = order._id;
      r.designation = order.designation;
      r.workLocation ??= order.workLocation;
      if (!r.reportingOfficerId && order.reportingOfficerId) {
        r.reportingOfficerId = order.reportingOfficerId;
        r.reportingOfficerName = order.reportingOfficerName;
      }
    }
  }

  /** What the order changes from, kept on the order itself */
  private previous(r: IServiceRecord, f: { designation?: string; departmentId?: unknown }) {
    // A correction replaces an order already in force, so what that order changed from still holds
    const keep = Boolean(r.supersedes);
    if (r.designation && r.kind !== 'JOINING' && r.kind !== 'INITIAL_APPOINTMENT' && !(keep && r.previousDesignation)) r.previousDesignation = f.designation;
    if ((r.newDepartmentId || r.leavesInstitution) && !(keep && r.previousDepartmentId)) r.previousDepartmentId = f.departmentId as Types.ObjectId;
  }

  // ───────── writing ─────────

  async create(input: z.infer<typeof serviceInput>, user: Actor, req?: Request) {
    const facultyId = input.facultyId ?? (await this.myFacultyId(user));
    if (!facultyId) throw AppError.badRequest('Choose the faculty member.');
    const f = await Faculty.findById(facultyId).select('name employeeId designation departmentId userId').lean();
    if (!f) throw AppError.notFound('Faculty member not found.');
    if (!f.departmentId) throw AppError.badRequest(`${f.name} is not linked to a department.`);
    const self = String(f.userId) === user.id;
    // People report their own joining; every order is recorded by the institution
    if (self && input.kind !== 'JOINING') throw AppError.forbidden('You can submit your own joining report; orders are recorded by the institution.');
    if (!self) await this.assertManage(user, f.departmentId);
    const { submit, documentIds, facultyId: _f, ...rest } = input;
    const _id = new Types.ObjectId();
    const doc = {
      ...toDoc(rest),
      _id,
      groupId: _id,
      facultyId: f._id,
      userId: f.userId,
      departmentId: f.departmentId,
      facultyName: f.name,
      employeeId: f.employeeId,
      documentIds: await checkDocuments(documentIds, user.id),
      status: 'DRAFT',
      source: self ? 'FACULTY' : 'MANUAL',
      createdBy: new Types.ObjectId(user.id),
      createdByName: user.name ?? '',
      approvals: [],
      history: [event(user, 'CREATED', undefined, 'DRAFT')],
    } as unknown as IServiceRecord;
    this.previous(doc, f);
    await this.checkFields(doc);
    await this.conflicts(doc);
    const rec = await ServiceRecord.create(doc);
    await this.audit('SERVICE_RECORD_CREATED', rec, user, { source: doc.source }, req);
    return submit ? this.submit(String(rec._id), user, req) : (rec.toObject() as IServiceRecord);
  }

  async update(id: string, input: z.infer<typeof serviceUpdate>, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (!EDITABLE.includes(rec.status)) throw new AppError(rec.status === 'APPROVED' ? 'An approved record is not edited. Make a correction, which is approved as a new version.' : 'Only drafts and returned records can be edited.', 409, 'NOT_EDITABLE');
    if (String(rec.createdBy) !== user.id) await this.assertManage(user, rec.departmentId);
    const before = rec.toObject();
    const { documentIds, ...rest } = input;
    const plain = { ...before, ...toDoc(rest) } as IServiceRecord;
    if (documentIds) plain.documentIds = await checkDocuments(documentIds, user.id, rec.documentIds);
    this.previous(plain, (await Faculty.findById(rec.facultyId).select('designation departmentId').lean()) ?? {});
    await this.checkFields(plain);
    await this.conflicts(plain);
    const { _id: _i, createdAt: _c, updatedAt: _u, history: _h, ...values } = plain;
    rec.set(values);
    rec.history.push(event(user, 'UPDATED', rec.status, rec.status) as never);
    await rec.save();
    await this.audit('SERVICE_RECORD_UPDATED', rec, user, {}, req, before);
    return rec.toObject();
  }

  async submit(id: string, user: Actor, req?: Request): Promise<IServiceRecord> {
    const rec = await this.load(id, user);
    if (!EDITABLE.includes(rec.status)) throw AppError.conflict('This record has already been submitted.');
    if (String(rec.createdBy) !== user.id) await this.assertManage(user, rec.departmentId);
    const plain = rec.toObject() as IServiceRecord;
    await this.problems(plain);
    await this.checkFields(plain);
    await this.conflicts(plain);
    const from = rec.status;
    rec.status = 'SUBMITTED';
    rec.step = 0;
    rec.approvals = [] as never;
    rec.history.push(event(user, from === 'DRAFT' ? 'SUBMITTED' : 'RESUBMITTED', from, 'SUBMITTED') as never);
    await rec.save();
    await this.audit('SERVICE_RECORD_SUBMITTED', rec, user, { from }, req);
    await this.tellStep(rec);
    return rec.toObject() as IServiceRecord;
  }

  private async tellStep(rec: IServiceRecord) {
    const steps = this.stepsFor(await servicePolicy(), rec.kind);
    await notifyStep({
      step: steps[rec.step],
      departmentId: rec.departmentId,
      exclude: [String(rec.userId), String(rec.createdBy ?? ''), ...rec.approvals.map((a) => String(a.by))],
      extraUserId: rec.kind === 'JOINING' && rec.step === 0 && steps.length > 1 && rec.reportingOfficerId ? String(rec.reportingOfficerId) : undefined,
      title: `${kindLabel(rec)} awaiting your decision`,
      message: `${rec.facultyName}: ${kindLabel(rec).toLowerCase()}${rec.orderNumber ? ` (order ${rec.orderNumber})` : ''}. Step: ${steps[rec.step]?.label}.`,
      url: link('queue', String(rec._id)),
      type: 'SERVICE_RECORD',
      id: String(rec._id),
    });
  }

  async decide(id: string, input: z.infer<typeof serviceDecision>, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (!OPEN.includes(rec.status)) throw AppError.conflict('Only submitted records can be decided.');
    if (String(rec.userId) === user.id) throw AppError.forbidden('You cannot decide on your own service record.');
    if (String(rec.createdBy ?? '') === user.id) throw AppError.forbidden('Someone other than the person who entered this record must approve it.');
    if (alreadyActed(user, rec.approvals)) throw AppError.forbidden('You have already approved this record at an earlier step; someone else takes the next one.');
    const steps = this.stepsFor(await servicePolicy(), rec.kind);
    if (!this.mayDecide(user, rec, steps)) throw AppError.forbidden(`This record is waiting for: ${steps[rec.step]?.label ?? 'another approver'}.`);
    const comment = input.comment?.trim() || undefined;
    if (input.action !== 'APPROVE' && (comment?.length ?? 0) < 5) throw AppError.badRequest('Give a reason of at least 5 characters.');
    const from = rec.status;
    if (input.action === 'APPROVE') {
      const plain = rec.toObject() as IServiceRecord;
      await this.checkFields(plain);
      await this.conflicts(plain);
      const last = rec.step + 1 >= steps.length;
      if (last && rec.newDepartmentId) {
        // Find out now whether the move breaks a headship rule, not after the approval is saved
        const u = await User.findById(rec.userId).select('role').lean();
        const c = await assignmentService.check({ userId: String(rec.userId), role: u?.role, departmentId: String(rec.newDepartmentId) } as never);
        const trouble = [...c.errors, ...c.needsConfirmation];
        if (trouble.length) throw AppError.conflict(trouble.join(' '));
      }
      rec.approvals.push({ step: rec.step, label: steps[rec.step].label, by: new Types.ObjectId(user.id), byName: user.name ?? '', role: user.role, comment, at: new Date() } as never);
      if (!last) {
        rec.step += 1;
        rec.status = 'UNDER_REVIEW';
        rec.history.push(event(user, 'STEP_APPROVED', from, 'UNDER_REVIEW', comment) as never);
        await this.claim(rec, from);
        await this.audit('SERVICE_RECORD_STEP_APPROVED', rec, user, { step: steps[rec.step - 1].label, comment }, req);
        await this.tellStep(rec);
        return rec.toObject() as IServiceRecord;
      }
      rec.status = 'APPROVED';
      rec.approvedAt = new Date();
      rec.history.push(event(user, 'APPROVED', from, 'APPROVED', comment) as never);
      await this.claim(rec, from);
      if (rec.supersedes) {
        await ServiceRecord.updateOne(q({ _id: rec.supersedes, status: 'APPROVED' }), { $set: { status: 'SUPERSEDED' }, $push: { history: event(user, 'SUPERSEDED', 'APPROVED', 'SUPERSEDED', `Replaced by version ${rec.version}`) } } as never);
      }
      await this.rebuild(rec.facultyId, user, req, Boolean(rec.supersedes));
    } else {
      rec.status = input.action === 'RETURN' ? 'RETURNED_FOR_CORRECTION' : 'REJECTED';
      rec.history.push(event(user, input.action === 'RETURN' ? 'RETURNED' : 'REJECTED', from, rec.status, comment) as never);
      await this.claim(rec, from);
    }
    await this.audit('SERVICE_RECORD_DECIDED', rec, user, { decision: input.action, from, comment }, req);
    const word = rec.status === 'APPROVED' ? 'approved' : rec.status === 'REJECTED' ? 'rejected' : 'returned for correction';
    // The person hears about approved orders, and about every decision on a report they made themselves
    const tell = [String(rec.createdBy ?? ''), ...(rec.status === 'APPROVED' ? [String(rec.userId)] : [])].filter(Boolean);
    await notifyPeople(tell, {
      title: `${kindLabel(rec)} ${word}`,
      message: `${rec.facultyName}: ${kindLabel(rec).toLowerCase()} was ${word} by ${user.name}.${comment ? ` ${comment}` : ''}`,
      url: link('mine', id),
      type: 'SERVICE_RECORD',
      id,
      kind: rec.status as never,
    });
    return (await ServiceRecord.findById(id).lean()) as IServiceRecord;
  }

  /** Saves a decision only if nobody else decided in the meantime */
  private async claim(rec: IServiceRecord & { save: () => Promise<unknown> }, from: string) {
    const won = await ServiceRecord.updateOne(q({ _id: rec._id, status: from, updatedAt: rec.updatedAt }), { $set: { updatedAt: new Date() } } as never);
    if (!won.modifiedCount) throw AppError.conflict('Someone else has just decided on this record. Open it again.');
    await rec.save();
  }

  async cancel(id: string, reason: string, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (!LIVE.includes(rec.status)) throw AppError.conflict(`This record is already ${human(rec.status).toLowerCase()}.`);
    const from = rec.status;
    if (from === 'APPROVED') {
      if (![ROLES.ADMIN, ROLES.PRINCIPAL].includes(user.role as never)) throw AppError.forbidden('Only the Administrator or Principal can cancel an approved order.');
      if (String(rec.userId) === user.id) throw AppError.forbidden('You cannot cancel your own service record.');
      if (JOINABLE_KINDS.includes(rec.kind) && (await this.joiningFor(rec))) throw AppError.conflict('A joining report exists for this order. Cancel the joining report first.');
    } else if (String(rec.createdBy) !== user.id) await this.assertManage(user, rec.departmentId);
    rec.status = 'CANCELLED';
    rec.history.push(event(user, 'CANCELLED', from, 'CANCELLED', reason) as never);
    await rec.save();
    if (from === 'APPROVED') await this.rebuild(rec.facultyId, user, req, true, rec.toObject() as IServiceRecord);
    await this.audit('SERVICE_RECORD_CANCELLED', rec, user, { from, reason }, req);
    return rec.toObject();
  }

  /** A correction to an approved record: a new draft that replaces it only when approved */
  async revise(id: string, reason: string, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (rec.status !== 'APPROVED') throw AppError.conflict('Only an approved record is corrected this way.');
    if (String(rec.userId) === user.id) throw AppError.forbidden('You cannot correct your own service record.');
    await this.assertManage(user, rec.departmentId);
    const groupId = rec.groupId ?? rec._id;
    if (await ServiceRecord.exists(q({ groupId, status: { $in: [...EDITABLE, ...OPEN] } }))) throw AppError.conflict('A correction to this record is already in progress.');
    const { _id, createdAt: _c, updatedAt: _u, appliedAt: _a, approvedAt: _p, ...copy } = rec.toObject() as IServiceRecord;
    const top = await ServiceRecord.findOne({ groupId }).sort({ version: -1 }).select('version').lean();
    const next = await ServiceRecord.create({
      ...copy,
      groupId,
      supersedes: _id,
      version: (top?.version ?? rec.version) + 1,
      status: 'DRAFT',
      step: 0,
      approvals: [],
      history: [event(user, 'CORRECTION_STARTED', undefined, 'DRAFT', reason)],
      createdBy: new Types.ObjectId(user.id),
      createdByName: user.name ?? '',
    } as never);
    await this.audit('SERVICE_RECORD_CORRECTION', next as unknown as IServiceRecord, user, { corrects: id, reason }, req);
    return (next as unknown as { toObject: () => IServiceRecord }).toObject();
  }

  /**
   * An HRMS value an administrator accepted over a verified one: recorded as an approved service
   * event, so the timeline shows where the change came from.
   */
  async recordFromHrms(facultyId: unknown, change: Pick<IServiceRecord, 'kind' | 'effectiveDate'> & Partial<IServiceRecord>, user: Actor, req?: Request) {
    const f = await Faculty.findById(facultyId as string).select('name employeeId designation departmentId userId').lean();
    if (!f?.departmentId) throw AppError.notFound('Faculty member not found.');
    if (String(f.userId) === user.id) throw AppError.forbidden('You cannot accept a change to your own service record.');
    const _id = new Types.ObjectId();
    const now = new Date();
    const doc = {
      ...change,
      _id,
      groupId: _id,
      facultyId: f._id,
      userId: f.userId,
      departmentId: f.departmentId,
      facultyName: f.name,
      employeeId: f.employeeId,
      documentIds: [],
      source: 'HRMS',
      createdByName: 'HRMS sync',
      status: 'APPROVED',
      approvedAt: now,
      approvals: [{ step: 0, label: 'HRMS value accepted', by: new Types.ObjectId(user.id), byName: user.name ?? '', role: user.role, at: now }],
      history: [event(null, 'RECEIVED_FROM_HRMS', undefined, 'SUBMITTED'), event(user, 'APPROVED', 'SUBMITTED', 'APPROVED')],
    } as unknown as IServiceRecord;
    this.previous(doc, f);
    await this.problems(doc);
    await this.checkFields(doc);
    await this.conflicts(doc);
    const rec = await ServiceRecord.create(doc);
    await this.rebuild(f._id, user, req);
    await this.audit('SERVICE_RECORD_FROM_HRMS', rec, user, {}, req);
    return rec.toObject();
  }

  private audit(action: string, rec: IServiceRecord, user: Actor | null, details: Record<string, unknown>, req?: Request, previousState?: unknown) {
    return recordAudit({
      userId: user?.id,
      action,
      module: 'SERVICE_RECORDS',
      resource: 'ServiceRecord',
      resourceId: String(rec._id),
      details: { kind: rec.kind, faculty: rec.facultyName, employeeId: rec.employeeId, orderNumber: rec.orderNumber, status: rec.status, version: rec.version, ...details },
      previousState,
      req,
    } as never);
  }

  // ───────── taking effect ─────────

  /**
   * Works the employment summary out again from the approved records in force today. Designation
   * and department are written only when the record that sets them has not taken effect yet, or
   * when a correction or cancellation changed the history (force).
   */
  async rebuild(facultyId: unknown, user: Actor | null, req?: Request, force = false, undone?: IServiceRecord) {
    const policy = await servicePolicy();
    const now = new Date();
    const faculty = await Faculty.findById(facultyId as string);
    if (!faculty) return;
    const all = (await ServiceRecord.find({ facultyId: faculty._id }).sort({ effectiveDate: 1, createdAt: 1 }).lean()) as IServiceRecord[];
    const approved = all.filter((r) => r.status === 'APPROVED');
    const rows = approved.filter((r) => +new Date(r.effectiveDate) <= +now);
    const groupById = new Map(all.map((r) => [String(r._id), groupOf(r)]));
    const joined = new Set(rows.filter((r) => r.kind === 'JOINING').map((r) => groupById.get(String(r.orderId))));

    let status: EmploymentStatus | 'DERIVE' | undefined;
    let joiningDate: Date | undefined;
    let contract: [Date | undefined, Date | undefined] = [undefined, undefined];
    let probationEnd: Date | undefined;
    let confirmed: boolean | undefined;
    let workLocation: string | undefined;
    let officer: Types.ObjectId | undefined;
    let designation: IServiceRecord | undefined;
    let department: IServiceRecord | undefined;
    let classification: string | undefined;
    const terms = (r: IServiceRecord) => {
      if (r.designation) designation = r;
      if (r.newDepartmentId) department = r;
      if (r.classification) {
        classification = r.classification;
        contract = [undefined, undefined];
      }
      if (r.contractStart || r.contractEnd) contract = [r.contractStart, r.contractEnd];
      workLocation = r.workLocation ?? workLocation;
      officer = r.reportingOfficerId ?? officer;
    };
    const took: Types.ObjectId[] = [];
    for (const r of rows) {
      if (r.kind === 'INITIAL_APPOINTMENT' && policy.joiningRequired && !joined.has(groupOf(r))) {
        status = 'AWAITING_JOINING';
        continue;
      }
      took.push(r._id);
      switch (r.kind) {
        case 'INITIAL_APPOINTMENT':
          contract = [undefined, undefined];
          probationEnd = r.probationEnd;
          confirmed = !r.probationEnd;
          terms(r);
          status = 'DERIVE';
          if (!policy.joiningRequired) joiningDate = r.effectiveDate;
          break;
        case 'JOINING': {
          workLocation = r.workLocation ?? workLocation;
          officer = r.reportingOfficerId ?? officer;
          const order = approved.find((o) => o.kind !== 'JOINING' && groupOf(o) === groupById.get(String(r.orderId)));
          if (order?.kind === 'INITIAL_APPOINTMENT') {
            joiningDate = r.effectiveDate;
            status = 'DERIVE';
          }
          break;
        }
        case 'PROBATION_COMPLETION':
        case 'CONFIRMATION':
          confirmed = true;
          terms(r);
          status = 'DERIVE';
          break;
        case 'STATUS_CHANGE':
          status = r.newStatus;
          break;
        case 'RESIGNATION':
          status = 'RESIGNED';
          break;
        case 'RETIREMENT':
          status = 'RETIRED';
          break;
        case 'TERMINATION':
          status = 'TERMINATED';
          break;
        case 'TRANSFER':
          terms(r);
          if (r.leavesInstitution) status = 'TRANSFERRED';
          break;
        default:
          terms(r);
      }
    }
    // Probation never ends by itself: it needs an order
    if (status === 'DERIVE') status = probationEnd && !confirmed ? 'ON_PROBATION' : contract[1] ? 'ON_CONTRACT' : 'ACTIVE';

    const before = await Faculty.findById(faculty._id).select('designation departmentId facultyCategory employment').lean();
    const $set: Record<string, unknown> = { 'employment.serviceManaged': approved.length > 0 };
    const $unset: Record<string, 1> = {};
    const put = (k: string, v: unknown) => {
      if (v === undefined) $unset[`employment.${k}`] = 1;
      else $set[`employment.${k}`] = v;
    };
    put('status', status);
    put('contractStart', contract[0]);
    put('contractEnd', contract[1]);
    put('probationEnd', probationEnd);
    put('workLocation', workLocation);
    put('reportingOfficerId', officer);
    if (joiningDate) put('joiningDate', joiningDate);
    if (confirmed !== undefined) put('probationStatus', confirmed ? 'CONFIRMED' : 'ON_PROBATION');
    if (classification) {
      $set.facultyCategory = classification;
      put('employmentType', PROFILE_TYPES.includes(classification) ? classification : 'OTHER');
    }
    const fresh = (r: IServiceRecord | undefined) => Boolean(r && (force || !r.appliedAt));
    // Cancelling the only order that set a value brings back what it had replaced
    const undo = undone?.appliedAt ? undone : undefined;
    const title = fresh(designation) ? designation!.designation : !designation && undo?.designation ? undo.previousDesignation : undefined;
    if (title) $set.designation = title;
    await Faculty.updateOne({ _id: faculty._id }, { $set, ...(Object.keys($unset).length ? { $unset } : {}) });
    if (title) await User.updateOne({ _id: faculty.userId }, { $set: { designation: title } });
    const move = fresh(department) ? String(department!.newDepartmentId) : !department && undo?.newDepartmentId && undo.previousDepartmentId ? String(undo.previousDepartmentId) : undefined;
    if (move && move !== String(faculty.departmentId)) {
      await assignmentService.apply(String(faculty.userId), { departmentId: move }, { id: user?.id ?? '', label: user ? `${user.role}:${user.name} (service order)` : 'service order' }, {}, req);
    }
    if (took.length) await ServiceRecord.updateMany(q({ _id: { $in: took }, appliedAt: null }), { $set: { appliedAt: now } });
    const after = await Faculty.findById(faculty._id).select('designation departmentId facultyCategory employment').lean();
    await recordAudit({ userId: user?.id, action: 'EMPLOYMENT_UPDATED', module: 'SERVICE_RECORDS', resource: 'Faculty', resourceId: String(faculty._id), previousState: before, newState: after, details: { faculty: faculty.name, status }, req } as never);
  }

  /** Orders dated in the future take effect on their day (run by the daily automation) */
  async applyDue(now = new Date()) {
    const due = await ServiceRecord.find(q({ status: 'APPROVED', appliedAt: null, effectiveDate: { $lte: now } })).select('facultyId kind').lean();
    const waiting = new Set((await Faculty.find(q({ _id: { $in: due.map((d) => d.facultyId) }, 'employment.status': 'AWAITING_JOINING' })).select('_id').lean()).map((f) => String(f._id)));
    // An appointment still waiting for its joining report has nothing to apply
    const ids = [...new Set(due.filter((d) => d.kind !== 'INITIAL_APPOINTMENT' || !waiting.has(String(d.facultyId))).map((d) => String(d.facultyId)))];
    const failed: string[] = [];
    for (const id of ids) await this.rebuild(id, null).catch((e) => failed.push(`${id}: ${e instanceof Error ? e.message : e}`));
    return { applied: ids.length - failed.length, failed };
  }
}

export const serviceRecordService = new ServiceRecordService();
