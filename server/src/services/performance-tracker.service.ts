/**
 * Live performance tracking for a department or the institution (addendum 5.1, A10): targets with
 * verified and pending progress, headline research figures, each faculty member's position
 * (including appraisal marks, for those allowed to see them) and overdue actions. Every figure
 * carries the records behind it, so each number drills down to its source evidence.
 */
import { rolePermissionService } from './role-permission.service.js';
import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { DepartmentTarget } from '../models/DepartmentTarget.js';
import { Faculty } from '../models/Faculty.js';
import { ReportingPeriod } from '../models/ReportingPeriod.js';
import { ReportSnapshot } from '../models/ReportSnapshot.js';
import { AppraisalScorecard } from '../models/AppraisalScorecard.js';
import { Publication } from '../models/Publication.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { Project } from '../models/Project.js';
import { Consultancy } from '../models/Consultancy.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { FacultyCommittee } from '../models/FacultyCommittee.js';
import { FacultyCourse } from '../models/FacultyCourse.js';
import { FacultyAchievement } from '../models/FacultyAchievement.js';
import { Prototype } from '../models/Prototype.js';
import { ActivityEntry } from '../models/ActivityForm.js';
import { InstitutionalContribution } from '../models/InstitutionalContribution.js';
import type { IRule } from '../models/AppraisalPolicy.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { isValidAcademicYear, academicYearRange } from '../utils/academicYear.js';
import { itemSpecInput, specProblems, loadFor, AGGREGATE_LABELS, type ItemSpec, type Figure } from './report-items.js';
import { loadMetrics, type MetricSpec } from './appraisal-metrics.js';
import { evaluate } from './appraisal-engine.js';
import { appraisalPolicyService } from './appraisal-policy.service.js';
import { experienceYears } from './scorecard.service.js';
import { resolveScope, facultyIn, reportableDepartments } from './report-scope.js';
import type { AuthenticatedUser } from '../types/index.js';

type Actor = AuthenticatedUser;
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
/** Records waiting longer than this for verification are overdue */
export const VERIFY_WITHIN_DAYS = 14;
const DAY = 86400000;

export const trackerQuery = z.object({
  academicYear: z.string().refine(isValidAcademicYear, 'Choose an academic year such as 2025-2026'),
  departmentId: objectId.optional(),
});

export const targetInput = z.object({
  academicYear: z.string().refine(isValidAcademicYear, 'Choose an academic year such as 2025-2026'),
  departmentId: objectId.optional().nullable(),
  label: z.string().trim().min(2).max(200),
  ...itemSpecInput,
  target: z.number().finite().min(0).max(1e12),
  note: z.string().trim().max(500).optional(),
});
export type TargetInput = z.infer<typeof targetInput>;

/** Headline figures every tracker shows */
const HEADLINES: Array<ItemSpec & { key: string; label: string; note?: string }> = [
  { key: 'PUBLICATIONS', label: 'Publications', metric: 'PUBLICATIONS', filter: {}, aggregate: 'COUNT_UNIQUE' },
  { key: 'INDEXED', label: 'Scopus / Web of Science papers', metric: 'PUBLICATIONS', filter: { indexing: ['SCOPUS', 'WEB_OF_SCIENCE', 'SCI', 'SCIE'] }, aggregate: 'COUNT_UNIQUE' },
  { key: 'COLLABORATIVE', label: 'Papers with national, international or industry partners', metric: 'PUBLICATIONS', filter: { collaborationTags: ['NATIONAL', 'INTERNATIONAL', 'INDUSTRY'] }, aggregate: 'COUNT_UNIQUE' },
  { key: 'FUNDING', label: 'Research funding sanctioned (₹)', metric: 'PROJECTS', filter: {}, aggregate: 'SUM_AMOUNT' },
  { key: 'CONSULTANCY', label: 'Consultancy received (₹)', metric: 'CONSULTANCY', filter: {}, aggregate: 'SUM_AMOUNT' },
  { key: 'PATENTS', label: 'Patents', metric: 'PATENTS', filter: {}, aggregate: 'COUNT_UNIQUE' },
  { key: 'CITATIONS', label: 'Average Scopus citations per faculty member', metric: 'CITATIONS', filter: { citationSource: 'SCOPUS' }, aggregate: 'AVERAGE_VALUE', note: 'An average of faculty profiles; faculty citation counts are never added into an institutional total.' },
  { key: 'ACTIVITIES', label: 'Conferences, FDPs and talks (entries)', metric: 'ACTIVITIES', filter: {}, aggregate: 'COUNT_CLAIMS' },
];

