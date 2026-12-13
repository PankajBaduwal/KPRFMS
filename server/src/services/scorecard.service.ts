import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { AppraisalScorecard, type IScorecard } from '../models/AppraisalScorecard.js';
import { AppraisalPolicy, type IAppraisalPolicy, type IRule } from '../models/AppraisalPolicy.js';
import { Faculty } from '../models/Faculty.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { academicYearRange, isValidAcademicYear } from '../utils/academicYear.js';
import { evaluate, type Profile, type Result } from './appraisal-engine.js';
import { loadSources } from './appraisal-metrics.js';
import { appraisalPolicyService } from './appraisal-policy.service.js';
import type { AuthenticatedUser } from '../types/index.js';
import { User } from '../models/User.js';

/**
 * Appraisal scorecards (requirements addendum 4.2): live self-evaluation from linked records,
 * submission, review comments, reasoned adjustments, sign-off and appeals.
 *
 * Confidential: a scorecard is seen by its owner, the HOD of the owner's department, Deans and
 * the Principal. The administrator configures policies but does not see individual scores.
 * Nobody reviews, adjusts or signs off their own scorecard.
 */
type Actor = AuthenticatedUser;
const LEADERS: string[] = [ROLES.DEAN, ROLES.PRINCIPAL];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

export const adjustmentInput = z.object({
  categoryKey: z.string().trim().min(1).max(60),
  ruleKey: z.string().trim().max(60).optional(),
  delta: z
    .number()
    .finite()
    .refine((n) => n !== 0, 'An adjustment cannot be zero')
    .refine((n) => Math.abs(n) <= 1000, 'That adjustment is too large'),
  reason: z.string().trim().min(10, 'Give the reason for the adjustment (at least 10 characters)').max(1000),
});
export const yearQuery = z.object({
  academicYear: z.string().refine(isValidAcademicYear, 'Academic year must look like 2025-2026'),
  lineageId: objectId.optional(),
});

type FacultyLean = { _id: Types.ObjectId; userId: Types.ObjectId; name: string; employeeId?: string; designation?: string; departmentId?: Types.ObjectId; employment?: { joiningDate?: Date }; experience?: Array<{ startDate?: Date; endDate?: Date }> };
type PolicyLean = IAppraisalPolicy & { _id: Types.ObjectId };

/** Years of experience at the end of the academic year: service here plus earlier dated posts */
export function experienceYears(f: FacultyLean, academicYear: string) {
  const { end } = academicYearRange(academicYear);
  const join = f.employment?.joiningDate ? new Date(f.employment.joiningDate) : undefined;
  let ms = join && join < end ? +end - +join : 0;
  for (const e of f.experience ?? []) {
    if (!e.startDate) continue;
    const s = new Date(e.startDate);
    const stop = new Date(Math.min(+(e.endDate ? new Date(e.endDate) : end), +(join ?? end), +end));
    if (stop > s) ms += +stop - +s;
  }
  return Math.round((ms / (365.25 * 24 * 3600 * 1000)) * 10) / 10;
}

/** Some older faculty profiles have no name of their own: the account's name stands in */
async function withName(f: FacultyLean): Promise<FacultyLean> {
  if (f.name) return f;
  const u = await User.findById(f.userId).select('name').lean();
  return { ...f, name: u?.name ?? '' };
}

class ScorecardService {
  private async facultyOf(user: Actor) {
    const f = (await Faculty.findOne({ userId: user.id }).lean()) as FacultyLean | null;
    if (!f) throw AppError.badRequest('Your account has no faculty profile, so there is no appraisal to show.');
    return withName(f);
  }

  private async facultyById(id: string) {
    const f = (await Faculty.findById(id).lean()) as FacultyLean | null;
    if (!f) throw AppError.notFound('Faculty member not found.');
    return withName(f);
  }

  private isOwner(user: Actor, f: FacultyLean) {
    return String(f.userId) === user.id;
  }

  private canView(user: Actor, f: FacultyLean) {
    if (this.isOwner(user, f)) return true;
    if (LEADERS.includes(user.role)) return true;
    return user.role === ROLES.HOD && !!user.departmentId && String(f.departmentId) === user.departmentId;
  }

  private mustReview(user: Actor, f: FacultyLean) {
    if (this.isOwner(user, f)) throw AppError.forbidden('You cannot review your own appraisal.');
    if (!this.canView(user, f)) throw AppError.forbidden('You cannot review this appraisal.');
  }

