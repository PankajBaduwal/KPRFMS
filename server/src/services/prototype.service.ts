import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { Prototype, PROTOTYPE_DOC_TYPES, PROTOTYPE_STAGES, type IPrototype } from '../models/Prototype.js';
import { Faculty } from '../models/Faculty.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { linkedPersonInput } from '../validators/research-record.validator.js';
import { resolvePeople } from './ipr-people.service.js';
import { researchLinkService } from './research-link.service.js';
import { notifySubmitted } from './workflow-notify.js';
import type { AuthenticatedUser } from '../types/index.js';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const url = z.string().trim().max(500);
const optUrl = url.optional().or(z.literal('').transform(() => undefined));
const day = z.coerce.date();

export const prototypeInput = z.object({
  title: z.string().trim().min(3).max(300),
  projectCode: z.string().trim().max(60).optional(),
  purpose: z.string().trim().min(10, 'Say what the prototype is for (at least 10 characters).').max(1000),
  description: z.string().trim().max(4000).optional(),
  team: z.array(linkedPersonInput).min(1, 'List the development team.').max(40),
  fundingNote: z.string().trim().max(300).optional(),
  stage: z.enum(PROTOTYPE_STAGES).default('CONCEPT'),
  trl: z.coerce.number().int().min(1).max(9).nullable().optional(),
  trlEvidenceUrl: optUrl,
  startDate: day.optional(),
  completionDate: day.optional(),
  academicYear: z.string().trim().regex(/^\d{4}-\d{4}$/, 'Academic year must look like 2026-2027'),
  documents: z.array(z.object({ type: z.enum(PROTOTYPE_DOC_TYPES), title: z.string().trim().min(1).max(200), url })).max(50).default([]),
  demonstrations: z.array(z.object({ date: day, event: z.string().trim().min(2).max(200), audience: z.string().trim().max(200).optional(), outcome: z.string().trim().max(500).optional() })).max(50).default([]),
  awards: z.array(z.object({ title: z.string().trim().min(2).max(200), awardedBy: z.string().trim().min(2).max(200), date: day, evidenceUrl: optUrl })).max(30).default([]),
});
export const prototypeUpdate = prototypeInput.partial();
export const prototypeReview = z.object({
  decision: z.enum(['VERIFIED', 'RETURNED_FOR_CORRECTION', 'REJECTED']),
  remarks: z.string().trim().max(1000).optional(),
});

const EDITABLE = ['DRAFT', 'RETURNED_FOR_CORRECTION'];

function checkDates(p: { startDate?: Date; completionDate?: Date; demonstrations?: Array<{ date: Date }>; awards?: Array<{ date: Date }>; trl?: number | null; trlEvidenceUrl?: string }) {
  const now = Date.now();
  if (p.startDate && p.completionDate && p.completionDate < p.startDate) throw AppError.badRequest('The completion date is before the start date.');
  if (p.completionDate && p.completionDate.getTime() > now) throw AppError.badRequest('The completion date cannot be in the future.');
  for (const d of p.demonstrations ?? []) if (d.date.getTime() > now) throw AppError.badRequest('Demonstrations are recorded after they happen (a date is in the future).');
  for (const a of p.awards ?? []) if (a.date.getTime() > now) throw AppError.badRequest('An award date is in the future.');
  // A readiness level is a claim; it needs evidence
  if (p.trl && !p.trlEvidenceUrl) throw AppError.badRequest('Attach the evidence for the technology readiness level (TRL), or leave the TRL empty.');
}

class PrototypeService {
  private async me(user: AuthenticatedUser) {
    const f = await Faculty.findOne({ userId: user.id }).select('_id name departmentId').lean();
    if (!f) throw AppError.badRequest('Prototypes are recorded by faculty members.');
    return f as { _id: Types.ObjectId; name: string; departmentId: Types.ObjectId };
  }

  private async access(p: IPrototype, user: AuthenticatedUser) {
    const f = await Faculty.findOne({ userId: user.id }).select('_id').lean();
    const owner = String(p.userId) === user.id;
    const onTeam = !!f && (p.team ?? []).some((m) => m.facultyId && String(m.facultyId) === String(f._id));
    const reviewer = LEADERS.includes(user.role) || (user.role === ROLES.HOD && !!user.departmentId && String(p.departmentId) === user.departmentId);
    return { owner, onTeam, reviewer, canView: owner || onTeam || reviewer || p.verificationStatus === 'VERIFIED' };
  }

  async create(input: z.infer<typeof prototypeInput>, user: AuthenticatedUser, req?: Request) {
    const me = await this.me(user);
    checkDates(input);
    const team = await resolvePeople(input.team, me, 'AUTHOR', 'team member');
    const p = await Prototype.create({
      ...input,
      trl: input.trl ?? undefined,
      team: team.people,
      teamMix: team.mix,
      facultyId: me._id,
      userId: new Types.ObjectId(user.id),
      departmentId: me.departmentId,
      stageHistory: [{ stage: input.stage, at: new Date(), byName: user.name }],
      verificationStatus: 'DRAFT',
    });
    await recordAudit({ userId: user.id, action: 'PROTOTYPE_CREATED', module: 'RESEARCH', resource: 'Prototype', resourceId: String(p._id), details: { title: p.title, stage: p.stage }, req });
    return p.toObject();
  }

