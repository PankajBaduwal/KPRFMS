import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import {
  AppraisalPolicy,
  METRICS,
  MEASURES,
  METRIC_MEASURES,
  POLICY_SCHEMES,
  ROUNDING_MODES,
  SCORING_MODES,
  type IAppraisalPolicy,
  type IPolicyEvent,
  type Metric,
} from '../models/AppraisalPolicy.js';
import { PUBLICATION_TYPES, INDEXING_TYPES, QUARTILES, AUTHOR_POSITIONS } from '../models/Publication.js';
import { COLLABORATION_TAGS } from '../models/CanonicalPublication.js';
import { ACTIVITY_TYPES, PARTICIPATION_ROLES, ACTIVITY_LEVELS } from '../models/AcademicActivity.js';
import { COMMITTEE_LEVELS, COMMITTEE_ROLES } from '../models/FacultyCommittee.js';
import { ACHIEVEMENT_CATEGORIES, ACHIEVEMENT_LEVELS } from '../models/FacultyAchievement.js';
import { COURSE_KINDS } from '../models/FacultyCourse.js';
import { PATENT_STATUS } from '../models/Patent.js';
import { GRANT_CATEGORIES } from '../models/Project.js';
import { PROTOTYPE_STAGES } from '../models/Prototype.js';
import { FEEDBACK_COMPONENTS } from '../models/StudentFeedback.js';
import { CITATION_SOURCES } from '../models/CitationProfile.js';
import { FUNDING_STATUSES } from './funding-lifecycle.js';
import { PARTNER_TYPES, PartnerInstitution } from '../models/PartnerInstitution.js';
import { CONTRIBUTION_CATEGORY_KEYS, CONTRIBUTION_ROLES } from '../models/InstitutionalContribution.js';
import { ActivityForm } from '../models/ActivityForm.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { academicYearRange } from '../utils/academicYear.js';
import type { AuthenticatedUser } from '../types/index.js';

/**
 * Institution appraisal policies (requirements addendum 4.2). Administrators, HODs and Deans draft
 * and recommend; only the Principal approves, and never a version they recommended themselves.
 * Approved versions are read-only for everyone: changes are a new version with its own
 * effective date, and the version it replaces is kept (superseded) for past appraisals.
 */
type Actor = AuthenticatedUser;
const EDITORS: string[] = [ROLES.ADMIN, ROLES.HOD, ROLES.DEAN, ROLES.PRINCIPAL];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const vals = (o: Record<string, string> | readonly string[]) => (Array.isArray(o) ? [...o] : Object.values(o));
const uniq = (a: string[]) => [...new Set(a)];

/** Values each filter accepts, also served to the policy editor */
/** How a paper was funded, from verified links to funded projects (classes overlap) */
export const FUNDING_CLASSES = ['FUNDED', 'SEED_FUNDED', 'SPONSORED_FUNDED', 'NOT_FUNDED'] as const;
/** QS bands of a paper's partner institutions, cumulative: a Top 50 partner is also in Top 100 */
export const QS_BANDS = ['TOP_50', 'TOP_100', 'TOP_200', 'TOP_500', 'TOP_1000', 'UNRANKED'] as const;