  private event(user: Actor, action: string, comment?: string, total?: number) {
    return { at: new Date(), by: new Types.ObjectId(user.id), byName: user.name, role: user.role, action, comment, total };
  }

  private profile(f: FacultyLean, academicYear: string): Profile {
    return { designation: f.designation, departmentId: f.departmentId ? String(f.departmentId) : undefined, experienceYears: experienceYears(f, academicYear) };
  }

  /** Scores a faculty member under a policy (approved or a draft being tried out) */
  async compute(f: FacultyLean, academicYear: string, policy: Pick<PolicyLean, 'rules' | 'categories' | 'targets' | 'rounding' | 'totalCap'>, adjustments: IScorecard['adjustments'] | Array<{ categoryKey: string; delta: number }> = []): Promise<Result> {
    const lookup = await loadSources(policy.rules as IRule[], { facultyId: f._id, academicYear });
    return evaluate(policy, lookup, this.profile(f, academicYear), (adjustments as Array<{ categoryKey: string; delta: number }>).map((a) => ({ categoryKey: a.categoryKey, delta: a.delta })));
  }

  private snapshot(policy: PolicyLean, result: Result) {
    return { computedAt: new Date(), policyId: policy._id, policyName: policy.name, policyVersion: policy.version, ...result };
  }

  private async policyFor(academicYear: string, lineageId: string | undefined, card?: IScorecard | null): Promise<PolicyLean> {
    if (card) {
      const p = (await AppraisalPolicy.findById(card.policyId).lean()) as PolicyLean | null;
      if (p) return p;
    }
    const p = await appraisalPolicyService.inEffect(academicYear, lineageId);
    if (!p) throw AppError.notFound(`No approved appraisal policy is in effect for ${academicYear}.`);
    return p as PolicyLean;
  }

  private async view(user: Actor, f: FacultyLean, academicYear: string, lineageId?: string) {
    const available = await appraisalPolicyService.available(academicYear);
    const inEffect = await appraisalPolicyService.inEffect(academicYear, lineageId);
    if (!inEffect) return { faculty: this.facultyInfo(f), academicYear, available, policy: null, live: null, scorecard: null, access: {} };
    const card = (await AppraisalScorecard.findOne({ facultyId: f._id, academicYear, lineageId: inEffect.lineageId }).lean()) as IScorecard | null;
    // A submitted appraisal stays on the version it was submitted under
    const policy = card ? await this.policyFor(academicYear, undefined, card) : (inEffect as PolicyLean);
    const owner = this.isOwner(user, f);
    const live = await this.compute(f, academicYear, policy, card?.adjustments ?? []);
    const reviewer = !owner && this.canView(user, f);
    const status = card?.status;
    return {
      faculty: this.facultyInfo(f),
      academicYear,
      available,
      policy: { _id: policy._id, name: policy.name, scheme: policy.scheme, version: policy.version, lineageId: policy.lineageId, effectiveFrom: policy.effectiveFrom, status: policy.status, categories: policy.categories },
      live,
      scorecard: card,
      access: {
        isOwner: owner,
        canSubmit: owner && (!status || status === 'RETURNED'),
        canReview: reviewer && status === 'SUBMITTED',
        canAdjust: reviewer && !!status && ['SUBMITTED', 'REVIEWED'].includes(status),
        canSignOff: !owner && LEADERS.includes(user.role) && !!status && ['SUBMITTED', 'REVIEWED'].includes(status),
        canAppeal: owner && status === 'SIGNED_OFF',
        canDecideAppeal: !owner && LEADERS.includes(user.role) && status === 'APPEALED',
        canComment: !!card,
      },
    };
  }

  private facultyInfo(f: FacultyLean) {
    return { _id: f._id, name: f.name, employeeId: f.employeeId, designation: f.designation, departmentId: f.departmentId };
  }

  async mine(user: Actor, q: z.infer<typeof yearQuery>) {
    return this.view(user, await this.facultyOf(user), q.academicYear, q.lineageId);
  }

  async forFaculty(user: Actor, facultyId: string, q: z.infer<typeof yearQuery>) {
    const f = await this.facultyById(facultyId);
    if (!this.canView(user, f)) throw AppError.forbidden('Appraisal records are confidential: you cannot see this one.');
    return this.view(user, f, q.academicYear, q.lineageId);
  }

