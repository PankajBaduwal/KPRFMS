import { apiClient, apiDelete, apiGet, apiPost, apiPut } from "../api/client";
import type { Aggregate, DrillRecord } from "./reporting.service";
import type { Metric } from "./appraisal-engine.service";

/** Phase 7: integrations, reminders, data governance, and the custom field and report builder. */

export type Provider = "CROSSREF" | "ORCID" | "ROR" | "SCOPUS" | "WOS" | "QS";
export interface Integration {
  provider: Provider;
  label: string;
  kind: "PUBLIC" | "LICENSED_API" | "LICENSED_FILE";
  use: string;
  needsKey: boolean;
  enabled: boolean;
  hasKey: boolean;
  keyHint?: string;
  licenceReference?: string;
  licenceExpires?: string;
  dailyLimit: number;
  usedToday: number;
  autoSyncDays: number;
  lastSyncAt?: string;
  lastSyncSummary?: string;
  lastError?: string;
  updatedByName?: string;
}
export interface IntegrationUpdate {
  enabled: boolean;
  apiKey?: string;
  clearApiKey?: boolean;
  licenceReference?: string;
  licenceExpires?: string | null;
  dailyLimit?: number;
  autoSyncDays?: number;
}
export interface SyncResult {
  checked: number;
  added: number;
  unchanged: number;
  failed: Array<{ faculty: string; error: string }>;
  stopped?: string;
  summary: string;
}
export interface QsResult {
  edition: number;
  rows: number;
  matched: Array<{
    partnerId: string;
    partner: string;
    sourceName: string;
    rank?: number;
    band?: string;
    previous?: string;
  }>;
  unmatched: number;
  problems: Array<{ row: number; name: string; problem: string }>;
  applied: boolean;
}

export type ReminderKind =
  | "PENDING_APPROVALS"
  | "UNSUBMITTED_DRAFTS"
  | "GRANT_REPORTS"
  | "TARGETS"
  | "DEADLINES";
export type EscalationRole = "HOD" | "DEAN" | "PRINCIPAL";
export interface ReminderRule {
  kind: ReminderKind;
  label: string;
  who: string;
  uses: Array<"leadDays" | "afterDays">;
  enabled: boolean;
  leadDays: number;
  afterDays: number;
  repeatEveryDays: number;
  escalateAfterDays: number;
  escalateTo: EscalationRole[];
  updatedByName?: string;
}
export interface PlannedReminder {
  kind: ReminderKind;
  level: 0 | 1;
  subject: string;
  recipientId: string;
  recipientName: string;
  title: string;
  message: string;
  actionUrl: string;
}
export interface ReminderRun {
  dryRun: boolean;
  rules: ReminderKind[];
  planned: PlannedReminder[];
  sent: number;
  notRepeatedYet: number;
}
export interface ReminderLogLine {
  _id: string;
  kind: ReminderKind;
  recipientName: string;
  level: 0 | 1;
  title: string;
  firstSentAt: string;
  lastSentAt: string;
  count: number;
}

export interface DataPolicy {
  readNotificationsDays: number;
  allNotificationsDays: number;
  reminderLogDays: number;
  exportFilesDays: number;
  personalDataYearsAfterExit: number;
  autoPurge: boolean;
  updatedByName?: string;
  updatedAt?: string;
}
export interface DataExport {
  _id: string;
  status: "READY" | "FAILED" | "EXPIRED";
  includeFiles: boolean;
  size: number;
  collections: Array<{ name: string; documents: number }>;
  filesIncluded: number;
  filesSkipped: number;
  requestedByName: string;
  reason: string;
  expiresAt: string;
  downloads: Array<{ at: string; byName: string }>;
  createdAt: string;
}
export interface ErasureRequest {
  _id: string;
  subjectType?: "FACULTY" | "STUDENT";
  facultyId?: string;
  facultyName?: string;
  employeeId?: string;
  studentId?: string;
  registerNumber?: string;
  status: "REQUESTED" | "APPLIED" | "CANCELLED";
  reason: string;
  requestedBy: string;
  requestedByName: string;
  decidedByName?: string;
  decidedAt?: string;
  decisionComment?: string;
  erasedFields: string[];
  createdAt: string;
}
export interface GovernanceOverview {
  policy: DataPolicy;
  floors: Record<string, number>;
  lastPurge?: { lastRunAt?: string; lastSummary?: string };
  exports: DataExport[];
  erasures: ErasureRequest[];
  notes: string[];
}
export interface ErasureCandidate {
  facultyId: string;
  name: string;
  employeeId: string;
  department?: string;
  accountStatus: string;
  inactiveSince: string;
  pastGuide: boolean;
  hasRequest: boolean;
}