export const FILTER_OPTIONS: Record<string, string[]> = {
  publicationTypes: vals(PUBLICATION_TYPES),
  indexing: vals(INDEXING_TYPES),
  quartiles: vals(QUARTILES),
  collaborationTags: [...COLLABORATION_TAGS],
  activityTypes: vals(ACTIVITY_TYPES),
  participationRoles: [...PARTICIPATION_ROLES],
  levels: uniq([...ACTIVITY_LEVELS, ...COMMITTEE_LEVELS, ...ACHIEVEMENT_LEVELS]),
  patentStatuses: vals(PATENT_STATUS),
  committeeRoles: [...COMMITTEE_ROLES],
  achievementCategories: [...ACHIEVEMENT_CATEGORIES],
  grantCategories: [...GRANT_CATEGORIES],
  projectRoles: ['PI', 'CO_PI'],
  fundingStatuses: [...FUNDING_STATUSES],
  courseKinds: [...COURSE_KINDS],
  phdStatus: ['ACTIVE', 'AWARDED'],
  prototypeStages: [...PROTOTYPE_STAGES],
  contributionCategories: [...CONTRIBUTION_CATEGORY_KEYS],
  contributionRoles: [...CONTRIBUTION_ROLES],
  feedbackComponents: [...FEEDBACK_COMPONENTS],
  fundingClasses: [...FUNDING_CLASSES],
  partnerTypes: [...PARTNER_TYPES],
  qsBands: [...QS_BANDS],
  // Filled from the institution's own partner list when options are read; checked by format
  partnerCountries: [],
  partnerIds: [],
  activityForms: [],
};

/** Filters whose values come from the institution's data, so they are checked by format only */
export const DYNAMIC_FILTERS: Record<string, RegExp> = {
  partnerCountries: /^[A-Z]{2}$/,
  partnerIds: /^[a-f0-9]{24}$/,
  activityForms: /^[a-f0-9]{24}$/,
};

/** Filter options with the countries and partner institutions actually on record, and their names */
export async function filterOptionsWithPartners() {
  const partners = await PartnerInstitution.find({}).select('name country').sort({ name: 1 }).limit(2000).lean();
  const countries = [...new Set(partners.map((p) => p.country).filter(Boolean) as string[])].sort();
  const forms = await ActivityForm.find({ status: { $in: ['PUBLISHED', 'ARCHIVED'] } }).select('name').sort({ name: 1 }).lean();
  return {
    filters: { ...FILTER_OPTIONS, partnerCountries: countries, partnerIds: partners.map((p) => String(p._id)), activityForms: forms.map((f) => String(f._id)) },
    filterValueLabels: {
      partnerIds: Object.fromEntries(partners.map((p) => [String(p._id), p.name])),
      activityForms: Object.fromEntries(forms.map((f) => [String(f._id), f.name])),
    } as Record<string, Record<string, string>>,
  };
}

/** Filters that mean something for each metric */
export const METRIC_FILTERS: Record<Metric, string[]> = {
  PUBLICATIONS: ['publicationTypes', 'indexing', 'quartiles', 'collaborationTags', 'fundingClasses', 'partnerTypes', 'qsBands', 'partnerCountries', 'partnerIds'],
  CITATIONS: ['citationSource'],
  H_INDEX: ['citationSource'],
  PATENTS: ['patentStatuses'],
  COPYRIGHTS: [],
  PROJECTS: ['grantCategories', 'projectRoles', 'fundingStatuses'],
  CONSULTANCY: [],
  ACTIVITIES: ['activityTypes', 'participationRoles', 'levels'],
  COMMITTEES: ['committeeRoles', 'levels'],
  COURSES: ['courseKinds'],
  ACHIEVEMENTS: ['achievementCategories', 'levels'],
  PHD_SUPERVISION: ['phdStatus'],
  STUDENT_PROJECTS: [],
  PROTOTYPES: ['prototypeStages'],
  STUDENT_FEEDBACK: ['feedbackComponents'],
  CUSTOM_ACTIVITIES: ['activityForms'],
  CONTRIBUTIONS: ['contributionCategories', 'contributionRoles'],
};

/** Roles that can be given a share of the credit, per metric */
export const METRIC_ROLES: Partial<Record<Metric, string[]>> = {
  PUBLICATIONS: vals(AUTHOR_POSITIONS),
  PROJECTS: ['PI', 'CO_PI'],
  ACTIVITIES: [...PARTICIPATION_ROLES],
  COMMITTEES: [...COMMITTEE_ROLES],
  CONTRIBUTIONS: [...CONTRIBUTION_ROLES],
  PHD_SUPERVISION: ['SUPERVISOR', 'CO_SUPERVISOR'],
};

