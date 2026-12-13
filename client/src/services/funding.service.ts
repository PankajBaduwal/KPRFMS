import { apiDelete, apiGet, apiPost, apiPut } from '../api/client';
import type { LinkedPersonRecord } from '../types/ipr';

/**
 * Phase 3: funding and innovation. Seed grants and sponsored projects with instalments,
 * milestones and grant expenditure; consultancy payments received; prototypes; research details
 * of student projects; and links from each grant or project to the outcomes it produced.
 */

export const formatINR = (n: number | undefined | null) => `₹${Number(n ?? 0).toLocaleString('en-IN')}`;
const qs = (o: Record<string, string | number | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '');
  return p.length ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

// ---------------- Outcome links ----------------
export type LinkSourceKind = 'PROJECT' | 'CONSULTANCY' | 'PROTOTYPE' | 'STUDENT_PROJECT';
export type LinkOutcomeKind = 'PUBLICATION' | 'PATENT' | 'COPYRIGHT' | 'PROTOTYPE' | 'STUDENT_PROJECT' | 'ACHIEVEMENT';
export type LinkKind = LinkSourceKind | LinkOutcomeKind;
export const OUTCOME_KINDS: LinkOutcomeKind[] = ['PUBLICATION', 'PATENT', 'COPYRIGHT', 'PROTOTYPE', 'STUDENT_PROJECT', 'ACHIEVEMENT'];
export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  PROJECT: 'Research project / grant',
  CONSULTANCY: 'Consultancy',
  PROTOTYPE: 'Prototype',
  STUDENT_PROJECT: 'Student project',
  PUBLICATION: 'Publication',
  PATENT: 'Patent',
  COPYRIGHT: 'Copyright',
  ACHIEVEMENT: 'Award / recognition',
};
export const LINK_KIND_ICONS: Record<LinkKind, string> = {
  PROJECT: 'bi-cash-coin',
  CONSULTANCY: 'bi-briefcase',
  PROTOTYPE: 'bi-cpu',
  STUDENT_PROJECT: 'bi-people',
  PUBLICATION: 'bi-journal-text',
  PATENT: 'bi-lightbulb',
  COPYRIGHT: 'bi-c-circle',
  ACHIEVEMENT: 'bi-trophy',
};

export interface LinkedBrief {
  kind: LinkKind;
  kindLabel: string;
  id: string;
  title: string;
  subtitle?: string;
  verified: boolean;
  status?: string;
  path: string;
}
export interface LinkedItem extends LinkedBrief {
  linkId: string;
  note?: string;
  linkedBy?: string;
  linkedAt?: string;
}
export interface RecordLinks {
  record: LinkedBrief;
  canEdit: boolean;
  outcomes: LinkedItem[];
  sources: LinkedItem[];
  summary: { byKind: Record<string, { total: number; verified: number }>; total: number };
}

// ---------------- Grants ----------------
export type GrantCategory = 'SPONSORED' | 'SEED';
export const GRANT_CATEGORY_LABELS: Record<GrantCategory, string> = { SPONSORED: 'Sponsored project', SEED: 'Internal seed grant' };
export const EXPENDITURE_HEADS = ['EQUIPMENT', 'CONSUMABLES', 'MANPOWER', 'TRAVEL', 'CONTINGENCY', 'OVERHEAD', 'OTHER'] as const;
export type ExpenditureHead = (typeof EXPENDITURE_HEADS)[number];
export const EXPENDITURE_HEAD_LABELS: Record<ExpenditureHead, string> = {
  EQUIPMENT: 'Equipment',
  CONSUMABLES: 'Consumables',
  MANPOWER: 'Manpower / fellowships',
  TRAVEL: 'Travel',
  CONTINGENCY: 'Contingency',
  OVERHEAD: 'Overhead',
  OTHER: 'Other',
};
export const MILESTONE_KINDS = ['MILESTONE', 'PROGRESS_REPORT', 'FINAL_REPORT', 'UTILISATION_CERTIFICATE', 'EXPENDITURE_STATEMENT'] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];
export const MILESTONE_KIND_LABELS: Record<MilestoneKind, string> = {
  MILESTONE: 'Milestone',
  PROGRESS_REPORT: 'Progress / interim report',
  FINAL_REPORT: 'Final completion report',
  UTILISATION_CERTIFICATE: 'Utilisation certificate',
  EXPENDITURE_STATEMENT: 'Expenditure statement',
};

