import { apiClient, apiDelete, apiPost, apiPut } from "../api/client";
import type { ApiSuccessResponse } from "../types";
import type { BadgeVariant } from "../components/Badge";

/** Appointments and service history, institutional contributions, laboratories and centres, and ERP connections */

const apiGet = async <T,>(url: string, config?: { params: Params }) => (await apiClient.get<ApiSuccessResponse<T>>(url, config)).data;

export interface Paged<T> { items: T[]; total: number; page: number; pages: number }
export interface Step { label: string; roles: string[]; done?: { byName: string; at: string; comment?: string } | null; current?: boolean }
export interface Doc { _id: string; title?: string; originalFilename?: string; mimeType?: string; createdAt?: string }
export interface HistoryEvent { action: string; from?: string; to: string; byName: string; role: string; comment?: string; at: string }

export const human = (s?: string) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "");

export const STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  DRAFT: { label: "Draft", variant: "neutral" },
  SUBMITTED: { label: "Submitted", variant: "info" },
  UNDER_REVIEW: { label: "Under review", variant: "info" },
  RETURNED_FOR_CORRECTION: { label: "Needs correction", variant: "warning" },
  APPROVED: { label: "Approved", variant: "success" },
  VERIFIED: { label: "Verified", variant: "success" },
  REJECTED: { label: "Rejected", variant: "danger" },
  CANCELLED: { label: "Cancelled", variant: "danger" },
  SUPERSEDED: { label: "Replaced", variant: "neutral" },
  ARCHIVED: { label: "Archived", variant: "neutral" },
  PROPOSED: { label: "Proposed", variant: "info" },
  ACTIVE: { label: "Active", variant: "success" },
  SUSPENDED: { label: "Suspended", variant: "warning" },
  CLOSED: { label: "Closed", variant: "neutral" },
  DISABLED: { label: "Switched off", variant: "neutral" },
  REVOKED: { label: "Revoked", variant: "danger" },
  RUNNING: { label: "Running", variant: "info" },
  SUCCESS: { label: "Finished", variant: "success" },
  PARTIAL: { label: "Some rows failed", variant: "warning" },
  FAILED: { label: "Failed", variant: "danger" },
};