export interface StudentErasureCandidate {
  studentId: string;
  name: string;
  registerNumber: string;
  batch: string;
  department?: string;
  status: "GRADUATED" | "LEFT";
  leftSince: string;
  pastGuide: boolean;
  hasRequest: boolean;
}

export type CustomFieldType =
  | "TEXT"
  | "LONG_TEXT"
  | "NUMBER"
  | "DATE"
  | "SELECT"
  | "MULTI_SELECT"
  | "YES_NO"
  | "LINK";
export interface CustomField {
  _id: string;
  recordType: string;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  help?: string;
  active: boolean;
  order: number;
  createdByName: string;
}
export type CustomFieldInput = Omit<CustomField, "_id" | "createdByName">;
export interface CustomValues {
  fields: CustomField[];
  values: Record<string, unknown>;
  missingRequired: string[];
  canEdit: boolean;
  locked: boolean;
  history: Array<{
    at: string;
    byName: string;
    role: string;
    changes: Array<{ key: string; from: unknown; to: unknown }>;
  }>;
  updatedByName?: string;
}
export interface BuilderOptions {
  recordTypes: string[];
  recordTypeLabels: Record<string, string>;
  fieldTypes: CustomFieldType[];
  groupings: Array<"NONE" | "DEPARTMENT" | "DESIGNATION" | "FACULTY">;
}
export interface ReportColumn {
  label: string;
  metric: Metric;
  filter: Record<string, unknown>;
  aggregate: Aggregate;
  eligibility?: { designations?: string[] };
}
export interface SavedReportInput {
  name: string;
  description?: string;
  groupBy: "NONE" | "DEPARTMENT" | "DESIGNATION" | "FACULTY";
  years: number;
  visibility: "PRIVATE" | "LEADERSHIP";
  columns: ReportColumn[];
}
export interface SavedReport extends SavedReportInput {
  _id: string;
  ownerId: string;
  ownerName: string;
  updatedAt: string;
}
export interface ReportCell {
  verified: number;
  provisional: number;
  pending: number;
  records: DrillRecord[];
}
export interface ReportRun {
  report: {
    _id: string;
    name: string;
    description?: string;
    groupBy: string;
    ownerName: string;
  };
  scope: {
    departmentId?: string;
    departmentName: string;
    academicYear: string;
    years: string[];
  };
  columns: Array<{
    key: string;
    label: string;
    metric: Metric;
    aggregate: Aggregate;
    aggregateLabel: string;
  }>;
  rows: Array<{ label: string; faculty: number; cells: ReportCell[] }>;
  total: { label: string; faculty: number; cells: ReportCell[] };
  notes: string[];
}

export const GROUP_LABELS: Record<string, string> = {
  NONE: "No grouping (total only)",
  DEPARTMENT: "By department",
  DESIGNATION: "By designation",
  FACULTY: "By faculty member",
};
export const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  TEXT: "Short text",
  LONG_TEXT: "Long text",
  NUMBER: "Number",
  DATE: "Date",
  SELECT: "One choice",
  MULTI_SELECT: "Several choices",
  YES_NO: "Yes / no",
  LINK: "Web link",
};