const text = (max: number) => z.string().trim().max(max);
const key = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, ''))
  .pipe(z.string().min(2, 'Keys need at least two letters or digits').max(60));
const marks = z.number().finite().min(0).max(100000);

const scopeInput = z
  .object({
    designations: z.array(text(100).min(1)).max(30).optional(),
    departmentIds: z.array(objectId).max(50).optional(),
    minExperienceYears: z.number().min(0).max(60).optional(),
    maxExperienceYears: z.number().min(0).max(60).optional(),
  })
  .refine((s) => s.minExperienceYears == null || s.maxExperienceYears == null || s.minExperienceYears <= s.maxExperienceYears, 'The least experience cannot be more than the most');

/** Record filters, shared with accreditation items and department targets */
export const filterInput = z
  .object({
    ...Object.fromEntries(Object.keys(FILTER_OPTIONS).map((k) => [k, z.array(z.string().trim()).max(40).optional()])),
    citationSource: z.enum(CITATION_SOURCES).optional(),
  })
  .default({});

/** Problems with a filter for a metric (filters that do not apply, values that do not exist) */
export function filterProblems(metric: Metric, filter: Record<string, unknown> | undefined, where: string): string[] {
  const problems: string[] = [];
  for (const [fk, fv] of Object.entries(filter ?? {})) {
    const empty = fv == null || (Array.isArray(fv) && fv.length === 0);
    if (empty) continue;
    if (!METRIC_FILTERS[metric].includes(fk)) {
      problems.push(`${where}: the "${fk}" filter does not apply to ${metric.toLowerCase().replace(/_/g, ' ')}.`);
      continue;
    }
    if (Array.isArray(fv)) {
      const fmt = DYNAMIC_FILTERS[fk];
      const bad = fv.filter((v) => (fmt ? !fmt.test(String(v)) : !FILTER_OPTIONS[fk]?.includes(v)));
      if (bad.length) problems.push(`${where}: ${bad.join(', ')} ${bad.length === 1 ? 'is not a' : 'are not'} valid value${bad.length === 1 ? '' : 's'} for "${fk}".`);
    }
  }
  return problems;
}

const ruleInput = z.object({
  key,
  label: text(200).min(2),
  description: text(1000).optional(),
  categoryKey: key,
  metric: z.enum(METRICS),
  measure: z.enum(MEASURES),
  filter: filterInput,
  scoring: z.object({
    mode: z.enum(SCORING_MODES),
    threshold: marks.optional(),
    baseMarks: marks.optional(),
    perUnit: marks.optional(),
    unitSize: z.number().positive().max(1e9).optional(),
    belowThreshold: z.enum(['ZERO', 'PROPORTIONAL']).optional(),
    slabs: z.array(z.object({ from: z.number().min(0), to: z.number().min(0).optional(), marks })).max(30).optional(),
    wholeUnits: z.boolean().optional(),
  }),
  roleCredit: z.record(z.string(), z.number().min(0).max(1)).optional(),
  cap: marks.optional(),
  sign: z.enum(['ADD', 'DEDUCT']).default('ADD'),
  bonusGroup: key.optional(),
  bonusMode: z.enum(['EXCLUSIVE', 'CUMULATIVE']).optional(),
  eligibility: scopeInput.optional(),
});

export const policyInput = z.object({
  name: text(150).min(3),
  scheme: z.enum(POLICY_SCHEMES).default('OTHER'),
  effectiveFrom: z.coerce.date(),
  description: text(3000).optional(),
  changeSummary: text(2000).optional(),
  rounding: z.object({ decimals: z.number().int().min(0).max(3), mode: z.enum(ROUNDING_MODES) }).default({ decimals: 2, mode: 'ROUND' }),
  totalCap: z.number().positive().max(100000).optional(),
  categories: z.array(z.object({ key, label: text(150).min(2), cap: marks.optional(), order: z.number().int().min(0).max(1000).optional() })).min(1, 'Add at least one category').max(40),
  rules: z.array(ruleInput).max(200),
  targets: z
    .array(z.object({ key, label: text(200).min(2), categoryKey: key.optional(), minMarks: marks, scope: scopeInput.default({}) }))
    .max(60)
    .default([]),
});
export type PolicyInput = z.infer<typeof policyInput>;

