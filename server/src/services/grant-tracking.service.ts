import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { Project, FUNDING_TYPES, EXPENDITURE_HEADS, GRANT_CATEGORIES, MILESTONE_KINDS, type IProjectDoc } from '../models/Project.js';
import { Consultancy, CONSULTANCY_CLIENT_TYPES } from '../models/Consultancy.js';
import { Faculty } from '../models/Faculty.js';
import { Student } from '../models/Student.js';
import { PartnerInstitution } from '../models/PartnerInstitution.js';
import { ResearchLink } from '../models/ResearchLink.js';
import { FUNDED_STATUSES, AWAITING_DECISION } from './funding-lifecycle.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import type { AuthenticatedUser } from '../types/index.js';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const url = z.string().trim().max(500).optional().or(z.literal('').transform(() => undefined));
const day = z.coerce.date();
const money = z.coerce.number().min(0, 'Amounts cannot be negative').max(1e11);

export const projectTrackingInput = z.object({
  grantCategory: z.enum(GRANT_CATEGORIES).optional(),
  studentTeam: z.array(z.object({ studentId: objectId, role: z.string().trim().max(100).optional() })).max(50).optional(),
  instalments: z
    .array(
      z.object({
        label: z.string().trim().min(1, 'Name each instalment (e.g. "1st instalment")').max(100),
        dueDate: day.optional(),
        amount: money,
        releasedOn: day.optional(),
        releasedAmount: money.optional(),
        reference: z.string().trim().max(100).optional(),
        evidenceUrl: url,
      })
    )
    .max(24)
    .optional(),
  milestones: z
    .array(
      z.object({
        kind: z.enum(MILESTONE_KINDS).default('MILESTONE'),
        title: z.string().trim().min(2).max(200),
        dueDate: day,
        completedOn: day.optional(),
        evidenceUrl: url,
        note: z.string().trim().max(500).optional(),
      })
    )
    .max(60)
    .optional(),
  expenditure: z
    .array(
      z.object({
        head: z.enum(EXPENDITURE_HEADS),
        amount: money,
        asOf: day,
        note: z.string().trim().max(300).optional(),
        evidenceUrl: url,
      })
    )
    .max(200)
    .optional(),
});

export const consultancyTrackingInput = z.object({
  scope: z.string().trim().max(2000).optional(),
  clientType: z.enum(CONSULTANCY_CLIENT_TYPES).optional(),
  partnerInstitutionId: objectId.nullable().optional(),
  completionReportUrl: url,
  receipts: z
    .array(z.object({ date: day, amount: money, reference: z.string().trim().max(100).optional(), evidenceUrl: url }))
    .max(100)
    .optional(),
});

const sum = (xs: number[]) => Math.round(xs.reduce((t, x) => t + x, 0) * 100) / 100;
const endOfToday = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
};
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

async function facultyOf(user: AuthenticatedUser) {
  return Faculty.findOne({ userId: user.id }).select('_id').lean();
}

/** PI, co-investigator (by faculty profile), HOD of the department, or leadership */
async function projectAccess(p: Pick<IProjectDoc, 'userId' | 'coInvestigators' | 'departmentId'>, user: AuthenticatedUser) {
  const me = await facultyOf(user);
  const team = String(p.userId) === user.id || (!!me && (p.coInvestigators ?? []).some((c) => c.facultyId && String(c.facultyId) === String(me._id)));
  const reviewer = LEADERS.includes(user.role) || (user.role === ROLES.HOD && !!user.departmentId && String(p.departmentId) === user.departmentId);
  return { team, reviewer, canEdit: team || reviewer };
}

class GrantTrackingService {
  projectAccess = projectAccess;