export const PENDING_SOURCES: Array<{ type: string; model: any; status: string; faculty: string }> = [
  { type: 'Publications', model: Publication, status: 'verificationStatus', faculty: 'facultyId' },
  { type: 'Patents', model: Patent, status: 'verificationStatus', faculty: 'facultyId' },
  { type: 'Copyrights', model: Copyright, status: 'verificationStatus', faculty: 'facultyId' },
  { type: 'Projects', model: Project, status: 'verificationStatus', faculty: 'facultyId' },
  { type: 'Consultancy', model: Consultancy, status: 'verificationStatus', faculty: 'facultyId' },
  { type: 'Activities', model: AcademicActivity, status: 'status', faculty: 'facultyId' },
  { type: 'Committees', model: FacultyCommittee, status: 'status', faculty: 'facultyId' },
  { type: 'Courses', model: FacultyCourse, status: 'status', faculty: 'facultyId' },
  { type: 'Achievements', model: FacultyAchievement, status: 'status', faculty: 'facultyId' },
  { type: 'Prototypes', model: Prototype, status: 'verificationStatus', faculty: 'facultyId' },
  { type: 'Other activities', model: ActivityEntry, status: 'status', faculty: 'facultyId' },
  { type: 'Institutional contributions', model: InstitutionalContribution, status: 'status', faculty: 'facultyId' },
];

const brief = (f: Figure) => ({ verified: f.verified, provisional: f.provisional, pending: f.pending, records: f.records });

class PerformanceTrackerService {
  private canSeeAppraisals(user: Actor) {
    return user.role === ROLES.HOD || user.role === ROLES.DEAN || user.role === ROLES.PRINCIPAL;
  }

  async tracker(q: z.infer<typeof trackerQuery>, user: Actor) {
    // Named accreditation coordinators may follow their departments' progress; appraisal marks stay hidden from them
    const scope = await resolveScope(user, { departmentId: q.departmentId }, 'ACCREDITATION');
    const faculty = await facultyIn(scope);
    const targets = await DepartmentTarget.find({ academicYear: q.academicYear, departmentId: scope.departmentId ? new Types.ObjectId(scope.departmentId) : { $exists: false } } as never).sort({ createdAt: 1 }).lean();
    const specs: ItemSpec[] = [...HEADLINES, ...(targets as unknown as ItemSpec[])];
    const data = await loadFor(specs, faculty, [q.academicYear]);

    const headlines = HEADLINES.map((h) => ({ key: h.key, label: h.label, note: h.note, aggregate: h.aggregate, ...brief(data.figure(h)) }));
    const targetRows = targets.map((t) => {
      const f = data.figure(t as unknown as ItemSpec);
      const gap = Math.max(0, t.target - f.verified);
      return {
        _id: t._id,
        label: t.label,
        metric: t.metric,
        filter: t.filter,
        aggregate: t.aggregate,
        aggregateLabel: AGGREGATE_LABELS[t.aggregate as keyof typeof AGGREGATE_LABELS] ?? t.aggregate,
        eligibility: t.eligibility,
        note: t.note,
        target: t.target,
        ...brief(f),
        gap,
        gapIfPendingVerified: Math.max(0, t.target - f.provisional),
        met: f.verified >= t.target,
        progress: t.target > 0 ? Math.min(1, f.verified / t.target) : 1,
      };
    });

    // Each faculty member's counts (no appraisal marks unless the viewer may see them)
    const appraisal = this.canSeeAppraisals(user) ? await this.appraisals(faculty.map((f) => f._id), q.academicYear, user) : null;
    const facultyRows = faculty.map((f) => {
      const id = String(f._id);
      const pick = (key: string) => {
        const h = HEADLINES.find((x) => x.key === key)!;
        const fig = data.figure(h, undefined, id);
        return { verified: fig.verified, provisional: fig.provisional };
      };
      return {
        facultyId: id,
        name: f.name,
        employeeId: f.employeeId,
        designation: f.designation,
        publications: pick('PUBLICATIONS'),
        indexed: pick('INDEXED'),
        funding: pick('FUNDING'),
        activities: pick('ACTIVITIES'),
        appraisal: appraisal?.get(id) ?? null,
      };
    });

    return {
      scope: { ...scope, academicYear: q.academicYear, facultyCount: faculty.length },
      appraisalVisible: !!appraisal,
      headlines,
      targets: targetRows,
      faculty: facultyRows,
      overdue: await this.overdue(faculty.map((f) => f._id), scope.departmentId, q.academicYear, !!appraisal),
      canEditTargets: true,
      notes: [
        'Verified: counts only records that passed verification. Provisional: also counts records awaiting it.',
        'A paper or project several faculty recorded counts once in department figures.',
      ],
      generatedAt: new Date().toISOString(),
    };
  }