/** Checks that go across fields: references, scoring settings, filters and credit that fit the metric */
export function checkPolicy(p: PolicyInput) {
  const problems: string[] = [];
  const dup = (list: string[], what: string) => {
    const seen = new Set<string>();
    for (const k of list) {
      if (seen.has(k)) problems.push(`${what} "${k}" is used twice.`);
      seen.add(k);
    }
  };
  dup(p.categories.map((c) => c.key), 'Category key');
  dup(p.rules.map((r) => r.key), 'Rule key');
  dup(p.targets.map((t) => t.key), 'Target key');
  const cats = new Set(p.categories.map((c) => c.key));
  for (const r of p.rules) {
    const where = `Rule "${r.label}"`;
    if (!cats.has(r.categoryKey)) problems.push(`${where} is in category "${r.categoryKey}", which the policy does not have.`);
    if (!METRIC_MEASURES[r.metric].includes(r.measure)) problems.push(`${where}: ${r.metric.toLowerCase()} can be counted by ${METRIC_MEASURES[r.metric].join(' or ').toLowerCase()}, not ${r.measure.toLowerCase()}.`);
    const s = r.scoring;
    if (s.mode === 'FIXED' && s.baseMarks == null) problems.push(`${where}: fixed scoring needs the marks.`);
    if (s.mode === 'PROPORTIONAL' && s.perUnit == null) problems.push(`${where}: proportional scoring needs the marks per unit.`);
    if (s.mode === 'INCREMENTAL' && (s.threshold == null || s.baseMarks == null || s.perUnit == null)) problems.push(`${where}: incremental scoring needs the threshold, the marks at the threshold and the marks for each further unit.`);
    if (s.mode === 'SLAB') {
      if (!s.slabs?.length) problems.push(`${where}: slab scoring needs at least one slab.`);
      for (const sl of s.slabs ?? []) if (sl.to != null && sl.to < sl.from) problems.push(`${where}: a slab ends (${sl.to}) before it starts (${sl.from}).`);
    }
    problems.push(...filterProblems(r.metric, r.filter, where));
    if (r.roleCredit && Object.keys(r.roleCredit).length) {
      const allowed = METRIC_ROLES[r.metric];
      if (!allowed) problems.push(`${where}: credit by role does not apply to ${r.metric.toLowerCase().replace(/_/g, ' ')}.`);
      else {
        const bad = Object.keys(r.roleCredit).filter((k) => !allowed.includes(k));
        if (bad.length) problems.push(`${where}: no role called ${bad.join(', ')} here.`);
      }
    }
    if (r.bonusMode && !r.bonusGroup) problems.push(`${where}: name the bonus group the rule belongs to.`);
    if (r.bonusGroup && !r.bonusMode) problems.push(`${where}: say whether the bonus group is exclusive or cumulative.`);
  }
  // Rules in one group must agree on how it works
  const modes = new Map<string, string>();
  for (const r of p.rules.filter((x) => x.bonusGroup && x.bonusMode)) {
    const k = `${r.categoryKey}|${r.bonusGroup}`;
    if (modes.has(k) && modes.get(k) !== r.bonusMode) problems.push(`Bonus group "${r.bonusGroup}" is exclusive for some rules and cumulative for others.`);
    modes.set(k, r.bonusMode!);
  }
  for (const t of p.targets) if (t.categoryKey && !cats.has(t.categoryKey)) problems.push(`Target "${t.label}" is for category "${t.categoryKey}", which the policy does not have.`);
  if (problems.length) throw new AppError(problems.slice(0, 15).join(' '), 400, 'POLICY_INVALID');
}

