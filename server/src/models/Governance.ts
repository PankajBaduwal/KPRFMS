import { Schema, Types } from "mongoose";
import { tenantModel } from "../tenancy/tenantModel.js";

/**
 * Phase 7 (requirements addendum, A4 sync and A12): integrations, reminders with escalation,
 * retention / export / deletion policies, and the custom field and report builder.
 * All of these live in the institution's own database.
 */

// ───────────────────────────── Integrations ─────────────────────────────

export const INTEGRATION_PROVIDERS = [
  "CROSSREF",
  "ORCID",
  "ROR",
  "SCOPUS",
  "WOS",
  "QS",
] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export interface IIntegrationSetting {
  _id: Types.ObjectId;
  provider: IntegrationProvider;
  enabled: boolean;
  /** API key sealed with the server's secret key; never returned by the API */
  apiKeyEnc?: string;
  /** Last four characters, to show which key is stored */
  apiKeyHint?: string;
  licenceReference?: string;
  licenceExpires?: Date;
  /** Calls allowed per day (0 = no limit set here) */
  dailyLimit: number;
  usage: { day: string; count: number };
  /** Automatic sync every N days (0 = only when someone runs it) */
  autoSyncDays: number;
  lastSyncAt?: Date;
  lastSyncSummary?: string;
  lastError?: string;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const integrationSchema = new Schema<IIntegrationSetting>(
  {
    provider: {
      type: String,
      enum: INTEGRATION_PROVIDERS,
      required: true,
      unique: true,
    },
    enabled: { type: Boolean, default: false },
    apiKeyEnc: { type: String, select: false },
    apiKeyHint: { type: String },
    licenceReference: { type: String, trim: true, maxlength: 200 },
    licenceExpires: { type: Date },
    dailyLimit: { type: Number, default: 0, min: 0, max: 1_000_000 },
    usage: {
      day: { type: String, default: "" },
      count: { type: Number, default: 0 },
    },
    autoSyncDays: { type: Number, default: 0, min: 0, max: 365 },
    lastSyncAt: { type: Date },
    lastSyncSummary: { type: String, maxlength: 1000 },
    lastError: { type: String, maxlength: 1000 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedByName: { type: String },
  },
  { timestamps: true, collection: "integration_settings" },
);

export const IntegrationSetting = tenantModel<IIntegrationSetting>(
  "IntegrationSetting",
  integrationSchema,
);

// ───────────────────────────── Reminders ─────────────────────────────

export const REMINDER_KINDS = [
  "PENDING_APPROVALS",
  "UNSUBMITTED_DRAFTS",
  "GRANT_REPORTS",
  "TARGETS",
  "DEADLINES",
] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];
export const ESCALATION_ROLES = ["HOD", "DEAN", "PRINCIPAL"] as const;
export type EscalationRole = (typeof ESCALATION_ROLES)[number];

export interface IReminderRule {
  _id: Types.ObjectId;
  kind: ReminderKind;
  enabled: boolean;
  /** Start reminding this many days before a due date (grant reports, deadlines) */
  leadDays: number;
  /** Remind once something has waited this many days (approvals, drafts) */
  afterDays: number;
  /** Repeat a reminder after this many days while it is still open (0 = once only) */
  repeatEveryDays: number;
  /** Escalate when still open this many days after it fell due or was first reminded (0 = never) */
  escalateAfterDays: number;
  escalateTo: EscalationRole[];
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reminderRuleSchema = new Schema<IReminderRule>(
  {
    kind: { type: String, enum: REMINDER_KINDS, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    leadDays: { type: Number, default: 7, min: 0, max: 120 },
    afterDays: { type: Number, default: 7, min: 0, max: 365 },
    repeatEveryDays: { type: Number, default: 7, min: 0, max: 365 },
    escalateAfterDays: { type: Number, default: 14, min: 0, max: 365 },
    escalateTo: {
      type: [{ type: String, enum: ESCALATION_ROLES }],
      default: ["DEAN"],
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedByName: { type: String },
  },
  { timestamps: true, collection: "reminder_rules" },
);

export const ReminderRule = tenantModel<IReminderRule>(
  "ReminderRule",
  reminderRuleSchema,
);

/** One line per (rule, subject, recipient, level): when it was last sent, so reminders repeat only as configured */
export interface IReminderLog {
  _id: Types.ObjectId;
  key: string;
  kind: ReminderKind;
  subject: string;
  recipientId: Types.ObjectId;
  recipientName: string;
  level: 0 | 1;
  title: string;
  firstSentAt: Date;
  lastSentAt: Date;
  count: number;
}

const reminderLogSchema = new Schema<IReminderLog>(
  {
    key: { type: String, required: true, unique: true },
    kind: { type: String, enum: REMINDER_KINDS, required: true, index: true },
    subject: { type: String, required: true },
    recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    recipientName: { type: String, default: "" },
    level: { type: Number, enum: [0, 1], default: 0 },
    title: { type: String, default: "" },
    firstSentAt: { type: Date, required: true },
    lastSentAt: { type: Date, required: true, index: true },
    count: { type: Number, default: 1 },
  },
  { collection: "reminder_log" },
);

export const ReminderLog = tenantModel<IReminderLog>(
  "ReminderLog",
  reminderLogSchema,
);

/** When each automatic job last ran in this institution */
export interface IAutomationState {
  _id: Types.ObjectId;
  key: string;
  lastRunAt?: Date;
  lastSummary?: string;
  lastError?: string;
}

const automationStateSchema = new Schema<IAutomationState>(
  {
    key: { type: String, required: true, unique: true },
    lastRunAt: { type: Date },
    lastSummary: { type: String, maxlength: 2000 },
    lastError: { type: String, maxlength: 1000 },
  },
  { collection: "automation_state" },
);

export const AutomationState = tenantModel<IAutomationState>(
  "AutomationState",
  automationStateSchema,
);

// ───────────────────────────── Scheduled report preparation ─────────────────────────────

/** Which reporting periods get a draft report prepared automatically once they end (addendum 5.1) */
export const SCHEDULE_PERIOD_TYPES = ["MONTH", "QUARTER", "HALF_YEAR", "ACADEMIC_YEAR", "CALENDAR_YEAR"] as const;
export const SCHEDULE_SCOPES = ["INSTITUTION", "EACH_DEPARTMENT"] as const;

export interface IReportSchedule {
  _id: Types.ObjectId;
  key: string;
  enabled: boolean;
  periodTypes: Array<(typeof SCHEDULE_PERIOD_TYPES)[number]>;
  /** Institution-wide only, or one draft per department as well */
  scope: (typeof SCHEDULE_SCOPES)[number];
  /** Days after a period ends before its draft is prepared (lets late entries arrive) */
  daysAfterEnd: number;
  updatedByName?: string;
  updatedAt: Date;
}

const reportScheduleSchema = new Schema<IReportSchedule>(
  {
    key: { type: String, required: true, unique: true, default: "default" },
    enabled: { type: Boolean, default: false },
    periodTypes: { type: [{ type: String, enum: SCHEDULE_PERIOD_TYPES }], default: ["QUARTER"] },
    scope: { type: String, enum: SCHEDULE_SCOPES, default: "EACH_DEPARTMENT" },
    daysAfterEnd: { type: Number, default: 7, min: 0, max: 90 },
    updatedByName: String,
  },
  { timestamps: true, collection: "report_schedule" },
);

export const ReportSchedule = tenantModel<IReportSchedule>("ReportSchedule", reportScheduleSchema);

// ───────────────────────────── Data governance ─────────────────────────────

/** Floors that the institution cannot go below */
export const RETENTION_FLOORS = {
  readNotificationsDays: 30,
  allNotificationsDays: 90,
  reminderLogDays: 30,
  exportFilesDays: 1,
} as const;

export interface IDataPolicy {
  _id: Types.ObjectId;
  key: "policy";
  readNotificationsDays: number;
  allNotificationsDays: number;
  reminderLogDays: number;
  exportFilesDays: number;
  /** Guide for erasing a departed member's personal details (0 = no guide set) */
  personalDataYearsAfterExit: number;
  autoPurge: boolean;
  updatedBy?: Types.ObjectId;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const dataPolicySchema = new Schema<IDataPolicy>(
  {
    key: { type: String, default: "policy", unique: true },
    readNotificationsDays: {
      type: Number,
      default: 180,
      min: RETENTION_FLOORS.readNotificationsDays,
      max: 3650,
    },
    allNotificationsDays: {
      type: Number,
      default: 365,
      min: RETENTION_FLOORS.allNotificationsDays,
      max: 3650,
    },
    reminderLogDays: {
      type: Number,
      default: 180,
      min: RETENTION_FLOORS.reminderLogDays,
      max: 3650,
    },
    exportFilesDays: {
      type: Number,
      default: 7,
      min: RETENTION_FLOORS.exportFilesDays,
      max: 90,
    },
    personalDataYearsAfterExit: { type: Number, default: 0, min: 0, max: 50 },
    autoPurge: { type: Boolean, default: false },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedByName: { type: String },
  },
  { timestamps: true, collection: "data_policy" },
);

export const DataPolicy = tenantModel<IDataPolicy>(
  "DataPolicy",
  dataPolicySchema,
);

export const EXPORT_STATUSES = ["READY", "FAILED", "EXPIRED"] as const;

export interface IDataExport {
  _id: Types.ObjectId;
  status: (typeof EXPORT_STATUSES)[number];
  includeFiles: boolean;
  fileName?: string;
  size: number;
  collections: Array<{ name: string; documents: number }>;
  filesIncluded: number;
  filesSkipped: number;
  error?: string;
  requestedBy: Types.ObjectId;
  requestedByName: string;
  reason: string;
  expiresAt: Date;
  downloads: Array<{ at: Date; byName: string }>;
  createdAt: Date;
  updatedAt: Date;
}

const dataExportSchema = new Schema<IDataExport>(
  {
    status: { type: String, enum: EXPORT_STATUSES, required: true },
    includeFiles: { type: Boolean, default: false },
    fileName: { type: String },
    size: { type: Number, default: 0 },
    collections: {
      type: [new Schema({ name: String, documents: Number }, { _id: false })],
      default: [],
    },
    filesIncluded: { type: Number, default: 0 },
    filesSkipped: { type: Number, default: 0 },
    error: { type: String, maxlength: 1000 },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    requestedByName: { type: String, required: true },
    reason: { type: String, required: true, maxlength: 500 },
    expiresAt: { type: Date, required: true, index: true },
    downloads: {
      type: [new Schema({ at: Date, byName: String }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true, collection: "data_exports" },
);

export const DataExport = tenantModel<IDataExport>(
  "DataExport",
  dataExportSchema,
);

export const ERASURE_STATUSES = ["REQUESTED", "APPLIED", "CANCELLED"] as const;

/** Erasing a departed member's personal details needs two different senior people */
export interface IErasureRequest {
  _id: Types.ObjectId;
  /** Whose details: a departed staff member, or a graduated or departed student */
  subjectType: "FACULTY" | "STUDENT";
  facultyId?: Types.ObjectId;
  userId?: Types.ObjectId;
  facultyName?: string;
  employeeId?: string;
  studentId?: Types.ObjectId;
  /** Kept so linked records stay connected; the name is not stored here */
  registerNumber?: string;
  status: (typeof ERASURE_STATUSES)[number];
  reason: string;
  requestedBy: Types.ObjectId;
  requestedByName: string;
  decidedBy?: Types.ObjectId;
  decidedByName?: string;
  decidedAt?: Date;
  decisionComment?: string;
  erasedFields: string[];
  createdAt: Date;
  updatedAt: Date;
}

const erasureSchema = new Schema<IErasureRequest>(
  {
    subjectType: { type: String, enum: ["FACULTY", "STUDENT"], default: "FACULTY" },
    facultyId: { type: Schema.Types.ObjectId, ref: "Faculty", index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    facultyName: { type: String },
    employeeId: { type: String },
    studentId: { type: Schema.Types.ObjectId, ref: "Student", index: true },
    registerNumber: { type: String },
    status: { type: String, enum: ERASURE_STATUSES, default: "REQUESTED" },
    reason: { type: String, required: true, maxlength: 500 },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    requestedByName: { type: String, required: true },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedByName: { type: String },
    decidedAt: { type: Date },
    decisionComment: { type: String, maxlength: 500 },
    erasedFields: { type: [String], default: [] },
  },
  { timestamps: true, collection: "erasure_requests" },
);

export const ErasureRequest = tenantModel<IErasureRequest>(
  "ErasureRequest",
  erasureSchema,
);

// ───────────────────────────── Custom fields and reports ─────────────────────────────

export const CUSTOM_RECORD_TYPES = [
  "PUBLICATION",
  "PROJECT",
  "ACADEMIC_ACTIVITY",
  "PATENT",
  "COPYRIGHT",
  "CONSULTANCY",
  "PROTOTYPE",
  "ORGANISED_EVENT",
  "STUDENT_PROJECT",
] as const;
export type CustomRecordType = (typeof CUSTOM_RECORD_TYPES)[number];
export const CUSTOM_FIELD_TYPES = [
  "TEXT",
  "LONG_TEXT",
  "NUMBER",
  "DATE",
  "SELECT",
  "MULTI_SELECT",
  "YES_NO",
  "LINK",
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export interface ICustomField {
  _id: Types.ObjectId;
  recordType: CustomRecordType;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  help?: string;
  active: boolean;
  order: number;
  createdByName: string;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const customFieldSchema = new Schema<ICustomField>(
  {
    recordType: {
      type: String,
      enum: CUSTOM_RECORD_TYPES,
      required: true,
      index: true,
    },
    key: { type: String, required: true, match: /^[a-z][a-z0-9_]{1,39}$/ },
    label: { type: String, required: true, trim: true, maxlength: 120 },
    type: { type: String, enum: CUSTOM_FIELD_TYPES, required: true },
    options: {
      type: [{ type: String, trim: true, maxlength: 100 }],
      default: [],
    },
    required: { type: Boolean, default: false },
    help: { type: String, trim: true, maxlength: 300 },
    active: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
    createdByName: { type: String, required: true },
    updatedByName: { type: String },
  },
  { timestamps: true, collection: "custom_fields" },
);
customFieldSchema.index({ recordType: 1, key: 1 }, { unique: true });

export const CustomField = tenantModel<ICustomField>(
  "CustomField",
  customFieldSchema,
);

export interface ICustomFieldValues {
  _id: Types.ObjectId;
  recordType: CustomRecordType;
  recordId: Types.ObjectId;
  values: Record<string, unknown>;
  history: Array<{
    at: Date;
    byName: string;
    role: string;
    changes: Array<{ key: string; from: unknown; to: unknown }>;
  }>;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const customValuesSchema = new Schema<ICustomFieldValues>(
  {
    recordType: { type: String, enum: CUSTOM_RECORD_TYPES, required: true },
    recordId: { type: Schema.Types.ObjectId, required: true },
    values: { type: Schema.Types.Mixed, default: {} },
    history: { type: Schema.Types.Mixed, default: () => [] } as never,
    updatedByName: { type: String },
  },
  { timestamps: true, collection: "custom_field_values", minimize: false },
);
customValuesSchema.index({ recordType: 1, recordId: 1 }, { unique: true });

export const CustomFieldValues = tenantModel<ICustomFieldValues>(
  "CustomFieldValues",
  customValuesSchema,
);

export const REPORT_GROUPINGS = [
  "NONE",
  "DEPARTMENT",
  "DESIGNATION",
  "FACULTY",
] as const;
export type ReportGrouping = (typeof REPORT_GROUPINGS)[number];
export const REPORT_VISIBILITY = ["PRIVATE", "LEADERSHIP"] as const;

export interface ISavedReport {
  _id: Types.ObjectId;
  name: string;
  description?: string;
  groupBy: ReportGrouping;
  /** Academic years covered, counting back from the year chosen when it is run */
  years: number;
  columns: Array<{
    key: string;
    label: string;
    metric: string;
    filter: Record<string, unknown>;
    aggregate: string;
    eligibility?: { designations?: string[] };
  }>;
  visibility: (typeof REPORT_VISIBILITY)[number];
  ownerId: Types.ObjectId;
  ownerName: string;
  createdAt: Date;
  updatedAt: Date;
}

const savedReportSchema = new Schema<ISavedReport>(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 1000 },
    groupBy: { type: String, enum: REPORT_GROUPINGS, default: "DEPARTMENT" },
    years: { type: Number, default: 1, min: 1, max: 6 },
    columns: { type: Schema.Types.Mixed, default: () => [] } as never,
    visibility: { type: String, enum: REPORT_VISIBILITY, default: "PRIVATE" },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    ownerName: { type: String, required: true },
  },
  { timestamps: true, collection: "saved_reports", minimize: false },
);

export const SavedReport = tenantModel<ISavedReport>(
  "SavedReport",
  savedReportSchema,
);
