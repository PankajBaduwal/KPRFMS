import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * Connections to an institution's own ERP, HRMS or payroll system. Nothing here is tied to a
 * vendor: a connection says where the data comes from (a REST address, a file, or the other
 * system sending it with an API key) and which of its columns mean what.
 */
export const ERP_PURPOSES = ['HRMS', 'PAYROLL'] as const;
export type ErpPurpose = (typeof ERP_PURPOSES)[number];
export const ERP_TRANSPORTS = ['REST', 'FILE', 'PUSH'] as const;
export const ERP_AUTH_TYPES = ['NONE', 'API_KEY', 'BEARER', 'BASIC'] as const;
export const ERP_PAGING = ['NONE', 'PAGE', 'OFFSET', 'CURSOR'] as const;
/** Who decides a field: FacultyCore, the HRMS, or a person each time they differ */
export const FIELD_OWNERS = ['SYSTEM', 'HRMS', 'ASK'] as const;
export type FieldOwner = (typeof FIELD_OWNERS)[number];

export interface ErpField {
  key: string;
  label: string;
  required?: boolean;
  date?: boolean;
  /** Default owner; HRMS fields only */
  owner?: FieldOwner;
  help?: string;
}
export const ERP_FIELDS: Record<ErpPurpose, ErpField[]> = {
  HRMS: [
    { key: 'employeeId', label: 'Employee ID', required: true },
    { key: 'externalId', label: 'Record ID in the HRMS', help: 'Keeps the match if the employee ID is corrected later.' },
    { key: 'name', label: 'Full name', owner: 'HRMS' },
    { key: 'email', label: 'Institutional email', owner: 'ASK', help: 'Needed to create a new person. An existing sign-in address changes only when you accept it.' },
    { key: 'phone', label: 'Mobile', owner: 'HRMS' },
    { key: 'department', label: 'Department code or name', owner: 'HRMS' },
    { key: 'designation', label: 'Designation', owner: 'HRMS' },
    { key: 'classification', label: 'Classification', owner: 'HRMS' },
    { key: 'joiningDate', label: 'Joining date', date: true, owner: 'HRMS' },
    { key: 'employmentStatus', label: 'Employment status', owner: 'ASK', help: 'Never applied by itself: accepting it adds a service record.' },
    { key: 'effectiveDate', label: 'Date the change takes effect', date: true },
  ],
  PAYROLL: [
    { key: 'employeeId', label: 'Employee ID', required: true },
    { key: 'payrollReference', label: 'Payroll reference' },
    { key: 'payGrade', label: 'Pay grade or level', help: 'Kept only when the institution records pay levels (service policy).' },
    { key: 'employmentCategory', label: 'Employment category' },
    { key: 'designationEffectiveDate', label: 'Effective date of the designation change', date: true },
    { key: 'payrollStatus', label: 'Payroll status' },
    { key: 'reconciliationReference', label: 'Reconciliation reference' },
  ],
};
/** Columns that are never read, whatever they are mapped to */
export const BLOCKED_SOURCE = /salar|(^|[^a-z])(basic|net|gross)[ _-]*(pay|amount)|bank|account[ _-]*(no|num)|iban|ifsc|(^|[^a-z])(pan|tan|tds|ctc|hra|epf|esi)([^a-z]|$)|aadha|payslip|tax|allowance|deduction|provident|wage|remuneration|stipend/i;
/** Splits camelCase so "bankAccount" and "PANNumber" are recognised as well */
export const isBlockedSource = (name: string) => BLOCKED_SOURCE.test(name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2'));

export interface IErpMapping {
  field: string;
  /** Column heading, or a dotted path in JSON */
  source: string;
}
export interface IErpConnection {
  _id: Types.ObjectId;
  name: string;
  purpose: ErpPurpose;
  provider?: string;
  transport: (typeof ERP_TRANSPORTS)[number];
  url?: string;
  authType: (typeof ERP_AUTH_TYPES)[number];
  authHeader?: string;
  authUser?: string;
  /** Sealed; never selected by default and never sent to a browser */
  secret?: string;
  hasSecret: boolean;
  itemsPath?: string;
  paging: { mode: (typeof ERP_PAGING)[number]; param?: string; sizeParam?: string; size?: number; cursorPath?: string };
  /** Query parameter for "changed since" (incremental sync) */
  sinceParam?: string;
  mapping: IErpMapping[];
  owners: Record<string, FieldOwner>;
  /** Values the other system uses for departments and classifications, e.g. { "COMP": "CSE" } */
  valueMap: Record<string, string>;
  createPeople: boolean;
  everyHours: number;
  status: 'ACTIVE' | 'DISABLED' | 'REVOKED';
  lastSyncAt?: Date;
  lastSuccessAt?: Date;
  lastStatus?: string;
  lastError?: string;
  failures: number;
  lockUntil?: Date;
  createdBy: Types.ObjectId;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
}

const connectionSchema = new Schema<IErpConnection>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80, unique: true },
    purpose: { type: String, enum: ERP_PURPOSES, required: true },
    provider: { type: String, trim: true, maxlength: 80 },
    transport: { type: String, enum: ERP_TRANSPORTS, required: true },
    url: { type: String, trim: true, maxlength: 500 },
    authType: { type: String, enum: ERP_AUTH_TYPES, default: 'NONE' },
    authHeader: { type: String, trim: true, maxlength: 60 },
    authUser: { type: String, trim: true, maxlength: 120 },
    secret: { type: String, select: false },
    hasSecret: { type: Boolean, default: false },
    itemsPath: { type: String, trim: true, maxlength: 120 },
    paging: {
      mode: { type: String, enum: ERP_PAGING, default: 'NONE' },
      param: { type: String, trim: true, maxlength: 40 },
      sizeParam: { type: String, trim: true, maxlength: 40 },
      size: { type: Number, min: 1, max: 1000 },
      cursorPath: { type: String, trim: true, maxlength: 120 },
    },
    sinceParam: { type: String, trim: true, maxlength: 40 },
    mapping: { type: [{ _id: false, field: { type: String, required: true }, source: { type: String, required: true, trim: true, maxlength: 120 } }], default: [] },
    owners: { type: Schema.Types.Mixed, default: {} },
    valueMap: { type: Schema.Types.Mixed, default: {} },
    createPeople: { type: Boolean, default: false },
    everyHours: { type: Number, default: 0, min: 0, max: 720 },
    status: { type: String, enum: ['ACTIVE', 'DISABLED', 'REVOKED'], default: 'ACTIVE', index: true },
    lastSyncAt: Date,
    lastSuccessAt: Date,
    lastStatus: String,
    lastError: { type: String, maxlength: 500 },
    failures: { type: Number, default: 0 },
    lockUntil: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: true, collection: 'erp_connections', minimize: false }
);
export const ErpConnection = tenantModel<IErpConnection>('ErpConnection', connectionSchema);