type PolicyDoc = IAppraisalPolicy & { _id: Types.ObjectId };

class AppraisalPolicyService {
  private event(user: Actor, action: IPolicyEvent['action'], comment?: string): IPolicyEvent {
    return { at: new Date(), by: new Types.ObjectId(user.id), byName: user.name, role: user.role, action, comment };
  }

  private mustEdit(user: Actor) {
    if (!EDITORS.includes(user.role)) throw AppError.forbidden('Only the administrator, HODs, Deans and the Principal can work on appraisal policies.');
  }

  private async load(id: string) {
    const p = await AppraisalPolicy.findById(id);
    if (!p) throw AppError.notFound('Appraisal policy not found.');
    return p;
  }

  async options() {
    return { metrics: METRICS, measures: METRIC_MEASURES, modes: SCORING_MODES, schemes: POLICY_SCHEMES, rounding: ROUNDING_MODES, ...(await filterOptionsWithPartners()), metricFilters: METRIC_FILTERS, metricRoles: METRIC_ROLES, citationSources: CITATION_SOURCES };
  }

  async list(user: Actor) {
    const filter: Record<string, unknown> = EDITORS.includes(user.role) ? {} : { status: { $in: ['APPROVED', 'SUPERSEDED'] } };
    const rows = await AppraisalPolicy.find(filter as never).select('-rules -targets -categories').sort({ lineageId: 1, version: -1 }).lean();
    return { items: rows, canEdit: EDITORS.includes(user.role), canApprove: user.role === ROLES.PRINCIPAL };
  }

  async get(id: string, user: Actor) {
    const p = await AppraisalPolicy.findById(id).populate('createdBy recommendedBy approvedBy', 'name role').lean();
    if (!p || (!EDITORS.includes(user.role) && !['APPROVED', 'SUPERSEDED'].includes(p.status))) throw AppError.notFound('Appraisal policy not found.');
    const versions = await AppraisalPolicy.find({ lineageId: p.lineageId }).select('version status effectiveFrom effectiveTo approvedAt').sort({ version: -1 }).lean();
    const canEdit = EDITORS.includes(user.role);
    return {
      policy: p,
      versions: canEdit ? versions : versions.filter((v) => ['APPROVED', 'SUPERSEDED'].includes(v.status)),
      access: {
        canEdit: canEdit && p.status === 'DRAFT',
        canRecommend: canEdit && p.status === 'DRAFT',
        canApprove: user.role === ROLES.PRINCIPAL && p.status === 'RECOMMENDED' && String((p.recommendedBy as { _id?: unknown })?._id ?? p.recommendedBy) !== user.id,
        canReturn: user.role === ROLES.PRINCIPAL && p.status === 'RECOMMENDED',
        canRevise: canEdit && ['APPROVED', 'SUPERSEDED'].includes(p.status),
        canDelete: p.status === 'DRAFT' && (String((p.createdBy as { _id?: unknown })?._id ?? p.createdBy) === user.id || user.role === ROLES.ADMIN),
      },
    };
  }

  async create(input: PolicyInput, user: Actor, req?: Request) {
    this.mustEdit(user);
    checkPolicy(input);
    const lineageId = new Types.ObjectId();
    const p = await AppraisalPolicy.create({ ...input, lineageId, version: 1, status: 'DRAFT', createdBy: user.id, history: [this.event(user, 'CREATED')] });
    await recordAudit({ userId: user.id, action: 'APPRAISAL_POLICY_CREATED', module: 'APPRAISAL', resource: 'AppraisalPolicy', resourceId: String(p._id), details: { name: p.name, version: 1, rules: p.rules.length }, req });
    return p.toObject();
  }

