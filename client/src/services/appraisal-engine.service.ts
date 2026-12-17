import { apiDelete, apiGet, apiPost, apiPut } from '../api/client';

/**
 * Phase 5: the configurable appraisal engine. Institution-defined policies (approved by the
 * Principal, versioned) and scorecards worked out live from linked, verified records.
 */

const qs = (o: Record<string, string | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '');
  return p.length ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

export type Metric =
  | 'PUBLICATIONS'
  | 'CITATIONS'
  | 'H_INDEX'
  | 'PATENTS'
  | 'COPYRIGHTS'
  | 'PROJECTS'
  | 'CONSULTANCY'
  | 'ACTIVITIES'
  | 'COMMITTEES'
  | 'COURSES'
  | 'ACHIEVEMENTS'
  | 'PHD_SUPERVISION'
  | 'STUDENT_PROJECTS'
  | 'PROTOTYPES'
  | 'STUDENT_FEEDBACK'
  | 'CUSTOM_ACTIVITIES'
  | 'CONTRIBUTIONS';
export type Measure = 'COUNT' | 'AMOUNT' | 'HOURS' | 'VALUE';
export type ScoringMode = 'FIXED' | 'PROPORTIONAL' | 'INCREMENTAL' | 'SLAB';
export type PolicyStatus = 'DRAFT' | 'RECOMMENDED' | 'APPROVED' | 'SUPERSEDED';

export const METRIC_LABELS: Record<Metric, string> = {
  PUBLICATIONS: 'Publications',
  CITATIONS: 'Citations',
  H_INDEX: 'h-index',
  PATENTS: 'Patents',
  COPYRIGHTS: 'Copyrights',
  PROJECTS: 'Funded projects',
  CONSULTANCY: 'Consultancy',
  ACTIVITIES: 'Events & programmes',
  COMMITTEES: 'Committee service',
  COURSES: 'Courses & certifications',
  ACHIEVEMENTS: 'Awards & achievements',
  PHD_SUPERVISION: 'PhD supervision',
  STUDENT_PROJECTS: 'Student projects guided',
  PROTOTYPES: 'Prototypes',
  STUDENT_FEEDBACK: 'Student feedback',
  CUSTOM_ACTIVITIES: 'Other activities (institution forms)',
  CONTRIBUTIONS: 'Institutional contributions',
};
export const MEASURE_LABELS: Record<Measure, string> = { COUNT: 'Number of records', AMOUNT: 'Amount (₹)', HOURS: 'Hours', VALUE: 'The figure itself' };
export const MODE_LABELS: Record<ScoringMode, string> = {
  FIXED: 'Fixed marks once a threshold is reached',
  PROPORTIONAL: 'Marks per unit',
  INCREMENTAL: 'Base marks at a threshold, then per further unit',
  SLAB: 'Slabs (ranges)',
};
export const POLICY_STATUS_LABELS: Record<PolicyStatus, string> = { DRAFT: 'Draft', RECOMMENDED: 'With the Principal', APPROVED: 'Approved (in force)', SUPERSEDED: 'Superseded' };
export const FILTER_LABELS: Record<string, string> = {
  publicationTypes: 'Publication types',
  indexing: 'Indexing',
  quartiles: 'Quartiles',
  collaborationTags: 'Collaboration',
  activityTypes: 'Event types',
  participationRoles: 'Roles at the event',
  levels: 'Levels',
  patentStatuses: 'Patent stages',
  committeeRoles: 'Committee roles',
  achievementCategories: 'Achievement categories',
  grantCategories: 'Grant categories',
  projectRoles: 'Role on the project',
  fundingStatuses: 'Funding statuses',
  courseKinds: 'Kind',
  phdStatus: 'Scholars',
  prototypeStages: 'Prototype stages',
  feedbackComponents: 'Feedback components',
  citationSource: 'Citation database',
  fundingClasses: 'Funding',
  partnerTypes: 'Partner institution types',
  qsBands: 'Partner QS rank (latest edition)',
  partnerCountries: 'Partner countries',
  partnerIds: 'Partner institutions',
  activityForms: 'Activity forms',
  contributionCategories: 'Kinds of contribution',
  contributionRoles: 'Roles in the contribution',
};