  /** Tries a policy (a draft too) on one faculty member: for the people configuring it */
  async preview(user: Actor, policyId: string, facultyId: string, academicYear: string) {
    if (![ROLES.HOD, ROLES.DEAN, ROLES.PRINCIPAL].includes(user.role as never)) throw AppError.forbidden('Only HODs, Deans and the Principal can try a policy on a faculty member.');
    const f = await this.facultyById(facultyId);
    if (!this.canView(user, f)) throw AppError.forbidden('Appraisal records are confidential: you cannot see this one.');
    const p = (await AppraisalPolicy.findById(policyId).lean()) as PolicyLean | null;
    if (!p) throw AppError.notFound('Appraisal policy not found.');
    return { faculty: this.facultyInfo(f), academicYear, policy: { _id: p._id, name: p.name, version: p.version, status: p.status, categories: p.categories }, result: await this.compute(f, academicYear, p) };
  }

  async submit(user: Actor, input: { academicYear: string; lineageId?: string; remarks?: string }, req?: Request) {
    const f = await this.facultyOf(user);
    const inEffect = await appraisalPolicyService.inEffect(input.academicYear, input.lineageId);
    if (!inEffect) throw AppError.notFound(`No approved appraisal policy is in effect for ${input.academicYear}.`);
    let card = await AppraisalScorecard.findOne({ facultyId: f._id, academicYear: input.academicYear, lineageId: inEffect.lineageId });
    if (card && card.status !== 'RETURNED') throw new AppError('This appraisal has already been submitted.', 409, 'SCORECARD_SUBMITTED');
    const policy = card ? await this.policyFor(input.academicYear, undefined, card) : (inEffect as PolicyLean);
    const result = await this.compute(f, input.academicYear, policy, card?.adjustments ?? []);
    const snap = this.snapshot(policy, result);
    const ev = this.event(user, card ? 'RESUBMITTED' : 'SUBMITTED', input.remarks, result.totals.provisional);
    if (!card) {
      card = new AppraisalScorecard({
        facultyId: f._id,
        userId: f.userId,
        facultyName: f.name,
        departmentId: f.departmentId,
        academicYear: input.academicYear,
        lineageId: policy.lineageId,
        policyId: policy._id,
        policyVersion: policy.version,
        status: 'SUBMITTED',
        history: [],
      });
    }
    card.set({ status: 'SUBMITTED', selfRemarks: input.remarks, submitted: snap, submittedAt: new Date() });
    card.history.push(ev);
    await card.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_SELF_SUBMITTED', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: String(card._id), details: { academicYear: input.academicYear, verified: result.totals.verified, provisional: result.totals.provisional, policyVersion: policy.version }, req });
    return card.toObject();
  }

  private async card(id: string) {
    const c = await AppraisalScorecard.findById(id);
    if (!c) throw AppError.notFound('Appraisal not found.');
    const f = await this.facultyById(String(c.facultyId));
    return { c, f };
  }

  async review(user: Actor, id: string, action: 'RECOMMEND' | 'RETURN', comment: string | undefined, req?: Request) {
    const { c, f } = await this.card(id);
    this.mustReview(user, f);
    if (c.status !== 'SUBMITTED') throw AppError.badRequest('Only a submitted appraisal can be reviewed.');
    if (action === 'RETURN' && !comment?.trim()) throw AppError.badRequest('Say what the faculty member needs to correct.');
    c.status = action === 'RECOMMEND' ? 'REVIEWED' : 'RETURNED';
    c.history.push(this.event(user, action === 'RECOMMEND' ? 'REVIEWED' : 'RETURNED', comment));
    if (comment?.trim()) c.comments.push({ by: new Types.ObjectId(user.id), byName: user.name, role: user.role, at: new Date(), text: comment.trim() });
    await c.save();
    await recordAudit({ userId: user.id, action: action === 'RECOMMEND' ? 'APPRAISAL_REVIEWED' : 'APPRAISAL_RETURNED', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: id, details: { comment }, req });
    return c.toObject();
  }