export interface GrantInstalment {
  label: string;
  dueDate?: string;
  amount: number;
  releasedOn?: string;
  releasedAmount?: number;
  reference?: string;
  evidenceUrl?: string;
  state?: 'RELEASED' | 'OVERDUE' | 'EXPECTED';
}
export interface GrantMilestone {
  kind: MilestoneKind;
  title: string;
  dueDate: string;
  completedOn?: string;
  evidenceUrl?: string;
  note?: string;
  state?: 'DONE' | 'OVERDUE' | 'UPCOMING';
}
export interface GrantExpenditure {
  head: ExpenditureHead;
  amount: number;
  asOf: string;
  note?: string;
  evidenceUrl?: string;
}
export interface GrantStudent {
  studentId: string;
  name: string;
  registerNumber: string;
  programCode?: string;
  role?: string;
}
export interface GrantTracking {
  _id: string;
  title: string;
  grantCategory: GrantCategory;
  status: string;
  verificationStatus: string;
  awarded: boolean;
  fundingAgency: string;
  scheme?: string;
  requestedAmount: number;
  sanctionedAmount: number;
  releasedAmount: number;
  utilisedAmount: number;
  balance: number;
  startDate?: string;
  endDate?: string;
  studentTeam: GrantStudent[];
  instalments: GrantInstalment[];
  milestones: GrantMilestone[];
  expenditure: GrantExpenditure[];
  expenditureByHead: Record<string, number>;
  overdue: number;
  canEdit: boolean;
  reviewer: boolean;
}
export interface GrantDeadline {
  projectId: string;
  project: string;
  pi: string;
  department?: string;
  grantCategory: GrantCategory;
  type: MilestoneKind | 'INSTALMENT';
  title: string;
  dueDate: string;
  overdue: boolean;
}
interface CategorySummary {
  proposals: { count: number; requested: number };
  awarded: { count: number; sanctioned: number; released: number; utilised: number };
  rejected: number;
  awardedPendingVerification: number;
  outcomes: Record<string, number>;
  grantsWithOutcomes: number;
}
export interface FundingSummary {
  scope: { academicYear: string | null; departmentId: string | null };
  seed: CategorySummary;
  sponsored: CategorySummary;
  consultancy: { proposals: number; awarded: number; sanctioned: number; received: number };
  notes: string[];
}

export const CONSULTANCY_CLIENT_TYPES = ['INDUSTRY', 'GOVERNMENT', 'ACADEMIC', 'NGO', 'OTHER'] as const;
export interface ConsultancyReceipt {
  date: string;
  amount: number;
  reference?: string;
  evidenceUrl?: string;
}

// ---------------- Prototypes ----------------
export const PROTOTYPE_STAGES = ['CONCEPT', 'DESIGN', 'PROOF_OF_CONCEPT', 'LAB_PROTOTYPE', 'FIELD_TESTED', 'PRODUCT', 'COMMERCIALISED'] as const;
export type PrototypeStage = (typeof PROTOTYPE_STAGES)[number];
export const PROTOTYPE_STAGE_LABELS: Record<PrototypeStage, string> = {
  CONCEPT: 'Concept',
  DESIGN: 'Design',
  PROOF_OF_CONCEPT: 'Proof of concept',
  LAB_PROTOTYPE: 'Lab prototype',
  FIELD_TESTED: 'Field tested',
  PRODUCT: 'Product',
  COMMERCIALISED: 'Commercialised',
};
export const PROTOTYPE_DOC_TYPES = ['TECHNICAL_REPORT', 'DESIGN_DOCUMENT', 'PHOTO', 'VIDEO', 'TEST_REPORT', 'VALIDATION_REPORT', 'DEMONSTRATION', 'AWARD', 'OTHER'] as const;
export type PrototypeDocType = (typeof PROTOTYPE_DOC_TYPES)[number];
export const PROTOTYPE_DOC_LABELS: Record<PrototypeDocType, string> = {
  TECHNICAL_REPORT: 'Technical report',
  DESIGN_DOCUMENT: 'Design document',
  PHOTO: 'Photo',
  VIDEO: 'Video',
  TEST_REPORT: 'Test report',
  VALIDATION_REPORT: 'Validation report',
  DEMONSTRATION: 'Demonstration evidence',
  AWARD: 'Award certificate',
  OTHER: 'Other',
};
export const VERIFICATION_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Awaiting verification',
  VERIFIED: 'Verified',
  RETURNED_FOR_CORRECTION: 'Returned for correction',
  REJECTED: 'Rejected',
};

export interface Prototype {
  _id: string;
  title: string;
  projectCode?: string;
  purpose: string;
  description?: string;
  team: LinkedPersonRecord[];
  teamMix?: string;
  fundingNote?: string;
  stage: PrototypeStage;
  stageHistory: Array<{ stage: PrototypeStage; at: string; byName?: string }>;
  trl?: number;
  trlEvidenceUrl?: string;
  startDate?: string;
  completionDate?: string;
  academicYear: string;
  documents: Array<{ type: PrototypeDocType; title: string; url: string }>;
  demonstrations: Array<{ date: string; event: string; audience?: string; outcome?: string }>;
  awards: Array<{ title: string; awardedBy: string; date: string; evidenceUrl?: string }>;
  verificationStatus: string;
  reviewRemarks?: string;
  departmentId?: { _id: string; code?: string; name?: string } | string;
  facultyId?: { _id: string; name?: string } | string;
  outcomes?: number;
  access?: { canEdit: boolean; canSubmit: boolean; reviewer: boolean };
  updatedAt?: string;
}