/** Filters with many values, drawn in a scrolling box */
export const LONG_FILTERS = new Set(['partnerIds', 'partnerCountries', 'partnerTypes', 'activityForms']);

const regionNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

/** Label for one filter value: partner names come from the server, countries from their codes */
export function filterValueLabel(k: string, v: string, labels?: Record<string, Record<string, string>>) {
  const named = labels?.[k]?.[v];
  if (named) return named;
  if (k === 'partnerCountries') {
    try {
      return regionNames?.of(v) ?? v;
    } catch {
      return v;
    }
  }
  return human(v);
}

export interface Scope {
  designations?: string[];
  departmentIds?: string[];
  minExperienceYears?: number;
  maxExperienceYears?: number;
}
export interface Scoring {
  mode: ScoringMode;
  threshold?: number;
  baseMarks?: number;
  perUnit?: number;
  unitSize?: number;
  belowThreshold?: 'ZERO' | 'PROPORTIONAL';
  slabs?: Array<{ from: number; to?: number; marks: number }>;
  wholeUnits?: boolean;
}
export interface PolicyRule {
  key: string;
  label: string;
  description?: string;
  categoryKey: string;
  metric: Metric;
  measure: Measure;
  filter: Record<string, string[] | string | undefined>;
  scoring: Scoring;
  roleCredit?: Record<string, number>;
  cap?: number;
  sign: 'ADD' | 'DEDUCT';
  bonusGroup?: string;
  bonusMode?: 'EXCLUSIVE' | 'CUMULATIVE';
  eligibility?: Scope;
}
export interface PolicyCategory {
  key: string;
  label: string;
  cap?: number;
  order?: number;
}
export interface PolicyTarget {
  key: string;
  label: string;
  categoryKey?: string;
  minMarks: number;
  scope: Scope;
}
export interface PolicyInput {
  name: string;
  scheme: 'FPI' | 'PBAS' | 'API' | 'OTHER';
  effectiveFrom: string;
  description?: string;
  changeSummary?: string;
  rounding: { decimals: number; mode: 'ROUND' | 'FLOOR' | 'CEIL' };
  totalCap?: number;
  categories: PolicyCategory[];
  rules: PolicyRule[];
  targets: PolicyTarget[];
}
type Person = { _id: string; name: string; role: string } | string | undefined;
export interface AppraisalPolicy extends PolicyInput {
  _id: string;
  lineageId: string;
  version: number;
  status: PolicyStatus;
  effectiveTo?: string;
  createdBy?: Person;
  recommendedBy?: Person;
  approvedBy?: Person;
  approvedAt?: string;
  history: Array<{ at: string; byName: string; role: string; action: string; comment?: string }>;
  createdAt: string;
  updatedAt: string;
}
export interface PolicyDetail {
  policy: AppraisalPolicy;
  versions: Array<{ _id: string; version: number; status: PolicyStatus; effectiveFrom: string; effectiveTo?: string; approvedAt?: string }>;
  access: { canEdit: boolean; canRecommend: boolean; canApprove: boolean; canReturn: boolean; canRevise: boolean; canDelete: boolean };
}
export interface PolicyOptions {
  metrics: Metric[];
  measures: Record<Metric, Measure[]>;
  modes: ScoringMode[];
  schemes: string[];
  rounding: string[];
  filters: Record<string, string[]>;
  filterValueLabels?: Record<string, Record<string, string>>;
  metricFilters: Record<Metric, string[]>;
  metricRoles: Partial<Record<Metric, string[]>>;
  citationSources: string[];
}

