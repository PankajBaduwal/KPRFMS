import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import {
  InstitutionalContribution,
  InstitutionalUnit,
  CONTRIBUTION_CATEGORIES,
  CONTRIBUTION_CATEGORY_KEYS,
  CONTRIBUTION_PENDING,
  CONTRIBUTION_ROLES,
  CONTRIBUTION_STATUSES,
  type ContributionCategory,
  type ContributionCategoryDef,
  type IInstitutionalContribution,
  type IParticipant,
} from '../models/InstitutionalContribution.js';
import { AccreditationTemplate } from '../models/AccreditationTemplate.js';
import { Faculty } from '../models/Faculty.js';
import { FacultyCommittee } from '../models/FacultyCommittee.js';
import { ReportSnapshot } from '../models/ReportSnapshot.js';
import { Student } from '../models/Student.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { computeAcademicYearForDate, isValidAcademicYear } from '../utils/academicYear.js';
import { recordAudit } from '../audit/auditLogger.js';
import { delegationService } from './delegation.service.js';
import { rolePermissionService } from './role-permission.service.js';
import { alreadyActed, checkDocuments, documentList, event, holdsStep, INSTITUTION_WIDE, notifyPeople, notifyStep, servicePolicy, type Actor } from './approval-steps.js';

/**
 * Institutional contributions: one record per piece of work, shared by everyone who did it.
 * The owner submits; the institution's approval levels decide; only a VERIFIED record counts in
 * the appraisal's verified figure. Work done as part of a committee links to the committee
 * record instead of being counted again.
 */

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid reference');
const day = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date');
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === '' || v === null ? undefined : v), s.optional());
export const contributionInput = z.object({
  category: z.enum(CONTRIBUTION_CATEGORY_KEYS as [ContributionCategory, ...ContributionCategory[]]),
  title: z.string().trim().min(3, 'Enter a title').max(200),
  role: z.enum(CONTRIBUTION_ROLES as [string, ...string[]]),
  academicYear: opt(z.string()),
  startDate: day,
  endDate: opt(day),
  activitiesCount: z.coerce.number().int().min(0).max(10_000).default(1),
  description: opt(z.string().trim().max(3000)),
  outcomes: opt(z.string().trim().max(3000)),
  details: z.record(z.string(), z.unknown()).default({}),
  participants: z.array(z.object({ facultyId: objectId, role: z.enum(CONTRIBUTION_ROLES as [string, ...string[]]) })).max(50).default([]),
  unitId: opt(objectId),
  committeeId: opt(objectId),
  accreditationTemplateId: opt(objectId),
  reportSnapshotId: opt(objectId),
  studentIds: z.array(objectId).max(200).default([]),
  documentIds: z.array(objectId).max(20).default([]),
  submit: z.boolean().optional(),
});
export type ContributionInput = z.infer<typeof contributionInput>;
export const contributionDecision = z.object({ action: z.enum(['APPROVE', 'RETURN', 'REJECT']), comment: z.string().trim().max(2000).optional() });
export const contributionQuery = z.object({
  scope: z.enum(['mine', 'team']).default('mine'),
  category: z.enum(CONTRIBUTION_CATEGORY_KEYS as [ContributionCategory, ...ContributionCategory[]]).optional(),
  status: z.enum(CONTRIBUTION_STATUSES).optional(),
  waiting: z.enum(['me']).optional(),
  academicYear: z.string().max(9).optional(),
  departmentId: objectId.optional(),
  facultyId: objectId.optional(),
  unitId: objectId.optional(),
  search: z.string().trim().max(100).optional(),
  sort: z.enum(['startDate', 'title', 'facultyName', 'updatedAt', 'status']).default('startDate'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const EDITABLE = ['DRAFT', 'RETURNED_FOR_CORRECTION'];
const q = (o: Record<string, unknown>) => o as never;
const link = (tab: string, id: string) => `/portal/contributions?tab=${tab}&open=${id}`;
const keyOf = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const def = (c: ContributionCategory): ContributionCategoryDef => CONTRIBUTION_CATEGORIES[c];

function cleanDetails(category: ContributionCategory, raw: Record<string, unknown>) {
  const fields = def(category).fields;
  const unknown = Object.keys(raw).filter((k) => !fields.some((f) => f.key === k));
  if (unknown.length) throw AppError.badRequest(`Unknown detail: ${unknown.join(', ')}.`);
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = raw[f.key];
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'NUMBER') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw AppError.badRequest(`${f.label} must be a whole number.`);
      out[f.key] = n;
    } else {
      if (typeof v !== 'string') throw AppError.badRequest(`${f.label} must be text.`);
      const s = v.trim().slice(0, f.type === 'LONG_TEXT' ? 3000 : 300);
      if (f.type === 'SELECT' && !f.options!.includes(s)) throw AppError.badRequest(`Choose one of the listed options for ${f.label}.`);
      if (s) out[f.key] = s;
    }
  }
  return out;
}