// ---------------- Service records ----------------
export interface ServicePolicy {
  orderSteps: Step[];
  joiningSteps: Step[];
  contributionSteps: Step[];
  joiningRequired: boolean;
  documentRequired: boolean;
  recordPayLevel: boolean;
  promotionCategories: string[];
  appointmentTypes: string[];
  eventTypes: string[];
}
export interface Classification { _id: string; code: string; name: string; description?: string; isActive: boolean; fullTime: boolean; contractual: boolean; appointmentType?: string; faculty: number }
export interface ServiceOptions {
  kinds: Array<{ code: string; label: string }>;
  joinable: string[];
  settableStatuses: string[];
  policy: ServicePolicy;
  classifications: Classification[];
  designations: string[];
  departments: Array<{ _id: string; code: string; name: string }>;
  canManage: boolean;
  canConfigure: boolean;
}
export interface ServiceRecord {
  _id: string;
  kind: string;
  label: string;
  eventLabel?: string;
  facultyId: string;
  facultyName: string;
  employeeId: string;
  departmentId: string;
  orderNumber?: string;
  orderDate?: string;
  effectiveDate: string;
  appointingAuthority?: string;
  appointmentType?: string;
  classification?: string;
  contractStart?: string;
  contractEnd?: string;
  probationEnd?: string;
  designation?: string;
  previousDesignation?: string;
  newDepartmentId?: string;
  previousDepartmentId?: string;
  promotionCategory?: string;
  payLevel?: string;
  reportingOfficerId?: string;
  reportingOfficerName?: string;
  workLocation?: string;
  newStatus?: string;
  leavesInstitution?: boolean;
  orderId?: string;
  reportNumber?: string;
  remarks?: string;
  overlapReason?: string;
  documentIds: string[];
  status: string;
  version: number;
  source: string;
  createdByName: string;
  waitingFor?: string;
  canDecide: boolean;
  updatedAt: string;
}
export interface ServiceDetail extends ServiceRecord {
  documents: Doc[];
  versions: Array<{ _id: string; version: number; status: string; approvedAt?: string }>;
  order?: { _id: string; kind: string; orderNumber?: string; effectiveDate: string; designation?: string; status: string } | null;
  joining?: { _id: string; status: string; effectiveDate: string } | null;
  departments: Record<string, string>;
  steps: Step[];
  history: HistoryEvent[];
  canEdit: boolean;
  canCancel: boolean;
  canRevise: boolean;
  canJoin: boolean;
}
export interface Timeline {
  faculty: { _id: string; name: string; employeeId: string; designation: string; department?: string; classification?: string };
  employment: { recorded: boolean; status?: string; joiningDate?: string; profileJoiningDate?: string; contractStart?: string; contractEnd?: string; probationEnd?: string; workLocation?: string };
  events: Array<{ _id: string; kind: string; label: string; effectiveDate: string; orderNumber?: string; designation?: string; previousDesignation?: string; department?: string; previousDepartment?: string; classification?: string; status?: string; documents: number; source: string; pendingEffect: boolean; approvedAt?: string; approvedBy?: string }>;
  classifications: Array<{ code: string; name?: string; from: string; to?: string; orderNumber?: string; recordId: string; contractEnd?: string; designation?: string }>;
  pending: Array<{ _id: string; kind: string; label: string; status: string; effectiveDate: string; orderNumber?: string }>;
}
export type Params = Record<string, string | number | undefined>;
const clean = (p: Params) => ({ params: Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== "")) });
const SR = "/service-records";
export const serviceApi = {
  options: async () => (await apiGet<ServiceOptions>(`${SR}/options`)).data,
  people: async (q: string, kind: "faculty" | "officer") => (await apiGet<Person[]>(`${SR}/people`, clean({ q, kind }))).data,
  list: async (p: Params) => (await apiGet<Paged<ServiceRecord>>(SR, clean(p))).data,
  get: async (id: string) => (await apiGet<ServiceDetail>(`${SR}/${id}`)).data,
  timeline: async (facultyId?: string) => (await apiGet<Timeline | null>(`${SR}/timeline${facultyId ? `/${facultyId}` : ""}`)).data,
  create: async (b: object) => (await apiPost<ServiceRecord>(SR, b)).data,
  update: async (id: string, b: object) => (await apiPut<ServiceRecord>(`${SR}/${id}`, b)).data,
  submit: async (id: string) => (await apiPost(`${SR}/${id}/submit`, {})).data,
  decide: async (id: string, action: string, comment?: string) => (await apiPost(`${SR}/${id}/decision`, { action, comment })).data,
  cancel: async (id: string, reason: string) => (await apiPost(`${SR}/${id}/cancel`, { reason })).data,
  correct: async (id: string, reason: string) => (await apiPost<ServiceRecord>(`${SR}/${id}/correct`, { reason })).data,
  savePolicy: async (p: ServicePolicy) => (await apiPut<ServicePolicy>(`${SR}/policy`, p)).data,
  classifications: async () => (await apiGet<Classification[]>(`${SR}/classifications`, clean({ all: "1" }))).data,
  saveClassification: async (b: object) => (await apiPut<Classification[]>(`${SR}/classifications`, b)).data,
  loadStandardClassifications: async () => (await apiPost("/faculty-affiliations/categories/defaults", {})).message,
};