export interface ItemSide {
  value: number;
  marks: number;
  counted: boolean;
  records: number;
}
export interface ResultItem {
  ruleKey: string;
  label: string;
  categoryKey: string;
  metric: Metric;
  measure: Measure;
  formula: string;
  eligible: boolean;
  note?: string;
  verified: ItemSide;
  provisional: ItemSide;
  pending: number;
  sources: Array<{ type: string; id: string; title: string; date?: string; verified: boolean; status: string; role?: string; amount?: number; hours?: number; value?: number; credit: number }>;
}
export interface ResultCategory {
  key: string;
  label: string;
  cap?: number;
  verified: number;
  provisional: number;
  adjustments: number;
  final: number;
}
export interface ScoreResult {
  items: ResultItem[];
  categories: ResultCategory[];
  totals: { verified: number; provisional: number; adjustments: number; final: number; cap?: number };
  targets: Array<{ key: string; label: string; categoryKey?: string; minMarks: number; achieved: number; provisional: number; remaining: number; met: boolean }>;
  pendingRecords: number;
}
export type Snapshot = ScoreResult & { computedAt: string; policyId: string; policyName: string; policyVersion: number };
export type ScorecardStatus = 'SUBMITTED' | 'RETURNED' | 'REVIEWED' | 'SIGNED_OFF' | 'APPEALED';
export const SCORECARD_STATUS_LABELS: Record<string, string> = {
  NOT_SUBMITTED: 'Not submitted',
  SUBMITTED: 'Submitted',
  RETURNED: 'Returned for correction',
  REVIEWED: 'Reviewed',
  SIGNED_OFF: 'Signed off',
  APPEALED: 'Under appeal',
};
export interface Scorecard {
  _id: string;
  facultyId: string;
  facultyName: string;
  academicYear: string;
  lineageId: string;
  policyId: string;
  policyVersion: number;
  status: ScorecardStatus;
  selfRemarks?: string;
  submitted?: Snapshot;
  submittedAt?: string;
  final?: Snapshot;
  signedOffByName?: string;
  signedOffAt?: string;
  adjustments: Array<{ _id: string; categoryKey: string; ruleKey?: string; delta: number; reason: string; by: string; byName: string; role: string; at: string }>;
  comments: Array<{ byName: string; role: string; at: string; text: string }>;
  appeals: Array<{ _id: string; reason: string; raisedAt: string; status: 'OPEN' | 'UPHELD' | 'DISMISSED'; decidedByName?: string; decidedAt?: string; decision?: string }>;
  history: Array<{ at: string; byName: string; role: string; action: string; comment?: string; total?: number }>;
}
export interface AvailablePolicy {
  _id: string;
  name: string;
  scheme: string;
  lineageId: string;
  version: number;
  effectiveFrom: string;
}
export interface ScorecardView {
  faculty: { _id: string; name: string; employeeId?: string; designation?: string };
  academicYear: string;
  available: AvailablePolicy[];
  policy: { _id: string; name: string; scheme: string; version: number; lineageId: string; effectiveFrom: string; status: PolicyStatus; categories: PolicyCategory[] } | null;
  live: ScoreResult | null;
  scorecard: Scorecard | null;
  access: Partial<{ isOwner: boolean; canSubmit: boolean; canReview: boolean; canAdjust: boolean; canSignOff: boolean; canAppeal: boolean; canDecideAppeal: boolean; canComment: boolean }>;
}
export interface ScorecardRow {
  facultyId: string;
  name: string;
  employeeId?: string;
  designation?: string;
  department?: { name?: string; code?: string };
  scorecardId?: string;
  status: string;
  totals?: ScoreResult['totals'];
  submittedAt?: string;
  signedOffAt?: string;
}

export const policyService = {
  list: async () => (await apiGet<{ items: AppraisalPolicy[]; canEdit: boolean; canApprove: boolean }>('/appraisal-policies')).data,
  options: async () => (await apiGet<PolicyOptions>('/appraisal-policies/options')).data,
  get: async (id: string) => (await apiGet<PolicyDetail>(`/appraisal-policies/${id}`)).data,
  create: async (p: PolicyInput) => (await apiPost<AppraisalPolicy>('/appraisal-policies', p)).data,
  update: async (id: string, p: PolicyInput) => (await apiPut<AppraisalPolicy>(`/appraisal-policies/${id}`, p)).data,
  revise: async (id: string) => (await apiPost<AppraisalPolicy>(`/appraisal-policies/${id}/revise`, {})).data,
  recommend: async (id: string, comment?: string) => (await apiPost<AppraisalPolicy>(`/appraisal-policies/${id}/recommend`, { comment })).data,
  approve: async (id: string, comment?: string) => (await apiPost<AppraisalPolicy>(`/appraisal-policies/${id}/approve`, { comment })).data,
  returnToDraft: async (id: string, comment: string) => (await apiPost<AppraisalPolicy>(`/appraisal-policies/${id}/return`, { comment })).data,
  remove: async (id: string) => (await apiDelete<null>(`/appraisal-policies/${id}`)).data,
  preview: async (id: string, facultyId: string, academicYear: string) => (await apiPost<{ faculty: ScorecardView['faculty']; academicYear: string; result: ScoreResult }>(`/appraisal-policies/${id}/preview`, { facultyId, academicYear })).data,
};