// ---------------- Student project research details ----------------
export const STUDENT_PROJECT_CATEGORIES = ['MINI', 'CAPSTONE', 'INNOVATIVE', 'RESEARCH'] as const;
export type StudentProjectCategory = (typeof STUDENT_PROJECT_CATEGORIES)[number];
export const STUDENT_PROJECT_CATEGORY_LABELS: Record<StudentProjectCategory, string> = { MINI: 'Mini project', CAPSTONE: 'Capstone', INNOVATIVE: 'Innovative project', RESEARCH: 'Research project' };
export const EXPO_LEVELS = ['DEPARTMENT', 'INSTITUTION', 'STATE', 'NATIONAL', 'INTERNATIONAL'] as const;
export interface StudentProjectOutcomes {
  category?: StudentProjectCategory;
  objectives?: string;
  endDate?: string | null;
  students?: Array<{ studentId: string; registerNumber: string; name: string; programCode?: string }>;
  progressMeetings?: Array<{ date: string; mode?: 'IN_PERSON' | 'ONLINE'; notes: string; attendees?: string[]; nextSteps?: string }>;
  assessment?: { outcome?: string; grade?: string; score?: number; assessedOn?: string };
  reportUrl?: string;
  evidenceUrls?: string[];
  expos?: Array<{ event: string; date: string; level?: string; result?: string }>;
  awards?: Array<{ title: string; awardedBy: string; date: string; evidenceUrl?: string }>;
}

export const fundingService = {
  // links
  links: (kind: LinkKind, id: string) => apiGet<RecordLinks>(`/research-links/${kind}/${id}`),
  candidates: (kind: LinkKind, q: string) => apiGet<LinkedBrief[]>(`/research-links/candidates${qs({ kind, q })}`),
  link: (body: { sourceKind: LinkSourceKind; sourceId: string; outcomeKind: LinkOutcomeKind; outcomeId: string; note?: string }) => apiPost<{ _id: string }>(`/research-links`, body),
  unlink: (linkId: string) => apiDelete<null>(`/research-links/${linkId}`),

  // grants
  grant: (id: string) => apiGet<GrantTracking>(`/grants/projects/${id}`),
  updateGrant: (id: string, body: Partial<{ grantCategory: GrantCategory; studentTeam: Array<{ studentId: string; role?: string }>; instalments: GrantInstalment[]; milestones: GrantMilestone[]; expenditure: GrantExpenditure[] }>) =>
    apiPut<GrantTracking>(`/grants/projects/${id}`, body),
  deadlines: (within = 30) => apiGet<GrantDeadline[]>(`/grants/deadlines${qs({ within })}`),
  summary: (f: { academicYear?: string; departmentId?: string } = {}) => apiGet<FundingSummary>(`/grants/summary${qs(f)}`),
  updateConsultancy: (id: string, body: Partial<{ scope: string; clientType: string; partnerInstitutionId: string | null; completionReportUrl: string; receipts: ConsultancyReceipt[] }>) =>
    apiPut<Record<string, unknown> & { receivedAmount: number; outstanding: number }>(`/grants/consultancies/${id}`, body),

  // prototypes
  prototypes: (f: { scope?: string; stage?: string; status?: string; academicYear?: string; search?: string } = {}) => apiGet<Prototype[]>(`/prototypes${qs(f)}`),
  prototype: (id: string) => apiGet<Prototype>(`/prototypes/${id}`),
  createPrototype: (body: Record<string, unknown>) => apiPost<Prototype>(`/prototypes`, body),
  updatePrototype: (id: string, body: Record<string, unknown>) => apiPut<Prototype>(`/prototypes/${id}`, body),
  submitPrototype: (id: string) => apiPost<Prototype>(`/prototypes/${id}/submit`, {}),
  deletePrototype: (id: string) => apiDelete<null>(`/prototypes/${id}`),

  // student projects
  updateStudentProject: (id: string, body: Partial<StudentProjectOutcomes> & { studentIds?: string[] }) => apiPut<StudentProjectOutcomes>(`/student-project-outcomes/${id}`, body),
  linkStudents: (id: string) => apiPost<{ linked: number; unmatched: string[] }>(`/student-project-outcomes/${id}/link-students`, {}),
};

/** Date input value (yyyy-mm-dd) from an ISO string */
export const dateInput = (d?: string | null) => (d ? String(d).slice(0, 10) : '');