  async update(id: string, input: PolicyInput, user: Actor, req?: Request) {
    this.mustEdit(user);
    const p = await this.load(id);
    if (p.status !== 'DRAFT') throw new AppError(p.status === 'RECOMMENDED' ? 'This version is with the Principal. Ask for it to be returned before changing it.' : 'Approved policies cannot be changed. Start a new version instead.', 409, 'POLICY_LOCKED');
    checkPolicy(input);
    const before = { rules: p.rules.length, categories: p.categories.length, effectiveFrom: p.effectiveFrom };
    p.set({ ...input, totalCap: input.totalCap ?? undefined });
    p.history.push(this.event(user, 'UPDATED'));
    await p.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_POLICY_UPDATED', module: 'APPRAISAL', resource: 'AppraisalPolicy', resourceId: id, previousState: before, newState: { rules: p.rules.length, categories: p.categories.length, effectiveFrom: p.effectiveFrom }, req });
    return p.toObject();
  }

  /** A new draft version of an approved policy, copied from it */
  async revise(id: string, user: Actor, req?: Request) {
    this.mustEdit(user);
    const src = await this.load(id);
    if (!['APPROVED', 'SUPERSEDED'].includes(src.status)) throw AppError.badRequest('Only an approved version can be revised.');
    const open = await AppraisalPolicy.findOne({ lineageId: src.lineageId, status: { $in: ['DRAFT', 'RECOMMENDED'] } }).select('version').lean();
    if (open) throw new AppError(`Version ${open.version} of this policy is already being worked on.`, 409, 'POLICY_DRAFT_EXISTS');
    const latest = await AppraisalPolicy.findOne({ lineageId: src.lineageId }).sort({ version: -1 }).select('version').lean();
    const o = src.toObject();
    const p = await AppraisalPolicy.create({
      name: o.name,
      scheme: o.scheme,
      description: o.description,
      rounding: o.rounding,
      totalCap: o.totalCap,
      categories: o.categories,
      rules: o.rules,
      targets: o.targets,
      lineageId: src.lineageId,
      version: (latest?.version ?? src.version) + 1,
      status: 'DRAFT',
      effectiveFrom: new Date(),
      createdBy: user.id,
      history: [this.event(user, 'CREATED', `Revision of version ${src.version}`)],
    });
    await recordAudit({ userId: user.id, action: 'APPRAISAL_POLICY_REVISED', module: 'APPRAISAL', resource: 'AppraisalPolicy', resourceId: String(p._id), details: { from: String(src._id), version: p.version }, req });
    return p.toObject();
  }

  async recommend(id: string, comment: string | undefined, user: Actor, req?: Request) {
    this.mustEdit(user);
    const p = await this.load(id);
    if (p.status !== 'DRAFT') throw AppError.badRequest('Only a draft can be recommended.');
    if (!p.rules.length) throw AppError.badRequest('Add at least one rule before recommending the policy.');
    checkPolicy(p.toObject() as unknown as PolicyInput);
    p.status = 'RECOMMENDED';
    p.recommendedBy = new Types.ObjectId(user.id);
    p.history.push(this.event(user, 'RECOMMENDED', comment));
    await p.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_POLICY_RECOMMENDED', module: 'APPRAISAL', resource: 'AppraisalPolicy', resourceId: id, details: { version: p.version, comment }, req });
    return p.toObject();
  }

  async approve(id: string, comment: string | undefined, user: Actor, req?: Request) {
    if (user.role !== ROLES.PRINCIPAL) throw AppError.forbidden('Only the Principal approves appraisal policies.');
    const p = await this.load(id);
    if (p.status !== 'RECOMMENDED') throw AppError.badRequest('Only a recommended version can be approved.');
    if (String(p.recommendedBy) === user.id) throw AppError.forbidden('You recommended this version, so someone else must have recommended it before you can approve it.');
    const current = await AppraisalPolicy.findOne({ lineageId: p.lineageId, status: 'APPROVED' });
    if (current && p.effectiveFrom <= current.effectiveFrom) {
      throw new AppError(`This version must take effect after the current one (${current.effectiveFrom.toISOString().slice(0, 10)}).`, 409, 'POLICY_EFFECTIVE_DATE');
    }
    if (current) {
      current.status = 'SUPERSEDED';
      current.effectiveTo = new Date(p.effectiveFrom.getTime() - 1);
      current.history.push(this.event(user, 'SUPERSEDED', `Replaced by version ${p.version}`));
      await current.save();
    }
    p.status = 'APPROVED';
    p.approvedBy = new Types.ObjectId(user.id);
    p.approvedAt = new Date();
    p.history.push(this.event(user, 'APPROVED', comment));
    await p.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_POLICY_APPROVED', module: 'APPRAISAL', resource: 'AppraisalPolicy', resourceId: id, details: { version: p.version, effectiveFrom: p.effectiveFrom, supersedes: current ? String(current._id) : undefined, comment }, req });
    return p.toObject();
  }

