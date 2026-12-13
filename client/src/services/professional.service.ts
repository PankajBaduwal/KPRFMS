import { apiClient, apiDelete, apiGet, apiPost, apiPut } from '../api/client';
import type { ActivityLevel, ActivityType } from '../types/activity';

/**
 * Phase 4: professional development and teaching inputs. Organised events kept as one shared
 * record by the coordinator, and student feedback held as aggregate scores on configurable scales.
 */

const qs = (o: Record<string, string | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '');
  return p.length ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

// ---------------- Organised events ----------------
export const TEAM_ROLES = ['COORDINATOR', 'CO_COORDINATOR', 'ORGANISING_SECRETARY', 'MEMBER'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
export const TEAM_ROLE_LABELS: Record<TeamRole, string> = { COORDINATOR: 'Coordinator', CO_COORDINATOR: 'Co-coordinator', ORGANISING_SECRETARY: 'Organising secretary', MEMBER: 'Member' };
export const EXPENSE_HEADS = ['HONORARIUM', 'TRAVEL', 'VENUE', 'FOOD', 'PRINTING', 'MATERIALS', 'OTHER'] as const;
export type ExpenseHead = (typeof EXPENSE_HEADS)[number];
export const EVENT_VERIFICATION_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Awaiting approval',
  VERIFIED: 'Verified',
  RETURNED_FOR_CORRECTION: 'Returned for correction',
  REJECTED: 'Rejected',
};
export const EVENT_STATUS_LABELS: Record<string, string> = { PLANNED: 'Planned', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };

export interface OrganisedEvent {
  _id: string;
  title: string;
  eventType: ActivityType;
  level: ActivityLevel;
  mode: string;
  startDate: string;
  endDate: string;
  hours?: number;
  venue?: string;
  theme?: string;
  description?: string;
  academicYear: string;
  departmentId: string;
  coordinatorName: string;
  facultyId: string;
  approval?: { reference?: string; approvedOn?: string; documentUrl?: string };
  brochureUrl?: string;
  organisingTeam: Array<{ facultyId: string; name: string; role: TeamRole }>;
  resourcePersons: Array<{ kind: 'FACULTY' | 'EXTERNAL'; facultyId?: string; name: string; designation?: string; affiliation?: string; topic?: string; sessionDate?: string }>;
  participantFaculty: Array<{ facultyId: string; name: string }>;
  participation?: { registered?: number; attended?: number; internalFaculty?: number; students?: number; external?: number };
  attendanceUrl?: string;
  photoUrls: string[];
  sponsorships: Array<{ sponsor: string; amount: number; reference?: string }>;
  registrationIncome: number;
  expenditure: Array<{ head: ExpenseHead; amount: number; note?: string }>;
  feedback?: { responses?: number; averageScore?: number; scaleMax?: number; reportUrl?: string };
  finalReportUrl?: string;
  outcomes?: string;
  eventStatus: 'PLANNED' | 'COMPLETED' | 'CANCELLED';
  verificationStatus: string;
  reviewRemarks?: string;
  finance: { sponsorship: number; income: number; spent: number; balance: number };
  access: { canEdit: boolean; canSubmit: boolean; coordinator: boolean; reviewer: boolean };
  department?: { name?: string; code?: string };
}
export interface EventRow {
  _id: string;
  title: string;
  eventType: ActivityType;
  level: ActivityLevel;
  mode: string;
  startDate: string;
  endDate: string;
  department?: { code?: string };
  coordinatorName: string;
  eventStatus: string;
  verificationStatus: string;
  attended?: number;
  resourcePersons: number;
  teamSize: number;
  mine: boolean;
}
export interface EventSummary {
  organised: { events: number; byType: Record<string, number>; byLevel: Record<string, number>; participants: number };
  facultyParticipation: Record<string, { entries: number; faculty: number }>;
  note: string;
}