  async comment(user: Actor, id: string, text: string, req?: Request) {
    const { c, f } = await this.card(id);
    if (!this.canView(user, f)) throw AppError.forbidden('Appraisal records are confidential: you cannot see this one.');
    const t = text?.trim();
    if (!t) throw AppError.badRequest('Write a comment first.');
    if (t.length > 2000) throw AppError.badRequest('Comments can be up to 2000 characters.');
    c.comments.push({ by: new Types.ObjectId(user.id), byName: user.name, role: user.role, at: new Date(), text: t });
    await c.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_COMMENTED', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: id, req });
    return c.toObject();
  }

  async adjust(user: Actor, id: string, input: z.infer<typeof adjustmentInput>, req?: Request) {
    const { c, f } = await this.card(id);
    this.mustReview(user, f);
    if (!['SUBMITTED', 'REVIEWED'].includes(c.status)) throw AppError.badRequest(c.status === 'SIGNED_OFF' ? 'A signed-off appraisal can only change through an appeal.' : 'This appraisal cannot be adjusted now.');
    const policy = await this.policyFor(c.academicYear, undefined, c);
    if (!policy.categories.some((k) => k.key === input.categoryKey)) throw AppError.badRequest('The policy has no such category.');
    if (input.ruleKey && !policy.rules.some((r) => r.key === input.ruleKey && r.categoryKey === input.categoryKey)) throw AppError.badRequest('The category has no such rule.');
    c.adjustments.push({ ...input, by: new Types.ObjectId(user.id), byName: user.name, role: user.role, at: new Date() } as never);
    c.history.push(this.event(user, 'ADJUSTED', `${input.delta > 0 ? '+' : ''}${input.delta} in ${input.categoryKey}: ${input.reason}`));
    await c.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_ADJUSTED', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: id, details: input, req });
    return c.toObject();
  }

  async withdrawAdjustment(user: Actor, id: string, adjustmentId: string, req?: Request) {
    const { c, f } = await this.card(id);
    this.mustReview(user, f);
    if (!['SUBMITTED', 'REVIEWED'].includes(c.status)) throw AppError.badRequest('Adjustments can only be withdrawn before sign-off.');
    const a = c.adjustments.id(adjustmentId);
    if (!a) throw AppError.notFound('Adjustment not found.');
    if (String(a.by) !== user.id) throw AppError.forbidden('Only the reviewer who made an adjustment can withdraw it.');
    const gone = { categoryKey: a.categoryKey, delta: a.delta, reason: a.reason };
    a.deleteOne();
    c.history.push(this.event(user, 'ADJUSTMENT_WITHDRAWN', `${gone.delta} in ${gone.categoryKey}`));
    await c.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_ADJUSTMENT_WITHDRAWN', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: id, previousState: gone, req });
    return c.toObject();
  }

  /** Freezes the verified result: later record edits do not change a signed-off appraisal */
  async signOff(user: Actor, id: string, comment: string | undefined, req?: Request) {
    const { c, f } = await this.card(id);
    this.mustReview(user, f);
    if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only a Dean or the Principal signs off appraisals.');
    if (!['SUBMITTED', 'REVIEWED'].includes(c.status)) throw AppError.badRequest('Only a submitted or reviewed appraisal can be signed off.');
    const policy = await this.policyFor(c.academicYear, undefined, c);
    const result = await this.compute(f, c.academicYear, policy, c.adjustments);
    c.set({ status: 'SIGNED_OFF', final: this.snapshot(policy, result), signedOffBy: new Types.ObjectId(user.id), signedOffByName: user.name, signedOffAt: new Date() });
    c.history.push(this.event(user, 'SIGNED_OFF', comment, result.totals.final));
    await c.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_SIGNED_OFF', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: id, details: { final: result.totals.final, verified: result.totals.verified, adjustments: result.totals.adjustments, policyVersion: policy.version }, req });
    return c.toObject();
  }

  async appeal(user: Actor, id: string, reason: string, req?: Request) {
    const { c, f } = await this.card(id);
    if (!this.isOwner(user, f)) throw AppError.forbidden('Only the faculty member can appeal their appraisal.');
    if (c.status !== 'SIGNED_OFF') throw AppError.badRequest('Only a signed-off appraisal can be appealed.');
    const r = reason?.trim();
    if (!r || r.length < 20) throw AppError.badRequest('Explain the appeal (at least 20 characters).');
    if (r.length > 3000) throw AppError.badRequest('Appeals can be up to 3000 characters.');
    c.appeals.push({ _id: new Types.ObjectId(), reason: r, raisedAt: new Date(), status: 'OPEN' });
    c.status = 'APPEALED';
    c.history.push(this.event(user, 'APPEALED', r));
    await c.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_APPEALED', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: id, req });
    return c.toObject();
  }