export const RUN_TRIGGERS = ['MANUAL', 'SCHEDULED', 'PUSH', 'FILE', 'RETRY'] as const;
export interface IErpRow {
  ref: string;
  /** Mapped fields only; nothing else from the source is kept. Cleared once the row succeeds */
  data?: Record<string, string>;
  error: string;
  attempts: number;
  resolvedAt?: Date;
}
export interface IErpSyncRun {
  _id: Types.ObjectId;
  connectionId: Types.ObjectId;
  connectionName: string;
  purpose: ErpPurpose;
  trigger: (typeof RUN_TRIGGERS)[number];
  mode: 'FULL' | 'INCREMENTAL';
  fileName?: string;
  retryOf?: Types.ObjectId;
  status: 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED';
  counts: { received: number; created: number; updated: number; unchanged: number; conflicts: number; failed: number };
  failedRows: IErpRow[];
  error?: string;
  byName: string;
  startedAt: Date;
  finishedAt?: Date;
}
const zero = { type: Number, default: 0 };
const runSchema = new Schema<IErpSyncRun>(
  {
    connectionId: { type: Schema.Types.ObjectId, ref: 'ErpConnection', required: true, index: true },
    connectionName: { type: String, required: true },
    purpose: { type: String, enum: ERP_PURPOSES, required: true },
    trigger: { type: String, enum: RUN_TRIGGERS, required: true },
    mode: { type: String, enum: ['FULL', 'INCREMENTAL'], default: 'FULL' },
    fileName: { type: String, maxlength: 200 },
    retryOf: { type: Schema.Types.ObjectId, ref: 'ErpSyncRun' },
    status: { type: String, enum: ['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED'], required: true, index: true },
    counts: { received: zero, created: zero, updated: zero, unchanged: zero, conflicts: zero, failed: zero },
    failedRows: { type: [{ _id: false, ref: String, data: Schema.Types.Mixed, error: String, attempts: { type: Number, default: 1 }, resolvedAt: Date }], default: [] },
    error: { type: String, maxlength: 500 },
    byName: { type: String, required: true },
    startedAt: { type: Date, required: true },
    finishedAt: Date,
  },
  { collection: 'erp_sync_runs' }
);
runSchema.index({ startedAt: -1 });
export const ErpSyncRun = tenantModel<IErpSyncRun>('ErpSyncRun', runSchema);