  /** Appraisal marks under the policy in force, worked out in one pass for everyone */
  private async appraisals(ids: Types.ObjectId[], academicYear: string, user: Actor) {
    const policy = await appraisalPolicyService.inEffect(academicYear);
    if (!policy) return new Map<string, null>();
    const people = await Faculty.find({ _id: { $in: ids } }).select('name userId designation departmentId employment.joiningDate experience.startDate experience.endDate').lean();
    const lookup = await loadMetrics(policy.rules as IRule[] as MetricSpec[], { facultyIds: ids, academicYears: [academicYear] });
    const cards = await AppraisalScorecard.find({ academicYear, lineageId: policy.lineageId, facultyId: { $in: ids } }).select('facultyId status adjustments final.totals').lean();
    const cardOf = new Map(cards.map((c) => [String(c.facultyId), c]));
    const out = new Map<string, { policy: string; verified: number; provisional: number; final: number; target?: number; remaining?: number; status: string; signedOff?: number } | null>();
    for (const f of people) {
      const id = String(f._id);
      if (String(f.userId) === user.id) {
        out.set(id, null); // one's own marks are on My Scorecard, not in a reviewer's table
        continue;
      }
      const card = cardOf.get(id);
      const result = evaluate(
        policy,
        (rule) => lookup(rule as MetricSpec).filter((r) => r.facultyId === id),
        { designation: f.designation, departmentId: f.departmentId ? String(f.departmentId) : undefined, experienceYears: experienceYears(f as never, academicYear) },
        (card?.adjustments ?? []).map((a) => ({ categoryKey: a.categoryKey, delta: a.delta }))
      );
      const overall = result.targets.find((t) => !t.categoryKey);
      out.set(id, {
        policy: `${policy.name} v${policy.version}`,
        verified: result.totals.verified,
        provisional: result.totals.provisional,
        final: result.totals.final,
        target: overall?.minMarks,
        remaining: overall?.remaining,
        status: card?.status ?? 'NOT_SUBMITTED',
        signedOff: (card?.final as { totals?: { final: number } } | undefined)?.totals?.final,
      });
    }
    return out;
  }