export const eventService = {
  list: async (f: { scope?: string; status?: string; eventType?: string; academicYear?: string; search?: string }) => (await apiGet<EventRow[]>(`/organised-events${qs(f)}`)).data,
  summary: async (f: { academicYear?: string }) => (await apiGet<EventSummary>(`/organised-events/summary${qs(f)}`)).data,
  get: async (id: string) => (await apiGet<OrganisedEvent>(`/organised-events/${id}`)).data,
  create: async (body: unknown) => (await apiPost<OrganisedEvent>('/organised-events', body)).data,
  update: async (id: string, body: unknown) => (await apiPut<OrganisedEvent>(`/organised-events/${id}`, body)).data,
  submit: async (id: string) => (await apiPost<OrganisedEvent>(`/organised-events/${id}/submit`)).data,
  remove: async (id: string) => apiDelete(`/organised-events/${id}`),
  /** The completion report is HTML; it is fetched with the sign-in token and opened in a new tab */
  openReport: async (id: string) => {
    const res = await apiClient.get(`/organised-events/${id}/report`, { responseType: 'blob' });
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/html' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
};

// ---------------- Student feedback ----------------
export const FEEDBACK_COMPONENTS = ['THEORY', 'LAB', 'OVERALL'] as const;
export type FeedbackComponent = (typeof FEEDBACK_COMPONENTS)[number];
export const COMPONENT_LABELS: Record<FeedbackComponent, string> = { THEORY: 'Theory', LAB: 'Lab', OVERALL: 'Overall (semester)' };
export const FEEDBACK_TERMS = ['ODD', 'EVEN', 'SUMMER'] as const;
export const FEEDBACK_STATUS_LABELS: Record<string, string> = { PENDING_APPROVAL: 'Awaiting approval', APPROVED: 'Approved', REJECTED: 'Rejected' };

export interface FeedbackScale {
  _id: string;
  name: string;
  min: number;
  max: number;
  description?: string;
  status: 'ACTIVE' | 'PROPOSED' | 'RETIRED';
  isDefault: boolean;
  departmentId?: { code?: string; name?: string } | null;
}
export interface FeedbackPolicy {
  componentWeights: Record<FeedbackComponent, number>;
  minResponses: number;
}
export interface FeedbackScore {
  _id: string;
  facultyId: string;
  facultyName: string;
  employeeId: string;
  academicYear: string;
  term: string;
  semesterNumber?: number;
  courseCode: string;
  courseName?: string;
  component: FeedbackComponent;
  scaleName: string;
  scaleMax: number;
  average: number;
  percent: number;
  responseCount: number;
  source: 'MANUAL' | 'EXCEL' | 'ERP';
  sourceRef?: string;
  reportUrl?: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  canApprove?: boolean;
}
interface Combined {
  verifiedPercent: number | null;
  components: Partial<Record<FeedbackComponent, { percent: number; responses: number; scores: number } | null>>;
}
export interface FacultyFeedbackSummary extends Combined {
  facultyId: string;
  facultyName: string;
  employeeId: string;
  bySemester: Array<Combined & { period: string }>;
  byCourse: Array<Combined & { academicYear: string; term: string; courseCode: string; courseName?: string }>;
  notCounted: { pending: number; rejected: number; tooFewResponses: number };
}
export interface ImportResult {
  committed: boolean;
  summary: { total: number; valid: number; errors: number; approvedOnSave: number };
  rows: Array<{ row: number; employeeId: string; facultyName?: string; courseCode: string; component: string; action: 'SAVE' | 'ERROR'; status?: string; errors: string[] }>;
}

export const feedbackService = {
  scales: async () => (await apiGet<FeedbackScale[]>('/student-feedback/scales')).data,
  createScale: async (body: { name: string; min: number; max: number; description?: string }) => (await apiPost<FeedbackScale>('/student-feedback/scales', body)).data,
  decideScale: async (id: string, decision: 'APPROVE' | 'RETIRE') => (await apiPost<FeedbackScale>(`/student-feedback/scales/${id}/decision`, { decision })).data,
  policy: async () => (await apiGet<FeedbackPolicy>('/student-feedback/policy')).data,
  savePolicy: async (body: FeedbackPolicy) => (await apiPut<FeedbackPolicy>('/student-feedback/policy', body)).data,
  list: async (f: { academicYear?: string; term?: string; status?: string; component?: string; facultyId?: string }) => (await apiGet<FeedbackScore[]>(`/student-feedback${qs(f)}`)).data,
  summary: async (f: { academicYear?: string; term?: string; facultyId?: string }) => (await apiGet<{ policy: FeedbackPolicy; faculty: FacultyFeedbackSummary[]; overall: Combined }>(`/student-feedback/summary${qs(f)}`)).data,
  save: async (body: unknown) => (await apiPost<FeedbackScore>('/student-feedback', body)).data,
  decide: async (id: string, decision: 'APPROVE' | 'REJECT', comment?: string) => (await apiPost<FeedbackScore>(`/student-feedback/${id}/decision`, { decision, comment })).data,
  remove: async (id: string) => apiDelete(`/student-feedback/${id}`),
  downloadTemplate: async () => {
    const res = await apiClient.get('/student-feedback/import/template', { responseType: 'blob' });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'student-feedback-template.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  },
  importFile: async (file: File, source: 'EXCEL' | 'ERP', commit: boolean) => {
    const form = new FormData();
    form.append('file', file);
    form.append('source', source);
    const res = await apiClient.post(`/student-feedback/import/${commit ? 'commit' : 'preview'}`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
    return res.data.data as ImportResult;
  },
};