  async update(id: string, input: z.infer<typeof prototypeUpdate>, user: AuthenticatedUser, req?: Request) {
    const p = await Prototype.findById(id);
    if (!p) throw AppError.notFound('Prototype not found.');
    const acc = await this.access(p, user);
    if (!acc.owner && !acc.reviewer) throw AppError.forbidden('Only the person who recorded this prototype, or a reviewer, can edit it.');
    if (!acc.reviewer && !EDITABLE.includes(p.verificationStatus)) throw AppError.badRequest('This prototype is submitted or verified. It can be edited when returned for correction.');
    const merged = { startDate: input.startDate ?? p.startDate, completionDate: input.completionDate ?? p.completionDate, demonstrations: input.demonstrations ?? p.demonstrations, awards: input.awards ?? p.awards, trl: input.trl === undefined ? p.trl : input.trl, trlEvidenceUrl: input.trlEvidenceUrl ?? p.trlEvidenceUrl };
    checkDates(merged);
    if (input.team) {
      const owner = await Faculty.findById(p.facultyId).select('_id name departmentId').lean();
      const team = await resolvePeople(input.team, owner as never, 'AUTHOR', 'team member', p.team);
      p.team = team.people;
      p.teamMix = team.mix;
    }
    if (input.stage && input.stage !== p.stage) p.stageHistory.push({ stage: input.stage, at: new Date(), byName: user.name });
    const { team: _t, trl, ...rest } = input;
    Object.assign(p, rest);
    if (trl !== undefined) p.trl = trl ?? undefined;
    await p.save();
    await recordAudit({ userId: user.id, action: 'PROTOTYPE_UPDATED', module: 'RESEARCH', resource: 'Prototype', resourceId: id, details: { fields: Object.keys(input) }, req });
    return p.toObject();
  }

  async submit(id: string, user: AuthenticatedUser, req?: Request) {
    const p = await Prototype.findById(id);
    if (!p) throw AppError.notFound('Prototype not found.');
    if (String(p.userId) !== user.id) throw AppError.forbidden('Only the person who recorded this prototype can submit it.');
    if (!EDITABLE.includes(p.verificationStatus)) throw AppError.badRequest('This prototype has already been submitted.');
    const resubmitted = p.verificationStatus === 'RETURNED_FOR_CORRECTION';
    if (p.documents.length === 0) throw AppError.badRequest('Attach at least one document (a technical report, design, photo or test report) before submitting.');
    p.verificationStatus = 'SUBMITTED';
    p.submittedAt = new Date();
    await p.save();
    await recordAudit({ userId: user.id, action: 'PROTOTYPE_SUBMITTED', module: 'RESEARCH', resource: 'Prototype', resourceId: id, req });
    await notifySubmitted({ recordType: 'PROTOTYPE', recordId: id, title: p.title, ownerUserId: user.id, ownerName: user.name, departmentId: p.departmentId, resubmitted });
    return p.toObject();
  }

  /** Used by the approval queue (which checks the reviewer's scope and blocks self-approval) */
  applyDecision(p: InstanceType<typeof Prototype>, decision: 'VERIFIED' | 'RETURNED_FOR_CORRECTION' | 'REJECTED', remarks: string | undefined, actorId: Types.ObjectId) {
    p.verificationStatus = decision;
    p.reviewRemarks = remarks;
    p.verifiedBy = actorId;
    p.verifiedAt = new Date();
  }

  async remove(id: string, user: AuthenticatedUser, req?: Request) {
    const p = await Prototype.findById(id);
    if (!p) throw AppError.notFound('Prototype not found.');
    const acc = await this.access(p, user);
    if (!(acc.owner && EDITABLE.includes(p.verificationStatus)) && user.role !== ROLES.ADMIN) throw AppError.forbidden('Only a draft can be deleted by its owner; verified prototypes only by the Administrator.');
    await p.deleteOne();
    await researchLinkService.removeFor('PROTOTYPE', id);
    await recordAudit({ userId: user.id, action: 'PROTOTYPE_DELETED', module: 'RESEARCH', resource: 'Prototype', resourceId: id, details: { title: p.title }, req });
  }

  async get(id: string, user: AuthenticatedUser) {
    const p = await Prototype.findById(id).populate('departmentId', 'name code').populate('facultyId', 'name employeeId').lean();
    if (!p) throw AppError.notFound('Prototype not found.');
    const acc = await this.access(p as unknown as IPrototype, user);
    if (!acc.canView) throw AppError.forbidden('You cannot view this prototype.');
    return { ...p, access: { canEdit: (acc.owner && EDITABLE.includes(p.verificationStatus)) || acc.reviewer, canSubmit: acc.owner && EDITABLE.includes(p.verificationStatus), reviewer: acc.reviewer } };
  }

  async list(f: { scope?: 'mine' | 'department' | 'all'; stage?: string; status?: string; academicYear?: string; search?: string }, user: AuthenticatedUser) {
    const me = await Faculty.findOne({ userId: user.id }).select('_id').lean();
    const filter: Record<string, unknown> = {};
    // Faculty: their own and the ones they are on the team of. HOD: their department. Leadership: all.
    const mineOnly = f.scope === 'mine' || (!LEADERS.includes(user.role) && user.role !== ROLES.HOD);
    if (mineOnly) filter.$or = [{ userId: new Types.ObjectId(user.id) }, ...(me ? [{ 'team.facultyId': me._id }] : [])];
    else if (user.role === ROLES.HOD && user.departmentId) filter.departmentId = new Types.ObjectId(user.departmentId);
    if (f.stage) filter.stage = f.stage;
    if (f.status) filter.verificationStatus = f.status;
    if (f.academicYear) filter.academicYear = f.academicYear;
    if (f.search) filter.title = new RegExp(f.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const rows = await Prototype.find(filter).populate('departmentId', 'code').populate('facultyId', 'name').sort({ updatedAt: -1 }).limit(300).lean();
    const counts = await researchLinkService.outcomeCounts('PROTOTYPE', rows.map((r) => r._id));
    return rows.map((r) => ({ ...r, outcomes: counts.get(String(r._id)) ?? 0 }));
  }
}

export const prototypeService = new PrototypeService();