// ---------------- Contributions, laboratories, centres ----------------
export interface Person { _id: string; name: string; employeeId: string; detail?: string }
export interface CategoryField { key: string; label: string; type: "TEXT" | "LONG_TEXT" | "NUMBER" | "DATE" | "SELECT"; options?: string[]; required?: boolean; help?: string }
export interface Category { key: string; label: string; roles: string[]; fields: CategoryField[]; unit?: "LAB" | "CENTRE"; students?: boolean; accreditation?: boolean; note?: string }
export interface ContributionOptions {
  categories: Category[];
  statuses: string[];
  steps: Step[];
  units: Array<{ _id: string; kind: string; name: string }>;
  committees: Array<{ _id: string; title: string; academicYear: string; status: string }>;
  templates: Array<{ _id: string; name: string; framework?: string }>;
  reports: Array<{ _id: string; name: string; academicYear?: string }>;
  canVerify: boolean;
}
export interface Contribution {
  _id: string;
  category: string;
  categoryLabel: string;
  title: string;
  role: string;
  startDate: string;
  endDate?: string;
  academicYear: string;
  facultyName: string;
  participants: Array<{ facultyId: string; name: string; role: string }>;
  unitName?: string;
  unitId?: string;
  status: string;
  version: number;
  activitiesCount: number;
  documentIds: string[];
  reviewComment?: string;
  waitingFor?: string;
  canDecide: boolean;
  mine?: boolean;
}
export interface ContributionDetail extends Contribution {
  description?: string;
  outcomes?: string;
  details: Record<string, string | number>;
  fields: CategoryField[];
  documents: Doc[];
  unit?: { _id: string; kind: string; name: string; status: string } | null;
  committee?: { _id: string; title: string; status: string } | null;
  committeeId?: string;
  template?: { _id: string; name: string } | null;
  report?: { _id: string; name: string } | null;
  accreditationTemplateId?: string;
  reportSnapshotId?: string;
  students: Array<{ _id: string; name: string; number: string }>;
  steps: Step[];
  history: HistoryEvent[];
  verifiedSnapshot?: object | null;
  canEdit: boolean;
  canReopen: boolean;
  canArchive: boolean;
  canDelete: boolean;
}
export interface Unit {
  _id: string;
  kind: "LAB" | "CENTRE";
  name: string;
  centreType?: string;
  departmentId?: string;
  department?: string;
  status: string;
  establishmentDate?: string;
  people: Array<{ name: string; role: string }>;
}
export interface UnitDetail extends Omit<Unit, "people"> {
  purpose?: string;
  objectives?: string;
  approvalOrder?: string;
  fundingSource?: string;
  facilities?: string;
  equipmentReferences: string[];
  collaborations?: string;
  outcomes?: string;
  documents: Doc[];
  documentIds: string[];
  members: Array<{ _id: string; name: string; role: string; from: string; to?: string; responsibilities?: string }>;
  log: Array<{ _id: string; type: string; date: string; title: string; details?: string; reference?: string; byName: string }>;
  history: HistoryEvent[];
  contributions: Array<{ _id: string; title: string; facultyName: string; startDate: string }>;
  createdByName: string;
  canEdit: boolean;
  canAssign: boolean;
  canLog: boolean;
  canDecide: boolean;
  canClose: boolean;
}
export const CENTRE_TYPES = ["RESEARCH", "INNOVATION", "ENTREPRENEURSHIP", "SKILL_DEVELOPMENT", "CENTRE_OF_EXCELLENCE", "INDUSTRY_COLLABORATION", "OTHER"];
export const UNIT_ROLES = ["FOUNDER", "DIRECTOR", "COORDINATOR", "LAB_IN_CHARGE", "CO_IN_CHARGE", "SAFETY_OFFICER", "STOCK_VERIFIER", "TEAM_MEMBER"];
export const UNIT_LOG_TYPES = ["ACTIVITY", "EVENT", "PROJECT", "COLLABORATION", "DEVELOPMENT", "EQUIPMENT", "MAINTENANCE", "SAFETY", "STOCK_VERIFICATION", "UTILISATION", "IMPROVEMENT", "NOTE"];
const CT = "/contributions";
export const contributionApi = {
  options: async () => (await apiGet<ContributionOptions>(`${CT}/options`)).data,
  colleagues: async (q: string) => (await apiGet<Person[]>(`${CT}/colleagues`, clean({ q }))).data,
  student: async (q: string) => (await apiGet<Array<{ _id: string; name: string; number: string }>>(`${CT}/students`, clean({ q }))).data[0],
  list: async (p: Params) => (await apiGet<Paged<Contribution>>(CT, clean(p))).data,
  get: async (id: string) => (await apiGet<ContributionDetail>(`${CT}/${id}`)).data,
  save: async (id: string | undefined, b: object) => (id ? await apiPut<ContributionDetail>(`${CT}/${id}`, b) : await apiPost<ContributionDetail>(CT, b)).data,
  submit: async (id: string) => (await apiPost(`${CT}/${id}/submit`, {})).data,
  remove: async (id: string) => apiDelete(`${CT}/${id}`),
  decide: async (id: string, action: string, comment?: string) => (await apiPost(`${CT}/${id}/decision`, { action, comment })).data,
  reopen: async (id: string, reason: string) => (await apiPost(`${CT}/${id}/reopen`, { reason })).data,
  archive: async (id: string, reason: string) => (await apiPost(`${CT}/${id}/archive`, { reason })).data,
};
export const unitApi = {
  list: async (p: Params) => (await apiGet<Paged<Unit> & { canAddLab: boolean }>("/units", clean(p))).data,
  get: async (id: string) => (await apiGet<UnitDetail>(`/units/${id}`)).data,
  save: async (id: string | undefined, b: object) => (id ? await apiPut<UnitDetail>(`/units/${id}`, b) : await apiPost<UnitDetail>("/units", b)).data,
  status: async (id: string, b: object) => (await apiPost<UnitDetail>(`/units/${id}/status`, b)).data,
  addMember: async (id: string, b: object) => (await apiPost<UnitDetail>(`/units/${id}/members`, b)).data,
  endMember: async (id: string, memberId: string, to: string) => (await apiPost<UnitDetail>(`/units/${id}/members/${memberId}/end`, { to })).data,
  addLog: async (id: string, b: object) => (await apiPost<UnitDetail>(`/units/${id}/log`, b)).data,
};