  /** Upheld: the appraisal reopens for adjustment and a new sign-off. Dismissed: the result stands. */
  async decideAppeal(user: Actor, id: string, decision: 'UPHOLD' | 'DISMISS', comment: string, req?: Request) {
    const { c, f } = await this.card(id);
    this.mustReview(user, f);
    if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only a Dean or the Principal decides appeals.');
    if (c.status !== 'APPEALED') throw AppError.badRequest('There is no open appeal.');
    if (!comment?.trim()) throw AppError.badRequest('Give the reason for the decision.');
    const open = c.appeals.find((a) => a.status === 'OPEN');
    if (open) Object.assign(open, { status: decision === 'UPHOLD' ? 'UPHELD' : 'DISMISSED', decidedBy: new Types.ObjectId(user.id), decidedByName: user.name, decidedAt: new Date(), decision: comment.trim() });
    c.markModified('appeals');
    c.status = decision === 'UPHOLD' ? 'REVIEWED' : 'SIGNED_OFF';
    c.history.push(this.event(user, decision === 'UPHOLD' ? 'APPEAL_UPHELD' : 'APPEAL_DISMISSED', comment));
    await c.save();
    await recordAudit({ userId: user.id, action: decision === 'UPHOLD' ? 'APPRAISAL_APPEAL_UPHELD' : 'APPRAISAL_APPEAL_DISMISSED', module: 'APPRAISAL', resource: 'AppraisalScorecard', resourceId: id, details: { comment }, req });
    return c.toObject();
  }

  /** Reviewers' list: faculty in scope with where their appraisal stands */
  async list(user: Actor, q: z.infer<typeof yearQuery> & { departmentId?: string; status?: string }) {
    if (!LEADERS.includes(user.role) && user.role !== ROLES.HOD) throw AppError.forbidden('Appraisal records are confidential: only HODs, Deans and the Principal see the list.');
    const policy = await appraisalPolicyService.inEffect(q.academicYear, q.lineageId);
    const facultyFilter: Record<string, unknown> = {};
    if (user.role === ROLES.HOD) {
      if (!user.departmentId) return { policy: null, items: [], counts: {} };
      facultyFilter.departmentId = new Types.ObjectId(user.departmentId);
    } else if (q.departmentId) facultyFilter.departmentId = new Types.ObjectId(objectId.parse(q.departmentId));
    const faculty = await Faculty.find(facultyFilter).select('name employeeId designation departmentId userId').populate('departmentId', 'name code').sort({ name: 1 }).lean();
    // Profiles without a name of their own show the account's name
    const unnamed = faculty.filter((x) => !x.name).map((x) => x.userId);
    const accountNames = new Map(unnamed.length ? (await User.find({ _id: { $in: unnamed } }).select('name').lean()).map((u) => [String(u._id), u.name]) : []);
    const cards = policy ? await AppraisalScorecard.find({ academicYear: q.academicYear, lineageId: policy.lineageId, facultyId: { $in: faculty.map((x) => x._id) } }).select('-submitted.items -final.items').lean() : [];
    const byFaculty = new Map(cards.map((c) => [String(c.facultyId), c]));
    let items = faculty
      .filter((x) => String(x.userId) !== user.id)
      .map((x) => {
        const c = byFaculty.get(String(x._id));
        const totals = ((c?.final ?? c?.submitted) as { totals?: Result['totals'] } | undefined)?.totals;
        return { facultyId: x._id, name: x.name || accountNames.get(String(x.userId)) || '', employeeId: x.employeeId, designation: x.designation, department: x.departmentId, scorecardId: c?._id, status: c?.status ?? 'NOT_SUBMITTED', totals, submittedAt: c?.submittedAt, signedOffAt: c?.signedOffAt, openAppeal: c?.status === 'APPEALED' };
      });
    const counts = items.reduce<Record<string, number>>((m, i) => ((m[i.status] = (m[i.status] ?? 0) + 1), m), {});
    if (q.status) items = items.filter((i) => i.status === q.status);
    return { policy: policy ? { _id: policy._id, name: policy.name, version: policy.version, lineageId: policy.lineageId } : null, items, counts };
  }
}

export const scorecardService = new ScorecardService();