  /**
   * Seed or sponsored, the student team, instalments released, milestones and report deadlines,
   * and grant-specific expenditure. Money can be released and spent only on an awarded grant.
   */
  async updateProject(id: string, input: z.infer<typeof projectTrackingInput>, user: AuthenticatedUser, req?: Request) {
    const p = await Project.findById(id);
    if (!p) throw AppError.notFound('Research project not found.');
    const acc = await projectAccess(p, user);
    if (!acc.canEdit) throw AppError.forbidden('Only the investigators, the HOD or leadership can update this grant.');
    const awarded = (FUNDED_STATUSES as string[]).includes(p.status);
    const today = endOfToday();
    const before = { grantCategory: p.grantCategory, receivedAmount: p.receivedAmount, utilisedAmount: p.utilisedAmount, instalments: p.instalments.length, milestones: p.milestones.length, expenditure: p.expenditure.length };

    if (input.grantCategory && input.grantCategory !== p.grantCategory) {
      if (!acc.reviewer && !['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(p.verificationStatus))
        throw AppError.badRequest('This grant is already submitted or verified. Ask a reviewer to change it between seed and sponsored.');
      p.grantCategory = input.grantCategory;
    }
    if (p.grantCategory === 'SEED') p.fundingType = FUNDING_TYPES.INSTITUTIONAL;

    if (input.studentTeam) {
      const ids = input.studentTeam.map((t) => t.studentId);
      if (new Set(ids).size !== ids.length) throw AppError.badRequest('The same student is listed twice.');
      const students = await Student.find({ _id: { $in: ids } }).select('name registerNumber programCode').lean();
      const by = new Map(students.map((s) => [String(s._id), s]));
      p.studentTeam = input.studentTeam.map((t) => {
        const s = by.get(t.studentId);
        if (!s) throw AppError.badRequest('One of the students was not found in the student list.');
        return { studentId: s._id, name: s.name, registerNumber: s.registerNumber, programCode: s.programCode, role: t.role };
      }) as IProjectDoc['studentTeam'];
    }

    if (input.instalments) {
      const anyReleased = input.instalments.some((i) => i.releasedAmount != null || i.releasedOn);
      if (anyReleased && !awarded) throw AppError.badRequest('Money can be recorded as released only once the grant is sanctioned. Until then this is a proposal.');
      for (const [n, i] of input.instalments.entries()) {
        if ((i.releasedAmount != null) !== Boolean(i.releasedOn)) throw AppError.badRequest(`Instalment ${n + 1}: give both the amount released and the date it was released.`);
        if (i.releasedOn && i.releasedOn > today) throw AppError.badRequest(`Instalment ${n + 1}: the release date cannot be in the future.`);
        if (i.releasedAmount != null && i.releasedAmount > i.amount) throw AppError.badRequest(`Instalment ${n + 1}: more was released (${inr(i.releasedAmount)}) than the instalment (${inr(i.amount)}).`);
      }
      const planned = sum(input.instalments.map((i) => i.amount));
      if (p.sanctionedAmount > 0 && planned > p.sanctionedAmount) throw AppError.badRequest(`The instalments add up to ${inr(planned)}, more than the sanctioned ${inr(p.sanctionedAmount)}.`);
      p.instalments = input.instalments as unknown as IProjectDoc['instalments'];
      p.receivedAmount = sum(input.instalments.map((i) => i.releasedAmount ?? 0));
    }

    if (input.milestones) {
      for (const [n, m] of input.milestones.entries()) if (m.completedOn && m.completedOn > today) throw AppError.badRequest(`Milestone ${n + 1}: the completion date cannot be in the future.`);
      p.milestones = input.milestones as unknown as IProjectDoc['milestones'];
    }

    if (input.expenditure) {
      if (input.expenditure.length > 0 && !awarded) throw AppError.badRequest('Expenditure can be recorded only on a sanctioned grant.');
      for (const [n, e] of input.expenditure.entries()) if (e.asOf > today) throw AppError.badRequest(`Expenditure ${n + 1}: the date cannot be in the future.`);
      const utilised = sum(input.expenditure.map((e) => e.amount));
      if (utilised > p.receivedAmount) throw AppError.badRequest(`Recorded expenditure (${inr(utilised)}) is more than the money released so far (${inr(p.receivedAmount)}).`);
      p.expenditure = input.expenditure as unknown as IProjectDoc['expenditure'];
      p.utilisedAmount = utilised;
    }

    await p.save();
    await recordAudit({
      userId: user.id,
      action: 'GRANT_TRACKING_UPDATED',
      module: 'PROJECTS',
      resource: 'Project',
      resourceId: id,
      previousState: before,
      newState: { grantCategory: p.grantCategory, receivedAmount: p.receivedAmount, utilisedAmount: p.utilisedAmount, instalments: p.instalments.length, milestones: p.milestones.length, expenditure: p.expenditure.length },
      req,
    });
    return this.present(p.toObject() as unknown as IProjectDoc);
  }

  /** Amounts, progress and deadline flags worked out for display */
  present(p: IProjectDoc) {
    const now = Date.now();
    const milestones = (p.milestones ?? []).map((m) => ({
      ...m,
      state: m.completedOn ? 'DONE' : new Date(m.dueDate).getTime() < now ? 'OVERDUE' : 'UPCOMING',
    }));
    const instalments = (p.instalments ?? []).map((i) => ({
      ...i,
      state: i.releasedOn ? 'RELEASED' : i.dueDate && new Date(i.dueDate).getTime() < now ? 'OVERDUE' : 'EXPECTED',
    }));
    const byHead: Record<string, number> = {};
    for (const e of p.expenditure ?? []) byHead[e.head] = sum([byHead[e.head] ?? 0, e.amount]);
    return {
      _id: p._id,
      title: p.title,
      grantCategory: p.grantCategory ?? 'SPONSORED',
      status: p.status,
      verificationStatus: p.verificationStatus,
      awarded: (FUNDED_STATUSES as string[]).includes(p.status),
      fundingAgency: p.fundingAgency,
      scheme: p.scheme,
      requestedAmount: p.requestedAmount,
      sanctionedAmount: p.sanctionedAmount,
      releasedAmount: p.receivedAmount,
      utilisedAmount: p.utilisedAmount ?? 0,
      balance: sum([p.receivedAmount, -(p.utilisedAmount ?? 0)]),
      startDate: p.startDate,
      endDate: p.endDate,
      studentTeam: p.studentTeam ?? [],
      instalments,
      milestones,
      expenditure: p.expenditure ?? [],
      expenditureByHead: byHead,
      overdue: milestones.filter((m) => m.state === 'OVERDUE').length + instalments.filter((i) => i.state === 'OVERDUE').length,
    };
  }

  async getProject(id: string, user: AuthenticatedUser) {
    const p = await Project.findById(id).lean();
    if (!p) throw AppError.notFound('Research project not found.');
    const acc = await projectAccess(p as unknown as IProjectDoc, user);
    const publicView = p.verificationStatus === 'VERIFIED' && (FUNDED_STATUSES as string[]).includes(p.status);
    if (!acc.canEdit && !publicView) throw AppError.forbidden('You cannot view this grant.');
    return { ...this.present(p as unknown as IProjectDoc), canEdit: acc.canEdit, reviewer: acc.reviewer };
  }

  /** Milestones, reports and instalments due soon or overdue, within the user's scope */
  async deadlines(user: AuthenticatedUser, withinDays = 30) {
    const me = await facultyOf(user);
    const scope: Record<string, unknown> = LEADERS.includes(user.role)
      ? {}
      : user.role === ROLES.HOD && user.departmentId
        ? { departmentId: new Types.ObjectId(user.departmentId) }
        : { $or: [{ userId: new Types.ObjectId(user.id) }, ...(me ? [{ 'coInvestigators.facultyId': me._id }] : [])] };
    const horizon = Date.now() + withinDays * 86_400_000;
    const projects = await Project.find({ ...scope, status: { $in: FUNDED_STATUSES } })
      .select('title piName grantCategory milestones instalments departmentId')
      .populate('departmentId', 'code')
      .lean();
    const items: Array<Record<string, unknown>> = [];
    for (const p of projects) {
      for (const m of p.milestones ?? [])
        if (!m.completedOn && new Date(m.dueDate).getTime() <= horizon)
          items.push({ projectId: p._id, project: p.title, pi: p.piName, department: (p.departmentId as unknown as { code?: string })?.code, grantCategory: p.grantCategory, type: m.kind, title: m.title, dueDate: m.dueDate, overdue: new Date(m.dueDate).getTime() < Date.now() });
      for (const i of p.instalments ?? [])
        if (!i.releasedOn && i.dueDate && new Date(i.dueDate).getTime() <= horizon)
          items.push({ projectId: p._id, project: p.title, pi: p.piName, department: (p.departmentId as unknown as { code?: string })?.code, grantCategory: p.grantCategory, type: 'INSTALMENT', title: `${i.label} (${inr(i.amount)})`, dueDate: i.dueDate, overdue: new Date(i.dueDate).getTime() < Date.now() });
    }
    return items.sort((a, b) => new Date(a.dueDate as Date).getTime() - new Date(b.dueDate as Date).getTime());
  }

  /** Scope, client, payments actually received and the completion report of a consultancy */
  async updateConsultancy(id: string, input: z.infer<typeof consultancyTrackingInput>, user: AuthenticatedUser, req?: Request) {
    const c = await Consultancy.findById(id);
    if (!c) throw AppError.notFound('Consultancy record not found.');
    const owner = String(c.userId) === user.id;
    const reviewer = LEADERS.includes(user.role) || (user.role === ROLES.HOD && !!user.departmentId && String(c.departmentId) === user.departmentId);
    if (!owner && !reviewer) throw AppError.forbidden('Only the consultant, the HOD or leadership can update this consultancy.');
    const before = { receivedAmount: c.receivedAmount, receipts: c.receipts.length };
    if (input.scope !== undefined) c.scope = input.scope;
    if (input.clientType) c.clientType = input.clientType;
    if (input.partnerInstitutionId !== undefined) {
      if (input.partnerInstitutionId && !(await PartnerInstitution.exists({ _id: input.partnerInstitutionId }))) throw AppError.badRequest('That partner institution was not found.');
      c.partnerInstitutionId = input.partnerInstitutionId ? new Types.ObjectId(input.partnerInstitutionId) : undefined;
    }
    if (input.completionReportUrl !== undefined) {
      if (input.completionReportUrl && c.status !== 'COMPLETED') throw AppError.badRequest('Attach the completion report once the consultancy is marked completed.');
      c.completionReportUrl = input.completionReportUrl;
    }
    if (input.receipts) {
      if (input.receipts.length > 0 && c.status === 'PROPOSED') throw AppError.badRequest('This consultancy is still a proposal. Record payments once it is awarded.');
      const today = endOfToday();
      for (const [n, r] of input.receipts.entries()) if (r.date > today) throw AppError.badRequest(`Payment ${n + 1}: the date cannot be in the future.`);
      c.receipts = input.receipts as unknown as typeof c.receipts;
      c.receivedAmount = sum(input.receipts.map((r) => r.amount));
    }
    await c.save();
    await recordAudit({ userId: user.id, action: 'CONSULTANCY_RECEIPTS_UPDATED', module: 'IPR_CONSULTANCY', resource: 'Consultancy', resourceId: id, previousState: before, newState: { receivedAmount: c.receivedAmount, receipts: c.receipts.length }, req });
    return { ...c.toObject(), sanctionedAmount: c.value, outstanding: sum([c.value, -c.receivedAmount]) };
  }

  /**
   * Seed grants and sponsored projects kept apart: proposals vs awarded, sanctioned vs released vs
   * utilised, and how many outcomes each has produced. Consultancy: proposals vs awarded,
   * sanctioned vs received. Only verified awarded records count as awarded.
   */
  async summary(f: { academicYear?: string; departmentId?: string }, user: AuthenticatedUser) {
    let departmentId = f.departmentId;
    if (user.role === ROLES.HOD) departmentId = user.departmentId;
    else if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only reviewers can see the funding summary.');
    const base: Record<string, unknown> = {};
    if (f.academicYear) base.academicYear = f.academicYear;
    if (departmentId) base.departmentId = new Types.ObjectId(departmentId);

    const projects = await Project.find(base).select('grantCategory status verificationStatus requestedAmount sanctionedAmount receivedAmount utilisedAmount').lean();
    const awardedIds = projects.filter((p) => p.verificationStatus === 'VERIFIED' && (FUNDED_STATUSES as string[]).includes(p.status)).map((p) => p._id);
    const linkRows = await ResearchLink.aggregate<{ _id: { s: Types.ObjectId; k: string }; n: number }>([
      { $match: { sourceKind: 'PROJECT', sourceId: { $in: awardedIds } } },
      { $group: { _id: { s: '$sourceId', k: '$outcomeKind' }, n: { $sum: 1 } } },
    ]);
    const cat = (c: 'SEED' | 'SPONSORED') => {
      const rows = projects.filter((p) => (p.grantCategory ?? 'SPONSORED') === c);
      const proposals = rows.filter((p) => (AWAITING_DECISION as string[]).includes(p.status));
      const awarded = rows.filter((p) => awardedIds.some((id) => String(id) === String(p._id)));
      const ids = new Set(awarded.map((p) => String(p._id)));
      const outcomes: Record<string, number> = {};
      let withOutcomes = new Set<string>();
      for (const r of linkRows)
        if (ids.has(String(r._id.s))) {
          outcomes[r._id.k] = (outcomes[r._id.k] ?? 0) + r.n;
          withOutcomes.add(String(r._id.s));
        }
      return {
        proposals: { count: proposals.length, requested: sum(proposals.map((p) => p.requestedAmount ?? 0)) },
        awarded: {
          count: awarded.length,
          sanctioned: sum(awarded.map((p) => p.sanctionedAmount ?? 0)),
          released: sum(awarded.map((p) => p.receivedAmount ?? 0)),
          utilised: sum(awarded.map((p) => p.utilisedAmount ?? 0)),
        },
        rejected: rows.filter((p) => p.status === 'REJECTED').length,
        awardedPendingVerification: rows.filter((p) => (FUNDED_STATUSES as string[]).includes(p.status) && p.verificationStatus !== 'VERIFIED').length,
        outcomes,
        grantsWithOutcomes: withOutcomes.size,
      };
    };

    const cons = await Consultancy.find(base).select('status verificationStatus value receivedAmount').lean();
    const awardedCons = cons.filter((c) => c.status !== 'PROPOSED' && c.verificationStatus === 'VERIFIED');
    return {
      scope: { academicYear: f.academicYear ?? null, departmentId: departmentId ?? null },
      seed: cat('SEED'),
      sponsored: cat('SPONSORED'),
      consultancy: {
        proposals: cons.filter((c) => c.status === 'PROPOSED').length,
        awarded: awardedCons.length,
        sanctioned: sum(awardedCons.map((c) => c.value ?? 0)),
        received: sum(awardedCons.map((c) => c.receivedAmount ?? 0)),
      },
      notes: [
        'Proposals are applications still waiting for a decision; awarded means sanctioned, ongoing or completed and verified by the institution.',
        'Released is the total of released instalments (or, on grants without instalments, the amount received entered on the project). Utilised is the grant expenditure recorded. Neither is the institutional budget.',
      ],
    };
  }
}

export const grantTrackingService = new GrantTrackingService();