class ContributionService {
  private involved(user: Actor, r: Pick<IInstitutionalContribution, 'userId' | 'participants'>) {
    return String(r.userId) === user.id || r.participants.some((p) => String(p.userId) === user.id);
  }

  private async canSee(user: Actor, r: IInstitutionalContribution) {
    if (String(r.userId) === user.id) return true;
    if (r.status === 'DRAFT') return false;
    if (this.involved(user, r) || INSTITUTION_WIDE.includes(user.role)) return true;
    if (user.role === ROLES.HOD) return Boolean(user.departmentId) && String(r.departmentId) === user.departmentId;
    return this.isDelegate(user, r);
  }

  private async isDelegate(user: Actor, r: Pick<IInstitutionalContribution, '_id'>) {
    return user.role === ROLES.FACULTY && delegationService.assertDelegateMayVerify(user.id, 'CONTRIBUTION', String(r._id)).then(() => true, () => false);
  }

  /** The current step's role, or a delegate standing in for the HOD */
  private async mayDecide(user: Actor, r: IInstitutionalContribution, steps: Array<{ label: string; roles: string[] }>, permitted?: boolean) {
    if (!CONTRIBUTION_PENDING.includes(r.status) || this.involved(user, r) || alreadyActed(user, r.approvals)) return false;
    if (user.role === ROLES.FACULTY) return Boolean(steps[r.step]?.roles.includes(ROLES.HOD)) && this.isDelegate(user, r);
    return holdsStep(user, steps[r.step], r.departmentId) && (permitted ?? (await rolePermissionService.can(user.role, 'VERIFY_CONTRIBUTIONS')));
  }

  private async load(id: string, user: Actor) {
    const r = Types.ObjectId.isValid(id) ? await InstitutionalContribution.findById(id) : null;
    if (!r || !(await this.canSee(user, r))) throw AppError.notFound('Contribution not found.');
    return r;
  }

  async options(user: Actor) {
    const [policy, units, committees, templates, snapshots, delegate] = await Promise.all([
      servicePolicy(),
      InstitutionalUnit.find({ status: 'ACTIVE' }).select('kind name departmentId').sort({ name: 1 }).lean(),
      FacultyCommittee.find(q({ userId: new Types.ObjectId(user.id), status: { $ne: 'REJECTED' } })).select('title role academicYear status').sort({ startDate: -1 }).lean(),
      AccreditationTemplate.find({}).select('name framework version status').sort({ name: 1 }).limit(200).lean(),
      ReportSnapshot.find({ kind: 'ACCREDITATION' } as never).select('title academicYear status').sort({ createdAt: -1 }).limit(100).lean(),
      user.role === ROLES.FACULTY ? delegationService.mine(user.id).then((m) => m.recordTypes.includes('CONTRIBUTION')) : false,
    ]);
    return {
      categories: CONTRIBUTION_CATEGORY_KEYS.map((key) => ({ key, ...def(key) })),
      statuses: CONTRIBUTION_STATUSES,
      steps: policy.contributionSteps,
      units: units.map((u) => ({ _id: String(u._id), kind: u.kind, name: u.name })),
      committees: committees.map((c) => ({ _id: String(c._id), title: c.title, academicYear: c.academicYear, status: c.status })),
      templates: (templates as unknown as Array<Record<string, unknown>>).map((t) => ({ _id: String(t._id), name: t.name, framework: t.framework })),
      reports: (snapshots as unknown as Array<Record<string, unknown>>).map((s) => ({ _id: String(s._id), name: s.title, academicYear: s.academicYear })),
      canVerify: user.role === ROLES.FACULTY ? delegate : await rolePermissionService.can(user.role, 'VERIFY_CONTRIBUTIONS'),
    };
  }

