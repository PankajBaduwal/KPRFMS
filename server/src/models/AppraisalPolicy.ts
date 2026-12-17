import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import './User.js';

/**
 * An institution's own appraisal scheme (FPI, PBAS, API or anything else): categories, the rules
 * that turn verified records into marks, and targets. There are no built-in marks; every number
 * comes from the institution. A policy is drafted (Admin, HOD, Dean), recommended, and approved by
 * the Principal. An approved version is never edited: a change is a new version with its own
 * effective date, so past appraisals keep the rules they were scored under.
 */

export const POLICY_SCHEMES = ['FPI', 'PBAS', 'API', 'OTHER'] as const;
export const POLICY_STATUSES = ['DRAFT', 'RECOMMENDED', 'APPROVED', 'SUPERSEDED'] as const;
export type PolicyStatus = (typeof POLICY_STATUSES)[number];

/** Where a rule's number comes from */
export const METRICS = [
  'PUBLICATIONS',
  'CITATIONS',
  'H_INDEX',
  'PATENTS',
  'COPYRIGHTS',
  'PROJECTS',
  'CONSULTANCY',
  'ACTIVITIES',
  'COMMITTEES',
  'COURSES',
  'ACHIEVEMENTS',
  'PHD_SUPERVISION',
  'STUDENT_PROJECTS',
  'PROTOTYPES',
  'STUDENT_FEEDBACK',
  /** Entries in activity forms the institution designed itself */
  'CUSTOM_ACTIVITIES',
  /** Institutional contributions; work that is part of a scored committee record is not scored again */
  'CONTRIBUTIONS',
] as const;
/** Measures each metric can be counted by */
export const METRIC_MEASURES: Record<Metric, Measure[]> = {
  PUBLICATIONS: ['COUNT'],
  CITATIONS: ['VALUE'],
  H_INDEX: ['VALUE'],
  PATENTS: ['COUNT'],
  COPYRIGHTS: ['COUNT'],
  PROJECTS: ['COUNT', 'AMOUNT'],
  CONSULTANCY: ['COUNT', 'AMOUNT'],
  ACTIVITIES: ['COUNT', 'HOURS'],
  COMMITTEES: ['COUNT'],
  COURSES: ['COUNT', 'HOURS'],
  ACHIEVEMENTS: ['COUNT'],
  PHD_SUPERVISION: ['COUNT'],
  STUDENT_PROJECTS: ['COUNT'],
  PROTOTYPES: ['COUNT'],
  STUDENT_FEEDBACK: ['VALUE'],
  CUSTOM_ACTIVITIES: ['COUNT', 'AMOUNT', 'HOURS'],
  CONTRIBUTIONS: ['COUNT'],
};
export type Metric = (typeof METRICS)[number];
/** COUNT: how many records; AMOUNT: rupees; HOURS: contact hours; VALUE: one figure (citations, feedback %) */
export const MEASURES = ['COUNT', 'AMOUNT', 'HOURS', 'VALUE'] as const;
export type Measure = (typeof MEASURES)[number];
export const SCORING_MODES = ['FIXED', 'PROPORTIONAL', 'INCREMENTAL', 'SLAB'] as const;
export type ScoringMode = (typeof SCORING_MODES)[number];
export const ROUNDING_MODES = ['ROUND', 'FLOOR', 'CEIL'] as const;
export const AUTHOR_ROLES = ['FIRST_AUTHOR', 'SECOND_AUTHOR', 'CORRESPONDING_AUTHOR', 'CO_AUTHOR'] as const;

export interface IRuleFilter {
  publicationTypes?: string[];
  indexing?: string[];
  quartiles?: string[];
  activityTypes?: string[];
  participationRoles?: string[];
  levels?: string[];
  patentStatuses?: string[];
  committeeRoles?: string[];
  achievementCategories?: string[];
  grantCategories?: string[];
  /** PI or CO_PI */
  projectRoles?: string[];
  courseKinds?: string[];
  citationSource?: string;
  /** ACTIVE or AWARDED */
  phdStatus?: string[];
  feedbackComponents?: string[];
  /** Publications: collaboration tags on the shared record (bonus for international or industry work) */
  collaborationTags?: string[];
  /** Projects: funding statuses that count (default: sanctioned, ongoing, completed) */
  fundingStatuses?: string[];
  prototypeStages?: string[];
  /** Custom activities: which of the institution's activity forms count */
  activityForms?: string[];
  contributionCategories?: string[];
  contributionRoles?: string[];
}

export interface IScoring {
  mode: ScoringMode;
  /** FIXED: the least needed for the marks; INCREMENTAL: where the base marks start */
  threshold?: number;
  baseMarks?: number;
  /** Marks for each unitSize above the threshold (INCREMENTAL) or in all (PROPORTIONAL) */
  perUnit?: number;
  unitSize?: number;
  /** INCREMENTAL below the threshold: nothing, or a share of the base marks */
  belowThreshold?: 'ZERO' | 'PROPORTIONAL';
  slabs?: Array<{ from: number; to?: number; marks: number }>;
  /** Count only whole units (e.g. each full ₹1 lakh) */
  wholeUnits?: boolean;
}