const qs = (o: Record<string, string | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v);
  return p.length
    ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join("&")}`
    : "";
};

async function saveBlob(url: string, fallback: string) {
  const res = await apiClient
    .get(url, { responseType: "blob" })
    .catch(async (e) => {
      const data = e?.response?.data;
      if (data instanceof Blob) {
        let message = "The download failed.";
        try {
          message = JSON.parse(await data.text()).message ?? message;
        } catch {
          /* keep the default */
        }
        throw new Error(message);
      }
      throw e;
    });
  const name =
    /filename="?([^";]+)"?/.exec(
      String(res.headers["content-disposition"] ?? ""),
    )?.[1] ?? fallback;
  const href = URL.createObjectURL(new Blob([res.data]));
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

export const integrationsApi = {
  list: async () => (await apiGet<Integration[]>("/integrations")).data,
  update: async (p: Provider, body: IntegrationUpdate) =>
    (await apiPut<Integration>(`/integrations/${p.toLowerCase()}`, body)).data,
  sync: async (p: "SCOPUS" | "WOS") =>
    (await apiPost<SyncResult>(`/integrations/${p.toLowerCase()}/sync`, {}))
      .data,
  importQs: async (edition: number, csv: string, apply: boolean) =>
    (
      await apiPost<QsResult>("/integrations/qs/import", {
        edition,
        csv,
        apply,
      })
    ).data,
};

export const remindersApi = {
  rules: async () =>
    (await apiGet<{ rules: ReminderRule[] }>("/reminders/rules")).data.rules,
  update: async (
    kind: ReminderKind,
    body: Partial<ReminderRule> & { enabled: boolean },
  ) =>
    (
      await apiPut<ReminderRule>(`/reminders/rules/${kind}`, {
        enabled: body.enabled,
        leadDays: body.leadDays,
        afterDays: body.afterDays,
        repeatEveryDays: body.repeatEveryDays,
        escalateAfterDays: body.escalateAfterDays,
        escalateTo: body.escalateTo,
      })
    ).data,
  preview: async () =>
    (await apiPost<ReminderRun>("/reminders/preview", {})).data,
  run: async () => (await apiPost<ReminderRun>("/reminders/run", {})).data,
  log: async () =>
    (
      await apiGet<{
        lastRunAt?: string;
        lastSummary?: string;
        log: ReminderLogLine[];
      }>("/reminders/log")
    ).data,
};

export const governanceApi = {
  overview: async () => (await apiGet<GovernanceOverview>("/governance")).data,
  savePolicy: async (p: DataPolicy) =>
    (
      await apiPut<DataPolicy>("/governance/policy", {
        readNotificationsDays: p.readNotificationsDays,
        allNotificationsDays: p.allNotificationsDays,
        reminderLogDays: p.reminderLogDays,
        exportFilesDays: p.exportFilesDays,
        personalDataYearsAfterExit: p.personalDataYearsAfterExit,
        autoPurge: p.autoPurge,
      })
    ).data,
  purgePreview: async () =>
    (
      await apiPost<{ counts: Record<string, number> }>(
        "/governance/purge/preview",
        {},
      )
    ).data,
  purge: async () =>
    (await apiPost<{ counts: Record<string, number> }>("/governance/purge", {}))
      .data,
  createExport: async (reason: string, includeFiles: boolean) =>
    (await apiPost<DataExport>("/governance/exports", { reason, includeFiles }))
      .data,
  download: (id: string) =>
    saveBlob(`/governance/exports/${id}/download`, "institution-data.zip"),
  candidates: async () =>
    (await apiGet<ErasureCandidate[]>("/governance/erasure/candidates")).data,
  studentCandidates: async () =>
    (await apiGet<StudentErasureCandidate[]>("/governance/erasure/students")).data,
  requestStudentErasure: async (studentId: string, reason: string) =>
    (await apiPost<ErasureRequest>("/governance/erasure/students", { studentId, reason })).data,
  requestErasure: async (facultyId: string, reason: string) =>
    (
      await apiPost<ErasureRequest>("/governance/erasure", {
        facultyId,
        reason,
      })
    ).data,
  decide: async (id: string, approve: boolean, comment?: string) =>
    (
      await apiPost<ErasureRequest>(`/governance/erasure/${id}/decide`, {
        approve,
        comment,
      })
    ).data,
};

export const builderApi = {
  options: async () =>
    (await apiGet<BuilderOptions>("/custom-fields/options")).data,
  fields: async (recordType?: string) =>
    (await apiGet<CustomField[]>(`/custom-fields${qs({ recordType })}`)).data,
  createField: async (f: CustomFieldInput) =>
    (await apiPost<CustomField>("/custom-fields", f)).data,
  updateField: async (id: string, f: CustomFieldInput) =>
    (await apiPut<CustomField>(`/custom-fields/${id}`, f)).data,
  removeField: async (id: string) =>
    (await apiDelete<unknown>(`/custom-fields/${id}`)).data,
  values: async (recordType: string, recordId: string) =>
    (
      await apiGet<CustomValues>(
        `/custom-fields/values/${recordType}/${recordId}`,
      )
    ).data,
  saveValues: async (
    recordType: string,
    recordId: string,
    values: Record<string, unknown>,
  ) =>
    (
      await apiPut<CustomValues>(
        `/custom-fields/values/${recordType}/${recordId}`,
        { values },
      )
    ).data,
  reports: async () => (await apiGet<SavedReport[]>("/custom-reports")).data,
  createReport: async (r: SavedReportInput) =>
    (await apiPost<SavedReport>("/custom-reports", r)).data,
  updateReport: async (id: string, r: SavedReportInput) =>
    (await apiPut<SavedReport>(`/custom-reports/${id}`, r)).data,
  removeReport: async (id: string) =>
    (await apiDelete<unknown>(`/custom-reports/${id}`)).data,
  run: async (id: string, academicYear: string, departmentId?: string) =>
    (
      await apiGet<ReportRun>(
        `/custom-reports/${id}/run${qs({ academicYear, departmentId })}`,
      )
    ).data,
  exportReport: (
    id: string,
    academicYear: string,
    format: "csv" | "xlsx",
    departmentId?: string,
  ) =>
    saveBlob(
      `/custom-reports/${id}/export${qs({ academicYear, departmentId, format })}`,
      `report.${format}`,
    ),
};

export const bytes = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;
export type ApiKeyScope = "STAFF" | "WORKLOAD" | "FEEDBACK" | "RECORDS" | "PAYROLL";
export interface ApiKeyRecord {
  _id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  createdByName?: string;
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  useCount: number;
  revokedAt?: string;
}
export const apiKeysApi = {
  list: async () => (await apiGet<ApiKeyRecord[]>("/governance/api-keys")).data,
  create: async (body: { name: string; scopes: ApiKeyScope[]; expiresInDays?: number }) =>
    (await apiPost<{ key: string; record: ApiKeyRecord }>("/governance/api-keys", body)).data,
  revoke: async (id: string) => apiDelete(`/governance/api-keys/${id}`),
};

export interface PermissionDef {
  key: string;
  group: string;
  label: string;
  options: string[];
  defaults: string[];
  fixed: string[];
}
export interface PermissionView {
  permissions: PermissionDef[];
  grants: Record<string, string[]>;
  fixedRules: string[];
  updatedAt?: string;
  updatedByName?: string;
}
export const permissionsApi = {
  get: async () => (await apiGet<PermissionView>("/governance/permissions")).data,
  save: async (grants: Record<string, string[]>) =>
    (await apiPut<PermissionView>("/governance/permissions", { grants })).data,
};

export const when = (s?: string) =>
  s
    ? new Date(s).toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