  async returnToDraft(id: string, comment: string, user: Actor, req?: Request) {
    if (user.role !== ROLES.PRINCIPAL) throw AppError.forbidden('Only the Principal returns recommended policies.');
    if (!comment?.trim()) throw AppError.badRequest('Say what needs to change.');
    const p = await this.load(id);
    if (p.status !== 'RECOMMENDED') throw AppError.badRequest('Only a recommended version can be returned.');
    p.status = 'DRAFT';
    p.recommendedBy = undefined;
    p.history.push(this.event(user, 'RETURNED', comment));
    await p.save();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_POLICY_RETURNED', module: 'APPRAISAL', resource: 'AppraisalPolicy', resourceId: id, details: { comment }, req });
    return p.toObject();
  }

  async remove(id: string, user: Actor, req?: Request) {
    const p = await this.load(id);
    if (p.status !== 'DRAFT') throw AppError.badRequest('Only drafts can be deleted.');
    if (String(p.createdBy) !== user.id && user.role !== ROLES.ADMIN) throw AppError.forbidden('Only the person who started this draft, or the administrator, can delete it.');
    await p.deleteOne();
    await recordAudit({ userId: user.id, action: 'APPRAISAL_POLICY_DELETED', module: 'APPRAISAL', resource: 'AppraisalPolicy', resourceId: id, details: { name: p.name, version: p.version }, req });
  }

  /** The version of a policy in effect for an academic year: the newest approved one effective by the year's end */
  async inEffect(academicYear: string, lineageId?: string): Promise<PolicyDoc | null> {
    const { start, end } = academicYearRange(academicYear);
    const filter: Record<string, unknown> = {
      status: { $in: ['APPROVED', 'SUPERSEDED'] },
      effectiveFrom: { $lte: end },
      $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gte: start } }],
    };
    if (lineageId) filter.lineageId = new Types.ObjectId(lineageId);
    const rows = (await AppraisalPolicy.find(filter).sort({ effectiveFrom: -1, version: -1 }).lean()) as PolicyDoc[];
    if (lineageId) return rows[0] ?? null;
    // Without a choice: the policy approved most recently among those in effect
    const perLineage = new Map<string, PolicyDoc>();
    for (const r of rows) if (!perLineage.has(String(r.lineageId))) perLineage.set(String(r.lineageId), r);
    return [...perLineage.values()].sort((a, b) => +new Date(b.approvedAt ?? 0) - +new Date(a.approvedAt ?? 0))[0] ?? null;
  }

  /** Every policy with a version in effect for the year, for the policy picker */
  async available(academicYear: string) {
    const { start, end } = academicYearRange(academicYear);
    const rows = await AppraisalPolicy.find({
      status: { $in: ['APPROVED', 'SUPERSEDED'] },
      effectiveFrom: { $lte: end },
      $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gte: start } }],
    })
      .select('name scheme lineageId version effectiveFrom approvedAt')
      .sort({ effectiveFrom: -1, version: -1 })
      .lean();
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(String(r.lineageId)) && seen.add(String(r.lineageId)));
  }
}

export const appraisalPolicyService = new AppraisalPolicyService();
