import { apiDelete, apiGet, apiPost, apiPut } from "../api/client";
import type { CustomFieldType } from "./governance.service";

/** Activity forms the institution designs itself, and the entries faculty make in them. */

export type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type EntryStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "RETURNED_FOR_CORRECTION"
  | "VERIFIED"
  | "REJECTED";

export interface FormField {
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  help?: string;
  active: boolean;
  order: number;
}
export interface ActivityForm {
  _id: string;
  name: string;
  description?: string;
  category: string;
  fields: FormField[];
  evidenceRequired: boolean;
  amountFieldKey?: string;
  hoursFieldKey?: string;
  status: FormStatus;
  version: number;
  publishedAt?: string;
  createdByName: string;
  updatedByName?: string;
  updatedAt: string;
  entryCount?: number;
}
export interface FormInput {
  name: string;
  description?: string;
  category: string;
  evidenceRequired: boolean;
  amountFieldKey?: string;
  hoursFieldKey?: string;
  fields: Array<Omit<FormField, "key" | "order"> & { key?: string; order?: number }>;
}
export interface HistoryEvent {
  action: string;
  from?: string;
  to: string;
  byName: string;
  role: string;
  comment?: string;
  at: string;
}
export interface ActivityEntry {
  _id: string;
  formId: string;
  formName: string;
  formVersion: number;
  title: string;
  date: string;
  academicYear: string;
  values: Record<string, unknown>;
  documentIds: string[];
  status: EntryStatus;
  facultyName: string;
  reviewComment?: string;
  history: HistoryEvent[];
  verifiedSnapshot?: unknown;
  updatedAt: string;
}
export interface EntryDetail extends ActivityEntry {
  form: ActivityForm | null;
  documents: Array<{ _id: string; title: string; originalFilename?: string }>;
  isOwner: boolean;
  canReview: boolean;
}
export interface EntryInput {
  formId?: string;
  title: string;
  date: string;
  values: Record<string, unknown>;
  documentIds: string[];
  submit?: boolean;
}
export interface ActivityOptions {
  categories: string[];
  fieldTypes: CustomFieldType[];
  maxFields: number;
}

export const CATEGORY_LABELS: Record<string, string> = {
  RESEARCH: "Research",
  TEACHING: "Teaching",
  SERVICE: "Service",
  PROFESSIONAL_DEVELOPMENT: "Professional development",
  STUDENT_SUPPORT: "Student support",
  OTHER: "Other",
};
export const ENTRY_STATUS_LABELS: Record<EntryStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Awaiting verification",
  UNDER_REVIEW: "Under review",
  RETURNED_FOR_CORRECTION: "Returned for correction",
  VERIFIED: "Verified",
  REJECTED: "Rejected",
};
export const ENTRY_STATUS_VARIANT: Record<EntryStatus, "neutral" | "info" | "warning" | "success" | "danger"> = {
  DRAFT: "neutral",
  SUBMITTED: "info",
  UNDER_REVIEW: "info",
  RETURNED_FOR_CORRECTION: "warning",
  VERIFIED: "success",
  REJECTED: "danger",
};

const qs = (o: Record<string, string | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v);
  return p.length ? `?${new URLSearchParams(p as [string, string][]).toString()}` : "";
};

export const activityFormsApi = {
  options: async () => (await apiGet<ActivityOptions>("/custom-activities/options")).data,
  forms: async () => (await apiGet<ActivityForm[]>("/custom-activities/forms")).data,
  form: async (id: string) => (await apiGet<ActivityForm>(`/custom-activities/forms/${id}`)).data,
  createForm: async (f: FormInput) => (await apiPost<ActivityForm>("/custom-activities/forms", f)).data,
  updateForm: async (id: string, f: FormInput) => (await apiPut<ActivityForm>(`/custom-activities/forms/${id}`, f)).data,
  publish: async (id: string) => (await apiPost<ActivityForm>(`/custom-activities/forms/${id}/publish`, {})).data,
  archive: async (id: string) => (await apiPost<ActivityForm>(`/custom-activities/forms/${id}/archive`, {})).data,
  removeForm: async (id: string) => (await apiDelete<unknown>(`/custom-activities/forms/${id}`)).data,
  entries: async (q: { scope?: "mine" | "team"; formId?: string; status?: string; academicYear?: string } = {}) =>
    (await apiGet<ActivityEntry[]>(`/custom-activities/entries${qs(q)}`)).data,
  entry: async (id: string) => (await apiGet<EntryDetail>(`/custom-activities/entries/${id}`)).data,
  createEntry: async (e: EntryInput) => (await apiPost<ActivityEntry>("/custom-activities/entries", e)).data,
  updateEntry: async (id: string, e: Omit<EntryInput, "formId" | "submit">) =>
    (await apiPut<ActivityEntry>(`/custom-activities/entries/${id}`, e)).data,
  removeEntry: async (id: string) => (await apiDelete<unknown>(`/custom-activities/entries/${id}`)).data,
  submitEntry: async (id: string) => (await apiPost<ActivityEntry>(`/custom-activities/entries/${id}/submit`, {})).data,
};