  /** Colleagues to share a record with: name and employee ID only */
  async colleagues(search: string) {
    const s = search.trim().slice(0, 60);
    if (s.length < 2) return [];
    const rx = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const rows = await Faculty.find({ $or: [{ name: rx }, { employeeId: rx }] }).select('name employeeId').sort({ name: 1 }).limit(20).lean();
    return rows.map((f) => ({ _id: String(f._id), name: f.name, employeeId: f.employeeId }));
  }

  /** One student by full register number: faculty cannot browse the student list, so there is no search */
  async students(registerNumber: string) {
    const s = await Student.findOne({ registerNumber: registerNumber.trim().toUpperCase().slice(0, 40) }).select('name registerNumber').lean();
    return s ? [{ _id: String(s._id), name: s.name, number: s.registerNumber }] : [];
  }

  private async build(input: ContributionInput, user: Actor, keep?: IInstitutionalContribution) {
    const me = await Faculty.findOne({ userId: user.id }).select('name departmentId').lean();
    if (!me) throw AppError.forbidden('Only people with a faculty profile can record contributions.');
    if (!me.departmentId) throw AppError.badRequest('Your profile is not linked to a department.');
    const c = def(input.category);
    if (!c.roles.includes(input.role)) throw AppError.badRequest(`Choose one of the roles for ${c.label.toLowerCase()}.`);
    const startDate = new Date(input.startDate);
    const endDate = input.endDate ? new Date(input.endDate) : undefined;
    if (endDate && endDate < startDate) throw AppError.badRequest('The end date is before the start date.');
    if (+startDate > Date.now() + 366 * 86_400_000) throw AppError.badRequest('The start date is more than a year ahead.');
    const academicYear = input.academicYear ?? computeAcademicYearForDate(startDate);
    if (!isValidAcademicYear(academicYear)) throw AppError.badRequest('The academic year is not valid.');

    const others = input.participants.filter((p) => p.facultyId !== String(me._id));
    if (new Set(others.map((p) => p.facultyId)).size !== others.length) throw AppError.badRequest('The same person is listed twice.');
    const people = await Faculty.find({ _id: { $in: others.map((p) => new Types.ObjectId(p.facultyId)) } }).select('name userId').lean();
    const participants: IParticipant[] = others.map((p) => {
      const f = people.find((x) => String(x._id) === p.facultyId);
      if (!f) throw AppError.badRequest('One of the people listed was not found.');
      if (!c.roles.includes(p.role)) throw AppError.badRequest(`Choose one of the roles for ${c.label.toLowerCase()} for ${f.name}.`);
      return { facultyId: f._id, userId: f.userId, name: f.name, role: p.role };
    });

    let unit: { _id: Types.ObjectId; name: string } | null = null;
    if (input.unitId) {
      if (!c.unit) throw AppError.badRequest(`${c.label} is not linked to a laboratory or centre.`);
      unit = await InstitutionalUnit.findOne(q({ _id: input.unitId, kind: c.unit, $or: [{ status: { $in: ['ACTIVE', 'SUSPENDED', 'PROPOSED'] } }, ...(keep?.unitId ? [{ _id: keep.unitId }] : [])] })).select('name').lean();
      if (!unit) throw AppError.badRequest(`Choose an existing ${c.unit === 'LAB' ? 'laboratory' : 'centre'}.`);
    }
    if (input.committeeId && !(await FacultyCommittee.exists(q({ _id: input.committeeId, userId: new Types.ObjectId(user.id) })))) throw AppError.badRequest('Choose one of your own committee records.');
    if ((input.accreditationTemplateId || input.reportSnapshotId) && !c.accreditation) throw AppError.badRequest('Only accreditation support is linked to an accreditation report.');
    if (input.accreditationTemplateId && !(await AccreditationTemplate.exists({ _id: input.accreditationTemplateId }))) throw AppError.badRequest('The accreditation template was not found.');
    if (input.reportSnapshotId && !(await ReportSnapshot.exists({ _id: input.reportSnapshotId, kind: 'ACCREDITATION' } as never))) throw AppError.badRequest('The accreditation report was not found.');
    const studentIds = [...new Set(input.studentIds)];
    if (studentIds.length) {
      if (!c.students) throw AppError.badRequest(`${c.label} does not list students.`);
      if ((await Student.countDocuments({ _id: { $in: studentIds } })) !== studentIds.length) throw AppError.badRequest('One of the students was not found.');
    }
    return {
      facultyId: me._id,
      userId: new Types.ObjectId(user.id),
      departmentId: me.departmentId,
      facultyName: me.name,
      academicYear,
      category: input.category,
      title: input.title,
      titleKey: keyOf(input.title),
      role: input.role,
      startDate,
      endDate,
      activitiesCount: input.activitiesCount,
      description: input.description,
      outcomes: input.outcomes,
      details: cleanDetails(input.category, input.details),
      participants,
      unitId: unit?._id,
      unitName: unit?.name,
      committeeId: input.committeeId ? new Types.ObjectId(input.committeeId) : undefined,
      accreditationTemplateId: input.accreditationTemplateId ? new Types.ObjectId(input.accreditationTemplateId) : undefined,
      reportSnapshotId: input.reportSnapshotId ? new Types.ObjectId(input.reportSnapshotId) : undefined,
      studentIds: studentIds.map((s) => new Types.ObjectId(s)),
      documentIds: await checkDocuments(input.documentIds, user.id, keep?.documentIds),
    };
  }