export interface IRule {
  key: string;
  label: string;
  description?: string;
  categoryKey: string;
  metric: Metric;
  measure: Measure;
  filter: IRuleFilter;
  scoring: IScoring;
  /** Share credited by the faculty member's role on the record (1 = full): author position on a paper,
   *  PI or CO_PI on a project, participation role on an activity. Roles not listed get full credit. */
  roleCredit?: Record<string, number>;
  cap?: number;
  /** DEDUCT subtracts the marks (e.g. a shortfall) */
  sign: 'ADD' | 'DEDUCT';
  /** Rules in the same EXCLUSIVE group: only the best counts. CUMULATIVE: all count */
  bonusGroup?: string;
  bonusMode?: 'EXCLUSIVE' | 'CUMULATIVE';
  eligibility?: { designations?: string[]; departmentIds?: Types.ObjectId[]; minExperienceYears?: number; maxExperienceYears?: number };
}

export interface ITarget {
  key: string;
  label: string;
  /** Empty: the total */
  categoryKey?: string;
  minMarks: number;
  scope: { designations?: string[]; departmentIds?: Types.ObjectId[]; minExperienceYears?: number; maxExperienceYears?: number };
}

export interface IPolicyEvent {
  at: Date;
  by: Types.ObjectId;
  byName: string;
  role: string;
  action: 'CREATED' | 'UPDATED' | 'RECOMMENDED' | 'APPROVED' | 'RETURNED' | 'SUPERSEDED';
  comment?: string;
}

export interface IAppraisalPolicy {
  _id: Types.ObjectId;
  name: string;
  scheme: (typeof POLICY_SCHEMES)[number];
  /** All versions of one policy share the id of its first version */
  lineageId: Types.ObjectId;
  version: number;
  status: PolicyStatus;
  effectiveFrom: Date;
  effectiveTo?: Date;
  description?: string;
  changeSummary?: string;
  rounding: { decimals: number; mode: (typeof ROUNDING_MODES)[number] };
  totalCap?: number;
  categories: Array<{ key: string; label: string; cap?: number; order: number }>;
  rules: IRule[];
  targets: ITarget[];
  createdBy: Types.ObjectId;
  recommendedBy?: Types.ObjectId;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  history: IPolicyEvent[];
  createdAt: Date;
  updatedAt: Date;
}

const scope = {
  designations: { type: [String], default: undefined },
  departmentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Department' }], default: undefined },
  minExperienceYears: Number,
  maxExperienceYears: Number,
};

const ruleSchema = new Schema<IRule>(
  {
    key: { type: String, required: true, trim: true, maxlength: 60 },
    label: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 1000 },
    categoryKey: { type: String, required: true },
    metric: { type: String, enum: METRICS, required: true },
    measure: { type: String, enum: MEASURES, required: true },
    filter: { type: Schema.Types.Mixed, default: {} },
    scoring: {
      mode: { type: String, enum: SCORING_MODES, required: true },
      threshold: Number,
      baseMarks: Number,
      perUnit: Number,
      unitSize: Number,
      belowThreshold: { type: String, enum: ['ZERO', 'PROPORTIONAL'] },
      slabs: { type: [{ _id: false, from: Number, to: Number, marks: Number }], default: undefined },
      wholeUnits: Boolean,
    },
    roleCredit: { type: Schema.Types.Mixed },
    cap: Number,
    sign: { type: String, enum: ['ADD', 'DEDUCT'], default: 'ADD' },
    bonusGroup: { type: String, trim: true, maxlength: 60 },
    bonusMode: { type: String, enum: ['EXCLUSIVE', 'CUMULATIVE'] },
    eligibility: scope,
  },
  { _id: false }
);

const policySchema = new Schema<IAppraisalPolicy>(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    scheme: { type: String, enum: POLICY_SCHEMES, default: 'OTHER' },
    lineageId: { type: Schema.Types.ObjectId, required: true, index: true },
    version: { type: Number, required: true, min: 1 },
    status: { type: String, enum: POLICY_STATUSES, default: 'DRAFT', index: true },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: Date,
    description: { type: String, trim: true, maxlength: 3000 },
    changeSummary: { type: String, trim: true, maxlength: 2000 },
    rounding: {
      decimals: { type: Number, min: 0, max: 3, default: 2 },
      mode: { type: String, enum: ROUNDING_MODES, default: 'ROUND' },
    },
    totalCap: Number,
    categories: { type: [{ _id: false, key: String, label: String, cap: Number, order: Number }], default: [] },
    rules: { type: [ruleSchema], default: [] },
    targets: {
      type: [{ _id: false, key: String, label: String, categoryKey: String, minMarks: Number, scope }],
      default: [],
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    recommendedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    history: {
      type: [{ _id: false, at: { type: Date, default: Date.now }, by: { type: Schema.Types.ObjectId, ref: 'User' }, byName: String, role: String, action: String, comment: String }],
      default: [],
    },
  },
  { timestamps: true, collection: 'appraisal_policies' }
);
policySchema.index({ lineageId: 1, version: 1 }, { unique: true });
policySchema.index({ status: 1, effectiveFrom: -1 });

export const AppraisalPolicy = tenantModel<IAppraisalPolicy>('AppraisalPolicy', policySchema);