  private async overdue(ids: Types.ObjectId[], departmentId: string | undefined, academicYear: string, appraisalVisible: boolean) {
    const cutoff = new Date(Date.now() - VERIFY_WITHIN_DAYS * DAY);
    const awaiting: Array<{ type: string; count: number; oldest?: string }> = [];
    for (const s of PENDING_SOURCES) {
      const filter = { [s.faculty]: { $in: ids }, [s.status]: { $in: ['SUBMITTED', 'UNDER_REVIEW'] }, updatedAt: { $lt: cutoff } };
      const count = await s.model.countDocuments(filter);
      if (count) {
        const oldest = await s.model.findOne(filter).sort({ updatedAt: 1 }).select('updatedAt').lean();
        awaiting.push({ type: s.type, count, oldest: oldest?.updatedAt ? new Date(oldest.updatedAt).toISOString().slice(0, 10) : undefined });
      }
    }
    // Reporting periods of the year whose report is due but has no approved snapshot for this scope
    const { start, end } = academicYearRange(academicYear);
    const due = await ReportingPeriod.find({ reportDueDate: { $lt: new Date() }, startDate: { $gte: start, $lte: end } }).select('name reportDueDate').sort({ reportDueDate: 1 }).lean();
    const reports: Array<{ periodId: string; name: string; dueDate: string }> = [];
    for (const p of due) {
      const done = await ReportSnapshot.exists({ kind: 'PERIOD', periodId: p._id, status: 'APPROVED', ...(departmentId ? { departmentId: new Types.ObjectId(departmentId) } : { departmentId: { $exists: false } }) } as never);
      if (!done) reports.push({ periodId: String(p._id), name: p.name, dueDate: new Date(p.reportDueDate!).toISOString().slice(0, 10) });
    }
    let scorecards: { awaitingReview: number } | undefined;
    if (appraisalVisible) {
      scorecards = { awaitingReview: await AppraisalScorecard.countDocuments({ academicYear, facultyId: { $in: ids }, status: { $in: ['SUBMITTED', 'APPEALED'] }, updatedAt: { $lt: cutoff } }) };
    }
    return { verifyWithinDays: VERIFY_WITHIN_DAYS, awaitingVerification: awaiting, periodReports: reports, scorecards };
  }

  // ---------------- Targets ----------------

  private async mustManage(user: Actor, departmentId?: string | null) {
    await rolePermissionService.assert(user, 'MANAGE_TARGETS', 'Your role is not set to manage targets at this institution.');
    const allowed = await reportableDepartments(user, 'GENERAL');
    if (allowed === null) return;
    if (!departmentId) throw AppError.forbidden('Only the Principal, Dean or administrator can set institution-wide targets.');
    if (!allowed.includes(departmentId)) throw AppError.forbidden('You can set targets only for your own department.');
  }

  private check(t: TargetInput) {
    const problems = specProblems(t, `Target "${t.label}"`);
    if (problems.length) throw new AppError(problems.join(' '), 400, 'TARGET_INVALID');
  }

  async createTarget(input: TargetInput, user: Actor, req?: Request) {
    await this.mustManage(user, input.departmentId);
    this.check(input);
    const t = await DepartmentTarget.create({ ...input, departmentId: input.departmentId ? new Types.ObjectId(input.departmentId) : undefined, createdBy: new Types.ObjectId(user.id), createdByName: user.name });
    await recordAudit({ userId: user.id, action: 'TARGET_CREATED', module: 'REPORTS', resource: 'DepartmentTarget', resourceId: t._id, newState: { label: t.label, target: t.target, academicYear: t.academicYear }, req });
    return t;
  }

  async updateTarget(id: string, input: TargetInput, user: Actor, req?: Request) {
    const t = await DepartmentTarget.findById(id);
    if (!t) throw AppError.notFound('Target not found.');
    await this.mustManage(user, t.departmentId ? String(t.departmentId) : null);
    if (String(t.departmentId ?? '') !== String(input.departmentId ?? '')) throw AppError.badRequest('A target cannot be moved to another department; delete it and add a new one.');
    this.check(input);
    const before = { label: t.label, target: t.target, metric: t.metric, aggregate: t.aggregate };
    t.set({ ...input, departmentId: t.departmentId, updatedByName: user.name });
    await t.save();
    await recordAudit({ userId: user.id, action: 'TARGET_UPDATED', module: 'REPORTS', resource: 'DepartmentTarget', resourceId: t._id, previousState: before, newState: { label: t.label, target: t.target, metric: t.metric, aggregate: t.aggregate }, req });
    return t;
  }

  async removeTarget(id: string, user: Actor, req?: Request) {
    const t = await DepartmentTarget.findById(id);
    if (!t) throw AppError.notFound('Target not found.');
    await this.mustManage(user, t.departmentId ? String(t.departmentId) : null);
    await t.deleteOne();
    await recordAudit({ userId: user.id, action: 'TARGET_DELETED', module: 'REPORTS', resource: 'DepartmentTarget', resourceId: t._id, previousState: { label: t.label, target: t.target }, req });
    return { deleted: true };
  }
}

export const performanceTrackerService = new PerformanceTrackerService();