  /** The same work recorded by a colleague who is on it too, or twice by one person */
  private async noDuplicate(r: Pick<IInstitutionalContribution, 'category' | 'titleKey' | 'unitId' | 'details' | 'startDate' | 'endDate' | 'facultyId' | 'participants'>, except?: unknown) {
    const people = [r.facultyId, ...r.participants.map((p) => p.facultyId)];
    const same: Record<string, unknown>[] = [{ titleKey: r.titleKey }];
    if (r.unitId) same.push({ unitId: r.unitId, 'details.workType': r.details.workType });
    const until = r.endDate ?? new Date(+r.startDate + 1);
    const hit = await InstitutionalContribution.findOne(
      q({
        ...(except ? { _id: { $ne: except } } : {}),
        category: r.category,
        status: { $nin: ['REJECTED', 'ARCHIVED'] },
        startDate: { $lte: until },
        $and: [{ $or: same }, { $or: [{ facultyId: { $in: people } }, { 'participants.facultyId': { $in: people } }] }, { $or: [{ endDate: { $gte: r.startDate } }, { endDate: null, startDate: { $gte: new Date(+r.startDate - 86_400_000) } }] }],
      })
    )
      .select('title facultyName')
      .lean();
    if (hit) throw new AppError(`"${hit.title}" recorded by ${hit.facultyName} already covers this work for the same period. Shared work is one record with everyone listed on it.`, 409, 'DUPLICATE_CONTRIBUTION');
  }

