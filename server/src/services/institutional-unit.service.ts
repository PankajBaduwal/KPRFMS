import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import { InstitutionalUnit, InstitutionalContribution, CENTRE_TYPES, UNIT_KINDS, UNIT_LOG_TYPES, UNIT_ROLES, UNIT_STATUSES, type IInstitutionalUnit } from '../models/InstitutionalContribution.js';
import { Department } from '../models/Department.js';
import { Faculty } from '../models/Faculty.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { rolePermissionService } from './role-permission.service.js';
import { checkDocuments, documentList, event, notifyPeople, notifyStep, type Actor } from './approval-steps.js';

/**
 * Laboratories and centres: who is responsible and since when, and what happened there. A
 * laboratory is added by the department or institution; a centre starts as a proposal that the
 * Principal or Administrator approves. Equipment is a list of references into the institution's
 * own stock register, not an inventory.
 */
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid reference');
const day = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date');
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === '' || v === null ? undefined : v), s.optional());
const txt = (n: number) => opt(z.string().trim().max(n));
const body = {
  name: z.string().trim().min(3, 'Enter a name').max(200),
  centreType: opt(z.enum(CENTRE_TYPES)),
  departmentId: opt(objectId),
  purpose: txt(2000),
  objectives: txt(3000),
  establishmentDate: opt(day),
  approvalOrder: txt(120),
  fundingSource: txt(200),
  facilities: txt(3000),
  equipmentReferences: z.array(z.string().trim().min(1).max(200)).max(200).default([]),
  collaborations: txt(2000),
  outcomes: txt(3000),
  documentIds: z.array(objectId).max(20).default([]),
};
export const unitInput = z.object({ kind: z.enum(UNIT_KINDS), ...body });
export const unitUpdate = z.object(body);
export const memberInput = z.object({ facultyId: objectId, role: z.enum(UNIT_ROLES), from: day, to: opt(day), responsibilities: txt(1000) });
export const logInput = z.object({ type: z.enum(UNIT_LOG_TYPES), date: day, title: z.string().trim().min(3).max(200), details: txt(2000), reference: txt(200) });
export const unitStatusInput = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED', 'REJECTED']), comment: z.string().trim().max(2000).optional(), approvalOrder: txt(120), establishmentDate: opt(day) });
export const unitQuery = z.object({
  kind: z.enum(UNIT_KINDS).optional(),
  status: z.enum(UNIT_STATUSES).optional(),
  departmentId: objectId.optional(),
  mine: z.enum(['1']).optional(),
  search: z.string().trim().max(100).optional(),
  sort: z.enum(['name', 'status', 'establishmentDate', 'updatedAt']).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const HEADS = ['DIRECTOR', 'COORDINATOR', 'LAB_IN_CHARGE', 'CO_IN_CHARGE', 'FOUNDER'];
const q = (o: Record<string, unknown>) => o as never;
const current = (m: { from: Date; to?: Date }) => +new Date(m.from) <= Date.now() && (!m.to || +new Date(m.to) >= Date.now() - 86_400_000);
const link = (id: string) => `/portal/contributions?tab=units&open=${id}`;
const isTop = (u: Actor) => u.role === ROLES.PRINCIPAL || u.role === ROLES.ADMIN;

class InstitutionalUnitService {
  private async canManage(user: Actor, u: Pick<IInstitutionalUnit, 'departmentId'>) {
    if (!(await rolePermissionService.can(user.role, 'MANAGE_UNITS'))) return isTop(user);
    return user.role !== ROLES.HOD || (Boolean(user.departmentId) && String(u.departmentId) === user.departmentId);
  }

  private isHead(user: Actor, u: IInstitutionalUnit) {
    return u.members.some((m) => String(m.userId) === user.id && HEADS.includes(m.role) && current(m));
  }

  /** The proposer until it is approved, then whoever runs it */
  private async canEdit(user: Actor, u: IInstitutionalUnit) {
    if (u.status === 'CLOSED' || u.status === 'REJECTED') return false;
    if (u.status === 'PROPOSED') return String(u.createdBy) === user.id || (await this.canManage(user, u));
    return this.isHead(user, u) || (await this.canManage(user, u));
  }

  private async find(id: string) {
    const u = Types.ObjectId.isValid(id) ? await InstitutionalUnit.findById(id) : null;
    if (!u) throw AppError.notFound('Laboratory or centre not found.');
    return u;
  }

  /** A proposal or a refusal is between the proposer and those who decide */
  private async assertSee(user: Actor, u: IInstitutionalUnit) {
    if (!['PROPOSED', 'REJECTED'].includes(u.status)) return;
    if (String(u.createdBy) === user.id || [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN].includes(user.role as never) || u.members.some((m) => String(m.userId) === user.id)) return;
    if (user.role === ROLES.HOD && String(u.departmentId) === user.departmentId) return;
    throw AppError.notFound('Laboratory or centre not found.');
  }

  async list(user: Actor, p: z.infer<typeof unitQuery>) {
    const me = new Types.ObjectId(user.id);
    const and: Record<string, unknown>[] = [];
    if (![ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN].includes(user.role as never)) {
      and.push({ $or: [{ status: { $nin: ['PROPOSED', 'REJECTED'] } }, { createdBy: me }, { 'members.userId': me }, ...(user.role === ROLES.HOD && user.departmentId ? [{ departmentId: new Types.ObjectId(user.departmentId) }] : [])] });
    }
    if (p.kind) and.push({ kind: p.kind });
    if (p.status) and.push({ status: p.status });
    if (p.departmentId) and.push({ departmentId: new Types.ObjectId(p.departmentId) });
    if (p.mine) and.push({ $or: [{ 'members.userId': me }, { createdBy: me }] });
    if (p.search) {
      const rx = new RegExp(p.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      and.push({ $or: [{ name: rx }, { 'members.name': rx }] });
    }
    const where = q(and.length ? { $and: and } : {});
    const [rows, total, departments] = await Promise.all([
      InstitutionalUnit.find(where).select('kind name centreType departmentId status establishmentDate members createdByName updatedAt').sort({ [p.sort]: p.dir === 'asc' ? 1 : -1, _id: 1 } as never).skip((p.page - 1) * p.limit).limit(p.limit).lean(),
      InstitutionalUnit.countDocuments(where),
      Department.find({}).select('code name').lean(),
    ]);
    const dept = new Map(departments.map((d) => [String(d._id), d.name]));
    return {
      items: (rows as IInstitutionalUnit[]).map(({ members, ...u }) => ({ ...u, department: u.departmentId ? dept.get(String(u.departmentId)) : undefined, people: members.filter(current).map((m) => ({ name: m.name, role: m.role })) })),
      total,
      page: p.page,
      pages: Math.max(1, Math.ceil(total / p.limit)),
      canAddLab: (await rolePermissionService.can(user.role, 'MANAGE_UNITS')) || isTop(user),
    };
  }

  async get(id: string, user: Actor) {
    const u = (await this.find(id)).toObject() as IInstitutionalUnit;
    await this.assertSee(user, u);
    const [documents, department, contributions, edit, manage] = await Promise.all([
      documentList(u.documentIds),
      u.departmentId ? Department.findById(u.departmentId).select('code name').lean() : null,
      InstitutionalContribution.find(q({ unitId: u._id, status: 'VERIFIED' })).select('title facultyName startDate academicYear').sort({ startDate: -1 }).limit(50).lean(),
      this.canEdit(user, u),
      this.canManage(user, u),
    ]);
    const inside = manage || edit || u.members.some((m) => String(m.userId) === user.id);
    return {
      ...u,
      log: [...u.log].sort((a, b) => +new Date(b.date) - +new Date(a.date)),
      // Evidence files open only for those the document check lets through, so they are listed only for them
      documents: inside ? documents : [],
      history: inside ? u.history : [],
      department: department?.name,
      contributions,
      canEdit: edit,
      canAssign: !['CLOSED', 'REJECTED'].includes(u.status) && (manage || (u.status === 'PROPOSED' && String(u.createdBy) === user.id)),
      canLog: u.status === 'ACTIVE' && edit,
      canDecide: u.status === 'PROPOSED' && isTop(user) && String(u.createdBy) !== user.id,
      canClose: ['ACTIVE', 'SUSPENDED'].includes(u.status) && (u.kind === 'CENTRE' ? isTop(user) : manage),
    };
  }

  private async clean(input: z.infer<typeof unitUpdate>, kind: string, user: Actor, keep?: IInstitutionalUnit) {
    if (input.departmentId && !(await Department.exists({ _id: input.departmentId, isActive: true }))) throw AppError.badRequest('The department was not found or is inactive.');
    if (kind === 'LAB' && !input.departmentId) throw AppError.badRequest('Choose the department the laboratory belongs to.');
    if (kind === 'CENTRE' && !input.centreType) throw AppError.badRequest('Choose the kind of centre.');
    const rx = new RegExp(`^${input.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    if (await InstitutionalUnit.exists(q({ kind, name: rx, status: { $nin: ['CLOSED', 'REJECTED'] }, ...(keep ? { _id: { $ne: keep._id } } : {}) }))) throw AppError.conflict(`A ${kind === 'LAB' ? 'laboratory' : 'centre'} with this name already exists.`);
    return {
      ...input,
      centreType: kind === 'CENTRE' ? input.centreType : undefined,
      departmentId: input.departmentId ? new Types.ObjectId(input.departmentId) : undefined,
      establishmentDate: input.establishmentDate ? new Date(input.establishmentDate) : undefined,
      documentIds: await checkDocuments(input.documentIds, user.id, keep?.documentIds),
    };
  }

  async create(input: z.infer<typeof unitInput>, user: Actor, req?: Request) {
    const lab = input.kind === 'LAB';
    if (lab && !(await this.canManage(user, { departmentId: input.departmentId as never }))) throw AppError.forbidden('Laboratories are added by the HOD of the department or the institution.');
    const { kind, ...rest } = input;
    const doc = await this.clean(rest, kind, user);
    if (!lab && !doc.purpose) throw AppError.badRequest('Describe the purpose of the centre.');
    const status = lab ? 'ACTIVE' : 'PROPOSED';
    const u = await InstitutionalUnit.create({ ...doc, kind, status, history: [event(user, lab ? 'CREATED' : 'PROPOSED', undefined, status)], createdBy: new Types.ObjectId(user.id), createdByName: user.name ?? '' } as never);
    await this.audit(lab ? 'LAB_CREATED' : 'CENTRE_PROPOSED', u as never, user, {}, req);
    if (!lab) await notifyStep({ step: { label: 'Centre approval', roles: [ROLES.PRINCIPAL, ROLES.ADMIN] }, departmentId: undefined, exclude: [user.id], title: 'New centre proposed', message: `${user.name} proposed "${input.name}".`, url: link(String(u._id)), type: 'INSTITUTIONAL_UNIT', id: String(u._id) });
    return this.get(String(u._id), user);
  }

  async update(id: string, input: z.infer<typeof unitUpdate>, user: Actor, req?: Request) {
    const u = await this.find(id);
    await this.assertSee(user, u);
    if (!(await this.canEdit(user, u))) throw AppError.forbidden('You cannot change this laboratory or centre.');
    const doc = await this.clean(input, u.kind, user, u);
    if (String(doc.departmentId ?? '') !== String(u.departmentId ?? '') && !(await this.canManage(user, doc as never))) throw AppError.forbidden('You cannot move this to another department.');
    // The order under which an approved centre exists is part of its approval
    if (u.kind === 'CENTRE' && u.status !== 'PROPOSED' && !isTop(user) && (doc.approvalOrder !== u.approvalOrder || +(doc.establishmentDate ?? 0) !== +(u.establishmentDate ?? 0))) throw AppError.forbidden('The approval order and establishment date of an approved centre are changed by the Principal or Administrator.');
    const before = u.toObject();
    u.set(doc);
    u.history.push(event(user, 'UPDATED', u.status, u.status) as never);
    await u.save();
    await this.audit('UNIT_UPDATED', u, user, {}, req, before);
    return this.get(id, user);
  }

  async setStatus(id: string, input: z.infer<typeof unitStatusInput>, user: Actor, req?: Request) {
    const u = await this.find(id);
    await this.assertSee(user, u);
    const from = u.status;
    const to = input.status;
    const proposal = from === 'PROPOSED';
    const allowed: Record<string, string[]> = { PROPOSED: ['ACTIVE', 'REJECTED'], ACTIVE: ['SUSPENDED', 'CLOSED'], SUSPENDED: ['ACTIVE', 'CLOSED'] };
    if (!allowed[from]?.includes(to)) throw AppError.conflict(`This cannot go from ${from.toLowerCase()} to ${to.toLowerCase()}.`);
    if (u.kind === 'CENTRE' && !isTop(user)) throw AppError.forbidden('Only the Principal or Administrator decides on a centre.');
    if (proposal && String(u.createdBy) === user.id) throw AppError.forbidden('Someone else must decide on your own proposal.');
    if (!proposal && !(await this.canManage(user, u))) throw AppError.forbidden('You cannot change the status of this laboratory.');
    if (to !== 'ACTIVE' && (input.comment?.length ?? 0) < 5) throw AppError.badRequest('Give a reason of at least 5 characters.');
    u.status = to;
    if (proposal && to === 'ACTIVE') {
      u.approvalOrder = input.approvalOrder ?? u.approvalOrder;
      u.establishmentDate = input.establishmentDate ? new Date(input.establishmentDate) : (u.establishmentDate ?? new Date());
    }
    if (to === 'CLOSED') {
      u.closedAt = new Date();
      for (const m of u.members) if (!m.to || +m.to > Date.now()) m.to = new Date();
    }
    u.history.push(event(user, proposal ? (to === 'ACTIVE' ? 'APPROVED' : 'REJECTED') : to === 'ACTIVE' ? 'REACTIVATED' : to, from, to, input.comment) as never);
    await u.save();
    await this.audit('UNIT_STATUS_CHANGED', u, user, { from, to, comment: input.comment }, req);
    if (proposal) await notifyPeople([String(u.createdBy)], { title: `Centre ${to === 'ACTIVE' ? 'approved' : 'not approved'}`, message: `"${u.name}" was ${to === 'ACTIVE' ? 'approved' : 'rejected'} by ${user.name}.${input.comment ? ` ${input.comment}` : ''}`, url: link(id), type: 'INSTITUTIONAL_UNIT', id, kind: to === 'ACTIVE' ? 'APPROVED' : 'REJECTED' });
    return this.get(id, user);
  }

  async addMember(id: string, input: z.infer<typeof memberInput>, user: Actor, req?: Request) {
    const u = await this.find(id);
    await this.assertSee(user, u);
    const proposer = u.status === 'PROPOSED' && String(u.createdBy) === user.id;
    if (['CLOSED', 'REJECTED'].includes(u.status)) throw AppError.conflict('This laboratory or centre is closed.');
    if (!proposer && !(await this.canManage(user, u))) throw AppError.forbidden('You cannot assign people here.');
    const f = await Faculty.findById(input.facultyId).select('name userId').lean();
    if (!f) throw AppError.badRequest('The faculty member was not found.');
    const from = new Date(input.from);
    const to = input.to ? new Date(input.to) : undefined;
    if (to && to < from) throw AppError.badRequest('The end date is before the start date.');
    const clash = u.members.some((m) => String(m.facultyId) === input.facultyId && m.role === input.role && (!to || +m.from <= +to) && (!m.to || +m.to >= +from));
    if (clash) throw AppError.conflict(`${f.name} already has this role in that period.`);
    u.members.push({ facultyId: f._id, userId: f.userId, name: f.name, role: input.role, from, to, responsibilities: input.responsibilities } as never);
    u.history.push(event(user, 'PERSON_ASSIGNED', u.status, u.status, `${f.name}: ${input.role.toLowerCase().replace(/_/g, ' ')}`) as never);
    await u.save();
    await this.audit('UNIT_MEMBER_ADDED', u, user, { person: f.name, role: input.role }, req);
    if (String(f.userId) !== user.id) await notifyPeople([String(f.userId)], { title: 'New responsibility', message: `You were assigned to "${u.name}" as ${input.role.toLowerCase().replace(/_/g, ' ')}.`, url: link(id), type: 'INSTITUTIONAL_UNIT', id, kind: 'APPROVED' });
    return this.get(id, user);
  }

  /** Ends an assignment; the person stays in the history */
  async endMember(id: string, memberId: string, to: string, user: Actor, req?: Request) {
    const u = await this.find(id);
    await this.assertSee(user, u);
    if (!(await this.canManage(user, u)) && !(u.status === 'PROPOSED' && String(u.createdBy) === user.id)) throw AppError.forbidden('You cannot change assignments here.');
    const m = u.members.find((x) => String(x._id) === memberId);
    if (!m) throw AppError.notFound('Assignment not found.');
    if (+new Date(to) < +m.from) throw AppError.badRequest('The end date is before the start date.');
    m.to = new Date(to);
    u.history.push(event(user, 'ASSIGNMENT_ENDED', u.status, u.status, `${m.name}: ${m.role.toLowerCase().replace(/_/g, ' ')}`) as never);
    await u.save();
    await this.audit('UNIT_MEMBER_ENDED', u, user, { person: m.name, role: m.role, to }, req);
    return this.get(id, user);
  }

  async addLog(id: string, input: z.infer<typeof logInput>, user: Actor, req?: Request) {
    const u = await this.find(id);
    await this.assertSee(user, u);
    if (u.status !== 'ACTIVE') throw AppError.conflict('Entries can be added only while it is active.');
    if (!(await this.canEdit(user, u))) throw AppError.forbidden('Only the people in charge can add entries.');
    if (+new Date(input.date) > Date.now() + 86_400_000) throw AppError.badRequest('The date is in the future.');
    if (u.log.length >= 2000) throw AppError.badRequest('This register is full.');
    u.log.push({ ...input, date: new Date(input.date), byName: user.name ?? '', by: new Types.ObjectId(user.id), at: new Date() } as never);
    await u.save();
    await this.audit('UNIT_LOG_ADDED', u, user, { type: input.type, title: input.title }, req);
    return this.get(id, user);
  }

  private audit(action: string, u: Pick<IInstitutionalUnit, '_id' | 'name' | 'kind' | 'status'>, user: Actor, details: Record<string, unknown>, req?: Request, previousState?: unknown) {
    return recordAudit({ userId: user.id, action, module: 'CONTRIBUTIONS', resource: 'InstitutionalUnit', resourceId: String(u._id), details: { name: u.name, kind: u.kind, status: u.status, ...details }, previousState, req } as never);
  }
}

export const institutionalUnitService = new InstitutionalUnitService();