// ---------------- Reports ----------------
export interface ServiceReport {
  key: string;
  title: string;
  scopeName: string;
  period: string;
  columns: Array<{ key: string; label: string; number?: boolean }>;
  rows: Array<Record<string, string | number>>;
  totals?: Record<string, string | number>;
  note?: string;
}
export interface Overview {
  scopeName: string;
  academicYear: string;
  strength: number;
  withoutRecord: number;
  byStatus: Array<{ name: string; count: number }>;
  byClassification: Array<{ name: string; count: number }>;
  awaitingJoining: number;
  contractsEnding: Array<{ name: string; employeeId: string; contractEnd: string }>;
  promotionsThisYear: number;
  contributions: Array<{ key: string; name: string; verified: number; waiting: number }>;
  units: { labs: number; centres: number; proposals: number; suspended: number };
}

/** An error answer to a file request arrives as a blob; read the message out of it */
async function blobOf(url: string, params: Params = {}) {
  try {
    return await apiClient.get(url, { ...clean(params), responseType: "blob" });
  } catch (e) {
    const data = (e as { response?: { data?: unknown } }).response?.data;
    if (data instanceof Blob) {
      const message = await data.text().then((t) => JSON.parse(t).message as string, () => "");
      throw new Error(message || "The download failed.");
    }
    throw e;
  }
}
async function save(url: string, name: string, params?: Params) {
  const res = await blobOf(url, params);
  const href = URL.createObjectURL(res.data as Blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
export const serviceReportApi = {
  list: async () => (await apiGet<Array<{ key: string; title: string }>>("/service-reports")).data,
  overview: async () => (await apiGet<Overview>("/service-reports/overview")).data,
  get: async (key: string, p: Params) => (await apiGet<ServiceReport>(`/service-reports/${key}`, clean(p))).data,
  export: async (key: string, format: "csv" | "xlsx" | "pdf", p: Params) => {
    if (format !== "pdf") return save(`/service-reports/${key}`, `${key}.${format}`, { ...p, format });
    // Opened before waiting, or the browser treats it as an unwanted pop-up
    const w = window.open("", "_blank");
    try {
      const res = await blobOf(`/service-reports/${key}`, { ...p, format });
      const href = URL.createObjectURL(new Blob([res.data as Blob], { type: "text/html" }));
      if (w) w.location.href = href;
      else await save(`/service-reports/${key}`, `${key}.html`, { ...p, format });
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      w?.close();
      throw e;
    }
  },
};

// ---------------- ERP, HRMS and payroll connections ----------------
export interface ErpField { key: string; label: string; required?: boolean; owner?: string; help?: string }
export interface ErpConnection {
  _id: string;
  name: string;
  purpose: "HRMS" | "PAYROLL";
  provider?: string;
  transport: "REST" | "FILE" | "PUSH";
  url?: string;
  authType: string;
  authHeader?: string;
  authUser?: string;
  hasSecret: boolean;
  itemsPath?: string;
  paging: { mode: string; param?: string; sizeParam?: string; size?: number; cursorPath?: string };
  sinceParam?: string;
  mapping: Array<{ field: string; source: string }>;
  owners: Record<string, string>;
  valueMap: Record<string, string>;
  createPeople: boolean;
  everyHours: number;
  status: string;
  running: boolean;
  lastSyncAt?: string;
  lastSuccessAt?: string;
  lastStatus?: string;
  lastError?: string;
  nextSyncAt?: string;
  openConflicts: number;
}
export interface ErpOverview { connections: ErpConnection[]; fields: Record<"HRMS" | "PAYROLL", ErpField[]> }
export interface ErpCounts { received: number; created: number; updated: number; unchanged: number; conflicts: number; failed: number }
export interface ErpRun {
  _id: string;
  connectionName: string;
  trigger: string;
  mode: string;
  fileName?: string;
  status: string;
  counts: ErpCounts;
  failedRows: Array<{ ref: string; error: string; attempts: number; resolvedAt?: string }>;
  error?: string;
  byName: string;
  startedAt: string;
  finishedAt?: string;
  retryable: boolean;
}
export interface ErpPreview { counts: ErpCounts; rows: Array<{ ref: string; outcome: string; error?: string; changes: Array<{ field: string; from: string; to: string; decision: string }> }> }
export interface ErpConflict { _id: string; connectionName: string; facultyName: string; employeeId: string; label: string; current: string; incoming: string; effectiveDate?: string; reason: string; needsDate: boolean; blocked?: string; lastSeenAt: string }
export interface PayrollRef { _id: string; facultyName: string; employeeId: string; payrollReference?: string; payGrade?: string; employmentCategory?: string; designationEffectiveDate?: string; payrollStatus?: string; reconciliationReference?: string; connectionName: string; updatedAt: string }
const ERP = "/erp-connections";
const upload = async <T,>(url: string, file: File) => {
  const f = new FormData();
  f.append("file", file);
  return (await apiClient.post(url, f, { headers: { "Content-Type": "multipart/form-data" }, timeout: 0 })).data.data as T;
};
export const erpApi = {
  list: async () => (await apiGet<ErpOverview>(ERP)).data,
  save: async (id: string | undefined, b: object) => (id ? await apiPut<ErpConnection>(`${ERP}/${id}`, b) : await apiPost<ErpConnection>(ERP, b)).data,
  status: async (id: string, status: string) => (await apiPost(`${ERP}/${id}/status`, { status })).data,
  test: async (id: string) => (await apiPost<{ ok: boolean; message: string; fieldsMissing?: string[] }>(`${ERP}/${id}/test`, {})).data,
  sync: async (id: string, mode: "FULL" | "INCREMENTAL") => (await apiPost<ErpRun>(`${ERP}/${id}/sync`, { mode })).data,
  template: (id: string) => save(`${ERP}/${id}/template`, "template.csv"),
  preview: (id: string, file: File) => upload<ErpPreview>(`${ERP}/${id}/preview`, file),
  import: (id: string, file: File) => upload<ErpRun>(`${ERP}/${id}/import`, file),
  runs: async (p: Params) => (await apiGet<Paged<ErpRun>>(`${ERP}/runs`, clean(p))).data,
  retry: async (id: string) => (await apiPost<ErpRun>(`${ERP}/runs/${id}/retry`, {})).data,
  conflicts: async (p: Params) => (await apiGet<Paged<ErpConflict>>(`${ERP}/conflicts`, clean(p))).data,
  resolve: async (id: string, b: object) => (await apiPost(`${ERP}/conflicts/${id}`, b)).data,
  payroll: async (p: Params) => (await apiGet<Paged<PayrollRef>>(`${ERP}/payroll`, clean(p))).data,
};