  private problems(r: IInstitutionalContribution) {
    const c = def(r.category);
    const missing = c.fields.filter((f) => f.required && r.details?.[f.key] === undefined).map((f) => f.label.toLowerCase());
    if (c.unit && !r.unitId) missing.push(c.unit === 'LAB' ? 'the laboratory' : 'the centre');
    if (!r.documentIds.length) missing.push('supporting evidence (a file)');
    if (!r.description && !r.outcomes) missing.push('a description of the work or its outcome');
    if (missing.length) throw AppError.badRequest(`Add ${missing.join(', ')} before submitting.`);
  }

  async create(input: ContributionInput, user: Actor, req?: Request) {
    const doc = await this.build(input, user);
    await this.noDuplicate(doc as never);
    const rec = await InstitutionalContribution.create({ ...doc, status: 'DRAFT', history: [event(user, 'CREATED', undefined, 'DRAFT')] } as never);
    await this.audit('CONTRIBUTION_CREATED', rec as never, user, {}, req);
    return input.submit ? this.submit(String(rec._id), user, req) : this.get(String(rec._id), user);
  }

  async update(id: string, input: ContributionInput, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (String(rec.userId) !== user.id) throw AppError.forbidden('Only the person who recorded this contribution can change it.');
    if (!EDITABLE.includes(rec.status)) throw new AppError(rec.status === 'VERIFIED' ? 'A verified contribution is not edited directly. Reopen it with a reason; it then goes through approval again.' : 'Only drafts and returned records can be edited.', 409, 'NOT_EDITABLE');
    const before = rec.toObject();
    const doc = await this.build(input, user, before as IInstitutionalContribution);
    await this.noDuplicate(doc as never, rec._id);
    rec.set(doc);
    rec.markModified('details');
    rec.history.push(event(user, 'UPDATED', rec.status, rec.status) as never);
    await rec.save();
    await this.audit('CONTRIBUTION_UPDATED', rec, user, {}, req, before);
    return input.submit ? this.submit(id, user, req) : this.get(id, user);
  }

  async submit(id: string, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (String(rec.userId) !== user.id) throw AppError.forbidden('Only the person who recorded this contribution can submit it.');
    if (!EDITABLE.includes(rec.status)) throw AppError.conflict('This contribution has already been submitted.');
    this.problems(rec);
    await this.noDuplicate(rec, rec._id);
    const from = rec.status;
    rec.status = 'SUBMITTED';
    rec.step = 0;
    rec.approvals = [] as never;
    rec.reviewComment = undefined;
    rec.history.push(event(user, from === 'DRAFT' ? 'SUBMITTED' : 'RESUBMITTED', from, 'SUBMITTED') as never);
    await rec.save();
    await this.audit('CONTRIBUTION_SUBMITTED', rec, user, { from }, req);
    await this.tellStep(rec);
    return this.get(id, user);
  }

  private async tellStep(rec: IInstitutionalContribution) {
    const steps = (await servicePolicy()).contributionSteps;
    await notifyStep({
      step: steps[rec.step],
      departmentId: rec.departmentId,
      exclude: [String(rec.userId), ...rec.participants.map((p) => String(p.userId)), ...rec.approvals.map((a) => String(a.by))],
      title: 'Contribution to verify',
      message: `${rec.facultyName}: "${rec.title}" (${def(rec.category).label.toLowerCase()}). Step: ${steps[rec.step]?.label}.`,
      url: link('queue', String(rec._id)),
      type: 'CONTRIBUTION',
      id: String(rec._id),
    });
  }