export const scorecardService = {
  mine: async (academicYear: string, lineageId?: string) => (await apiGet<ScorecardView>(`/scorecards/mine${qs({ academicYear, lineageId })}`)).data,
  forFaculty: async (facultyId: string, academicYear: string, lineageId?: string) => (await apiGet<ScorecardView>(`/scorecards/faculty/${facultyId}${qs({ academicYear, lineageId })}`)).data,
  list: async (q: { academicYear: string; lineageId?: string; departmentId?: string; status?: string }) => (await apiGet<{ policy: { _id: string; name: string; version: number; lineageId: string } | null; items: ScorecardRow[]; counts: Record<string, number> }>(`/scorecards${qs(q)}`)).data,
  submit: async (academicYear: string, lineageId: string | undefined, remarks?: string) => (await apiPost<Scorecard>('/scorecards/mine/submit', { academicYear, lineageId, remarks })).data,
  review: async (id: string, action: 'RECOMMEND' | 'RETURN', comment?: string) => (await apiPost<Scorecard>(`/scorecards/${id}/review`, { action, comment })).data,
  comment: async (id: string, text: string) => (await apiPost<Scorecard>(`/scorecards/${id}/comments`, { text })).data,
  adjust: async (id: string, a: { categoryKey: string; ruleKey?: string; delta: number; reason: string }) => (await apiPost<Scorecard>(`/scorecards/${id}/adjustments`, a)).data,
  withdrawAdjustment: async (id: string, adjustmentId: string) => (await apiDelete<Scorecard>(`/scorecards/${id}/adjustments/${adjustmentId}`)).data,
  signOff: async (id: string, comment?: string) => (await apiPost<Scorecard>(`/scorecards/${id}/sign-off`, { comment })).data,
  appeal: async (id: string, reason: string) => (await apiPost<Scorecard>(`/scorecards/${id}/appeal`, { reason })).data,
  decideAppeal: async (id: string, decision: 'UPHOLD' | 'DISMISS', comment: string) => (await apiPost<Scorecard>(`/scorecards/${id}/appeal/decision`, { decision, comment })).data,
};

/** Human label for an enum value: FIRST_AUTHOR → First author */
export const human = (v: string) => {
  const ACRONYMS: Record<string, string> = { PI: 'PI', CO_PI: 'Co-PI', SCOPUS: 'Scopus', SCI: 'SCI', SCIE: 'SCIE', PUBMED: 'PubMed', AHCI: 'AHCI', ESCI: 'ESCI', DBLP: 'DBLP', ATTENDED: 'Attended', RESOURCE_PERSON: 'Resource person', IQAC: 'IQAC', SSCI: 'SSCI', UGC_CARE: 'UGC-CARE', IEEE_XPLORE: 'IEEE Xplore', FDP: 'FDP', STTP: 'STTP', WOS: 'Web of Science', NA: 'Not ranked', TOP_50: 'Top 50', TOP_100: 'Top 100', TOP_200: 'Top 200', TOP_500: 'Top 500', TOP_1000: 'Top 1000', UNRANKED: 'Unranked partner', FUNDED: 'Funded (any grant)', SEED_FUNDED: 'Seed-funded', SPONSORED_FUNDED: 'Sponsor-funded', NOT_FUNDED: 'Not linked to a funded grant', IIT: 'IIT', NIT: 'NIT', IISC: 'IISc', IISER: 'IISER', IIIT: 'IIIT', IIM: 'IIM', CSIR: 'CSIR', DRDO: 'DRDO', ISRO: 'ISRO' };
  if (ACRONYMS[v]) return ACRONYMS[v];
  if (/^Q[1-4]$/.test(v)) return v;
  const s = v.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const fmt = (n: number | undefined | null, dp = 2) => (n == null ? '—' : Number(n.toFixed(dp)).toLocaleString('en-IN'));