export interface IErpConflict {
  _id: Types.ObjectId;
  connectionId: Types.ObjectId;
  connectionName: string;
  facultyId: Types.ObjectId;
  facultyName: string;
  employeeId: string;
  field: string;
  current: string;
  incoming: string;
  effectiveDate?: Date;
  /** VERIFIED: the value here comes from approved records; ASK: the institution wants to decide */
  reason: 'VERIFIED' | 'ASK';
  status: 'OPEN' | 'ACCEPTED' | 'KEPT' | 'WITHDRAWN';
  resolvedByName?: string;
  resolvedAt?: Date;
  note?: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
}
const conflictSchema = new Schema<IErpConflict>(
  {
    connectionId: { type: Schema.Types.ObjectId, ref: 'ErpConnection', required: true },
    connectionName: { type: String, required: true },
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
    facultyName: { type: String, required: true },
    employeeId: { type: String, required: true },
    field: { type: String, required: true },
    current: { type: String, default: '' },
    incoming: { type: String, required: true },
    effectiveDate: Date,
    reason: { type: String, enum: ['VERIFIED', 'ASK'], required: true },
    status: { type: String, enum: ['OPEN', 'ACCEPTED', 'KEPT', 'WITHDRAWN'], default: 'OPEN', index: true },
    resolvedByName: String,
    resolvedAt: Date,
    note: { type: String, maxlength: 500 },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
  },
  { collection: 'erp_conflicts' }
);
// The same difference is one conflict however often it is received
conflictSchema.index({ connectionId: 1, facultyId: 1, field: 1, incoming: 1 }, { unique: true });
export const ErpConflict = tenantModel<IErpConflict>('ErpConflict', conflictSchema);

export interface IErpLink {
  _id: Types.ObjectId;
  connectionId: Types.ObjectId;
  externalId: string;
  facultyId: Types.ObjectId;
  lastSeenAt: Date;
}
const linkSchema = new Schema<IErpLink>(
  {
    connectionId: { type: Schema.Types.ObjectId, ref: 'ErpConnection', required: true },
    externalId: { type: String, required: true, maxlength: 120 },
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
    lastSeenAt: { type: Date, required: true },
  },
  { collection: 'erp_links' }
);
linkSchema.index({ connectionId: 1, externalId: 1 }, { unique: true });
export const ErpLink = tenantModel<IErpLink>('ErpLink', linkSchema);

/** References into the payroll system. Never amounts, bank or tax details. */
export interface IPayrollReference {
  _id: Types.ObjectId;
  facultyId: Types.ObjectId;
  employeeId: string;
  facultyName: string;
  payrollReference?: string;
  payGrade?: string;
  employmentCategory?: string;
  designationEffectiveDate?: Date;
  payrollStatus?: string;
  reconciliationReference?: string;
  connectionId: Types.ObjectId;
  connectionName: string;
  updatedAt: Date;
}
const short = { type: String, trim: true, maxlength: 80 };
const payrollSchema = new Schema<IPayrollReference>(
  {
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true, unique: true },
    employeeId: { type: String, required: true },
    facultyName: { type: String, required: true },
    payrollReference: short,
    payGrade: short,
    employmentCategory: short,
    designationEffectiveDate: Date,
    payrollStatus: short,
    reconciliationReference: short,
    connectionId: { type: Schema.Types.ObjectId, ref: 'ErpConnection', required: true },
    connectionName: { type: String, required: true },
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: 'payroll_references' }
);
export const PayrollReference = tenantModel<IPayrollReference>('PayrollReference', payrollSchema);