  async decide(id: string, input: z.infer<typeof contributionDecision>, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (!CONTRIBUTION_PENDING.includes(rec.status)) throw AppError.conflict('Only submitted contributions can be decided.');
    if (this.involved(user, rec)) throw AppError.forbidden('You cannot decide on a contribution you are part of.');
    if (alreadyActed(user, rec.approvals)) throw AppError.forbidden('You have already approved this record at an earlier step; someone else takes the next one.');
    const steps = (await servicePolicy()).contributionSteps;
    if (!(await this.mayDecide(user, rec, steps))) throw AppError.forbidden(`This contribution is waiting for: ${steps[rec.step]?.label ?? 'another approver'}.`);
    const comment = input.comment?.trim() || undefined;
    if (input.action !== 'APPROVE' && (comment?.length ?? 0) < 5) throw AppError.badRequest('Give a reason of at least 5 characters.');
    const from = rec.status;
    if (input.action === 'APPROVE') {
      const last = rec.step + 1 >= steps.length;
      if (last) {
        if (rec.committeeId && !(await FacultyCommittee.exists(q({ _id: rec.committeeId, status: 'VERIFIED' })))) throw AppError.conflict('The linked committee record is not verified yet. Verify it first, so the two are counted once.');
        if (rec.unitId) {
          const u = await InstitutionalUnit.findById(rec.unitId).select('status').lean();
          if (!u || ['PROPOSED', 'REJECTED'].includes(u.status)) throw AppError.conflict('The linked centre has not been approved yet.');
        }
      }
      rec.approvals.push({ step: rec.step, label: steps[rec.step].label, by: new Types.ObjectId(user.id), byName: user.name ?? '', role: user.role, comment, at: new Date() } as never);
      rec.status = last ? 'VERIFIED' : 'APPROVED';
      if (last) rec.verifiedSnapshot = null;
      else rec.step += 1;
      rec.history.push(event(user, last ? 'VERIFIED' : 'STEP_APPROVED', from, rec.status, comment) as never);
    } else {
      rec.status = input.action === 'RETURN' ? 'RETURNED_FOR_CORRECTION' : 'REJECTED';
      rec.history.push(event(user, input.action === 'RETURN' ? 'RETURNED' : 'REJECTED', from, rec.status, comment) as never);
    }
    rec.reviewedBy = new Types.ObjectId(user.id);
    rec.reviewedAt = new Date();
    rec.reviewComment = comment;
    const won = await InstitutionalContribution.updateOne(q({ _id: rec._id, status: from, updatedAt: rec.updatedAt }), { $set: { updatedAt: new Date() } } as never);
    if (!won.modifiedCount) throw AppError.conflict('Someone else has just decided on this record. Open it again.');
    await rec.save();
    await this.audit('CONTRIBUTION_DECIDED', rec, user, { decision: input.action, from, comment }, req);
    if (rec.status === 'APPROVED') await this.tellStep(rec);
    else {
      const word = rec.status === 'VERIFIED' ? 'verified' : rec.status === 'REJECTED' ? 'rejected' : 'returned for correction';
      await notifyPeople([String(rec.userId), ...(rec.status === 'VERIFIED' ? rec.participants.map((p) => String(p.userId)) : [])], {
        title: `Contribution ${word}`,
        message: `"${rec.title}" was ${word} by ${user.name}.${comment ? ` ${comment}` : ''}`,
        url: link('mine', id),
        type: 'CONTRIBUTION',
        id,
        kind: (rec.status === 'VERIFIED' ? 'APPROVED' : rec.status) as never,
      });
    }
    return this.get(id, user);
  }

  /** Changing a verified contribution: the verified version is kept and the change is approved again */
  async reopen(id: string, reason: string, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (String(rec.userId) !== user.id) throw AppError.forbidden('Only the person who recorded this contribution can reopen it.');
    if (rec.status !== 'VERIFIED') throw AppError.conflict('Only a verified contribution is reopened.');
    const { history: _h, approvals, verifiedSnapshot: _v, ...snapshot } = rec.toObject() as IInstitutionalContribution;
    rec.verifiedSnapshot = { ...snapshot, approvals } as never;
    rec.markModified('verifiedSnapshot');
    rec.status = 'DRAFT';
    rec.version += 1;
    rec.step = 0;
    rec.approvals = [] as never;
    rec.history.push(event(user, 'REOPENED', 'VERIFIED', 'DRAFT', reason) as never);
    await rec.save();
    await this.audit('CONTRIBUTION_REOPENED', rec, user, { reason }, req, snapshot);
    return this.get(id, user);
  }

  async archive(id: string, reason: string, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    const leader = [ROLES.ADMIN, ROLES.PRINCIPAL].includes(user.role as never);
    if (String(rec.userId) !== user.id && !leader) throw AppError.forbidden('Only the owner, the Administrator or the Principal can archive a contribution.');
    if (CONTRIBUTION_PENDING.includes(rec.status)) throw AppError.conflict('This contribution is being reviewed. Wait for the decision first.');
    if (rec.status === 'ARCHIVED') throw AppError.conflict('This contribution is already archived.');
    const from = rec.status;
    rec.status = 'ARCHIVED';
    rec.history.push(event(user, 'ARCHIVED', from, 'ARCHIVED', reason) as never);
    await rec.save();
    await this.audit('CONTRIBUTION_ARCHIVED', rec, user, { from, reason }, req);
    return this.get(id, user);
  }

  async removeDraft(id: string, user: Actor, req?: Request) {
    const rec = await this.load(id, user);
    if (String(rec.userId) !== user.id || rec.status !== 'DRAFT' || rec.version > 1 || rec.history.some((h) => h.action === 'SUBMITTED')) throw AppError.conflict('Only a draft that was never submitted can be deleted. Archive it instead.');
    await InstitutionalContribution.deleteOne({ _id: rec._id });
    await this.audit('CONTRIBUTION_DRAFT_DELETED', rec, user, {}, req);
    return { deleted: true };
  }

  async get(id: string, user: Actor) {
    const r = (await this.load(id, user)).toObject() as IInstitutionalContribution;
    const steps = (await servicePolicy()).contributionSteps;
    const [documents, unit, committee, template, report, students] = await Promise.all([
      documentList(r.documentIds),
      r.unitId ? InstitutionalUnit.findById(r.unitId).select('kind name status').lean() : null,
      r.committeeId ? FacultyCommittee.findById(r.committeeId).select('title status').lean() : null,
      r.accreditationTemplateId ? AccreditationTemplate.findById(r.accreditationTemplateId).select('name framework').lean() : null,
      r.reportSnapshotId ? ReportSnapshot.findById(r.reportSnapshotId).select('title').lean() : null,
      r.studentIds.length ? Student.find({ _id: { $in: r.studentIds } }).select('name registerNumber').lean() : [],
    ]);
    const own = String(r.userId) === user.id;
    const leader = [ROLES.ADMIN, ROLES.PRINCIPAL].includes(user.role as never);
    return {
      ...r,
      categoryLabel: def(r.category).label,
      fields: def(r.category).fields,
      documents,
      unit,
      committee,
      template,
      report: report ? { _id: report._id, name: report.title } : null,
      students: students.map((s) => ({ _id: String(s._id), name: s.name, number: s.registerNumber })),
      steps: steps.map((s, i) => ({ ...s, done: r.approvals.find((a) => a.step === i) ?? null, current: CONTRIBUTION_PENDING.includes(r.status) && r.step === i })),
      canDecide: await this.mayDecide(user, r, steps),
      canEdit: own && EDITABLE.includes(r.status),
      canReopen: own && r.status === 'VERIFIED',
      canArchive: (own || leader) && !CONTRIBUTION_PENDING.includes(r.status) && r.status !== 'ARCHIVED',
      canDelete: own && r.status === 'DRAFT' && r.version === 1 && !r.history.some((h) => h.action === 'SUBMITTED'),
    };
  }

  /** Records a person may see, as Mongo conditions */
  async scope(user: Actor, o: { scope: 'mine' | 'team'; departmentId?: string; facultyId?: string }): Promise<Record<string, unknown>[]> {
    const me = new Types.ObjectId(user.id);
    const and: Record<string, unknown>[] = [];
    if (o.scope === 'mine') and.push({ $or: [{ userId: me }, { 'participants.userId': me, status: { $ne: 'DRAFT' } }] });
    else {
      and.push({ status: { $ne: 'DRAFT' } });
      if (user.role === ROLES.FACULTY) {
        const d = await delegationService.mine(user.id);
        const departments = d.delegations.filter((x) => (x.recordTypes as string[]).includes('CONTRIBUTION')).flatMap((x) => (x.departmentIds as unknown as Array<{ _id: Types.ObjectId }>).map((y) => y._id));
        and.push({ departmentId: { $in: departments } });
      } else if (user.role === ROLES.HOD) {
        if (!user.departmentId) throw AppError.forbidden('Your account is not linked to a department.');
        and.push({ departmentId: new Types.ObjectId(user.departmentId) });
      }
      if (o.departmentId) and.push({ departmentId: new Types.ObjectId(o.departmentId) });
    }
    if (o.facultyId) and.push({ $or: [{ facultyId: new Types.ObjectId(o.facultyId) }, { 'participants.facultyId': new Types.ObjectId(o.facultyId) }] });
    return and;
  }

  async list(user: Actor, p: z.infer<typeof contributionQuery>) {
    const and = await this.scope(user, p);
    if (p.category) and.push({ category: p.category });
    and.push({ status: p.status ?? { $ne: 'ARCHIVED' } });
    if (p.academicYear) and.push({ academicYear: p.academicYear });
    if (p.unitId) and.push({ unitId: new Types.ObjectId(p.unitId) });
    if (p.search) {
      const rx = new RegExp(p.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      and.push({ $or: [{ title: rx }, { facultyName: rx }, { 'participants.name': rx }, { unitName: rx }] });
    }
    const steps = (await servicePolicy()).contributionSteps;
    const permitted = user.role !== ROLES.FACULTY && (await rolePermissionService.can(user.role, 'VERIFY_CONTRIBUTIONS'));
    const sort = { [p.sort]: p.dir === 'asc' ? 1 : -1, _id: -1 } as never;
    const fields = 'category title role startDate endDate academicYear facultyId userId facultyName departmentId participants unitName status step approvals version updatedAt documentIds activitiesCount reviewComment';
    const row = async (r: IInstitutionalContribution) => ({
      ...r,
      categoryLabel: def(r.category).label,
      canDecide: await this.mayDecide(user, r, steps, permitted),
      waitingFor: CONTRIBUTION_PENDING.includes(r.status) ? steps[r.step]?.label : undefined,
      mine: String(r.userId) === user.id,
    });
    if (p.waiting === 'me') {
      const rows = (await InstitutionalContribution.find(q({ $and: [...and, { status: { $in: CONTRIBUTION_PENDING } }] })).select(fields).sort(sort).limit(1000).lean()) as IInstitutionalContribution[];
      const open = (await Promise.all(rows.map(row))).filter((r) => r.canDecide);
      return { items: open.slice((p.page - 1) * p.limit, p.page * p.limit), total: open.length, page: p.page, pages: Math.max(1, Math.ceil(open.length / p.limit)) };
    }
    const [rows, total] = await Promise.all([InstitutionalContribution.find(q({ $and: and })).select(fields).sort(sort).skip((p.page - 1) * p.limit).limit(p.limit).lean(), InstitutionalContribution.countDocuments(q({ $and: and }))]);
    return { items: await Promise.all((rows as IInstitutionalContribution[]).map(row)), total, page: p.page, pages: Math.max(1, Math.ceil(total / p.limit)) };
  }

  private audit(action: string, rec: Pick<IInstitutionalContribution, '_id' | 'title' | 'category' | 'status' | 'facultyName' | 'version'>, user: Actor, details: Record<string, unknown>, req?: Request, previousState?: unknown) {
    return recordAudit({ userId: user.id, action, module: 'CONTRIBUTIONS', resource: 'InstitutionalContribution', resourceId: String(rec._id), details: { title: rec.title, category: rec.category, status: rec.status, owner: rec.facultyName, version: rec.version, ...details }, previousState, req } as never);
  }
}

export const contributionService = new ContributionService();
