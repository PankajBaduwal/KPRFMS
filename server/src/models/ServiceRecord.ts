import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * Official service of a faculty member at this institution: appointments, joining reports,
 * promotions, transfers, classification and status changes. One record per event, each with its
 * order, evidence and approvals. The profile's employment summary, the service timeline and the
 * classification history are all worked out from the approved records, so nothing is overwritten:
 * a correction is a new version and the old one stays as SUPERSEDED.
 *
 * Earlier employers stay under Faculty.experience.
 */
export const SERVICE_KINDS = [
  'INITIAL_APPOINTMENT',
  'JOINING',
  'CONTRACT_RENEWAL',
  'PROBATION_COMPLETION',
  'CONFIRMATION',
  'PROMOTION',
  'DESIGNATION_CHANGE',
  'TRANSFER',
  'CLASSIFICATION_CHANGE',
  'STATUS_CHANGE',
  'RESIGNATION',
  'RETIREMENT',
  'TERMINATION',
  'OTHER',
] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
/** Orders a faculty member joins (or reports for duty) against */
export const JOINABLE_KINDS: ServiceKind[] = ['INITIAL_APPOINTMENT', 'CONTRACT_RENEWAL', 'PROMOTION', 'TRANSFER'];
export const APPOINTMENT_KINDS: ServiceKind[] = ['INITIAL_APPOINTMENT', 'CONTRACT_RENEWAL'];
export const PROMOTION_KINDS: ServiceKind[] = ['PROMOTION', 'DESIGNATION_CHANGE', 'TRANSFER'];

export const EMPLOYMENT_STATUSES = ['AWAITING_JOINING', 'ACTIVE', 'ON_PROBATION', 'ON_CONTRACT', 'ON_LEAVE', 'SUSPENDED', 'RESIGNED', 'RETIRED', 'TERMINATED', 'TRANSFERRED'] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];
/** Statuses a status-change order may set; the others follow from their own kind of order */
export const SETTABLE_STATUSES: EmploymentStatus[] = ['ACTIVE', 'ON_PROBATION', 'ON_CONTRACT', 'ON_LEAVE', 'SUSPENDED'];
export const ENDED_STATUSES: EmploymentStatus[] = ['RESIGNED', 'RETIRED', 'TERMINATED', 'TRANSFERRED'];

export const SERVICE_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'RETURNED_FOR_CORRECTION', 'APPROVED', 'REJECTED', 'CANCELLED', 'SUPERSEDED'] as const;
export type ServiceRecordStatus = (typeof SERVICE_STATUSES)[number];
export const SERVICE_SOURCES = ['MANUAL', 'FACULTY', 'HRMS', 'IMPORT', 'MIGRATION'] as const;

export interface IStepApproval {
  step: number;
  label: string;
  by: Types.ObjectId;
  byName: string;
  role: string;
  comment?: string;
  at: Date;
}
export interface IServiceEvent {
  action: string;
  from?: string;
  to: string;
  by?: Types.ObjectId;
  byName: string;
  role: string;
  comment?: string;
  at: Date;
}

export interface IServiceRecord {
  _id: Types.ObjectId;
  kind: ServiceKind;
  /** Name of an institution-defined event (kind OTHER) */
  eventLabel?: string;
  facultyId: Types.ObjectId;
  userId: Types.ObjectId;
  /** The faculty member's department when the record was made; decides which HOD sees it */
  departmentId: Types.ObjectId;
  facultyName: string;
  employeeId: string;
  orderNumber?: string;
  orderDate?: Date;
  effectiveDate: Date;
  appointingAuthority?: string;
  appointmentType?: string;
  /** Faculty category code (master list FACULTY_CATEGORY) */
  classification?: string;
  contractStart?: Date;
  contractEnd?: Date;
  probationEnd?: Date;
  designation?: string;
  previousDesignation?: string;
  newDepartmentId?: Types.ObjectId;
  previousDepartmentId?: Types.ObjectId;
  promotionCategory?: string;
  /** Only where the institution has switched it on; shown to administrators, the Principal and the person */
  payLevel?: string;
  reportingOfficerId?: Types.ObjectId;
  reportingOfficerName?: string;
  workLocation?: string;
  newStatus?: EmploymentStatus;
  /** A transfer out of this institution ends service here */
  leavesInstitution?: boolean;
  /** JOINING: the order being joined */
  orderId?: Types.ObjectId;
  reportNumber?: string;
  remarks?: string;
  documentIds: Types.ObjectId[];
  status: ServiceRecordStatus;
  step: number;
  approvals: IStepApproval[];
  history: IServiceEvent[];
  version: number;
  groupId?: Types.ObjectId;
  supersedes?: Types.ObjectId;
  overlapReason?: string;
  source: (typeof SERVICE_SOURCES)[number];
  externalRef?: string;
  createdBy?: Types.ObjectId;
  createdByName: string;
  approvedAt?: Date;
  /** When the record took effect on the profile (empty for an approved order dated in the future) */
  appliedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const stepApprovalSchema = new Schema<IStepApproval>(
  {
    step: { type: Number, required: true },
    label: { type: String, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, required: true },
    role: { type: String, required: true },
    comment: { type: String, maxlength: 2000 },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);
export const serviceEventSchema = new Schema<IServiceEvent>(
  {
    action: { type: String, required: true },
    from: String,
    to: { type: String, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, required: true },
    role: { type: String, required: true },
    comment: { type: String, maxlength: 2000 },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const text = (max: number) => ({ type: String, trim: true, maxlength: max });
const schema = new Schema<IServiceRecord>(
  {
    kind: { type: String, enum: SERVICE_KINDS, required: true, index: true },
    eventLabel: text(120),
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
    facultyName: { type: String, required: true },
    employeeId: { type: String, required: true },
    orderNumber: text(120),
    orderDate: Date,
    effectiveDate: { type: Date, required: true },
    appointingAuthority: text(200),
    appointmentType: text(80),
    classification: text(40),
    contractStart: Date,
    contractEnd: Date,
    probationEnd: Date,
    designation: text(100),
    previousDesignation: text(100),
    newDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    previousDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    promotionCategory: text(80),
    payLevel: text(40),
    reportingOfficerId: { type: Schema.Types.ObjectId, ref: 'User' },
    reportingOfficerName: text(120),
    workLocation: text(200),
    newStatus: { type: String, enum: EMPLOYMENT_STATUSES },
    leavesInstitution: Boolean,
    orderId: { type: Schema.Types.ObjectId, ref: 'ServiceRecord', index: true },
    reportNumber: text(120),
    remarks: text(2000),
    documentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'DocumentRecord' }], default: [], index: true },
    status: { type: String, enum: SERVICE_STATUSES, default: 'DRAFT', index: true },
    step: { type: Number, default: 0 },
    approvals: { type: [stepApprovalSchema], default: [] },
    history: { type: [serviceEventSchema], default: [] },
    version: { type: Number, default: 1 },
    groupId: { type: Schema.Types.ObjectId, index: true },
    supersedes: { type: Schema.Types.ObjectId, ref: 'ServiceRecord' },
    overlapReason: text(500),
    source: { type: String, enum: SERVICE_SOURCES, default: 'MANUAL' },
    externalRef: text(120),
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: { type: String, required: true },
    approvedAt: Date,
    appliedAt: Date,
  },
  { timestamps: true, collection: 'service_records' }
);
schema.index({ facultyId: 1, status: 1, effectiveDate: 1 });
schema.index({ departmentId: 1, status: 1, kind: 1 });
schema.index({ status: 1, appliedAt: 1, effectiveDate: 1 });

export const ServiceRecord = tenantModel<IServiceRecord>('ServiceRecord', schema);

/** Who approves what, and which optional details the institution records */
export interface IApprovalStep {
  label: string;
  roles: string[];
}
export interface IServicePolicy {
  key: string;
  orderSteps: IApprovalStep[];
  joiningSteps: IApprovalStep[];
  contributionSteps: IApprovalStep[];
  /** An appointment counts only once its joining report is approved */
  joiningRequired: boolean;
  documentRequired: boolean;
  recordPayLevel: boolean;
  promotionCategories: string[];
  appointmentTypes: string[];
  eventTypes: string[];
  updatedByName?: string;
  updatedAt: Date;
}
export const DEFAULT_SERVICE_POLICY = {
  orderSteps: [{ label: 'Institution approval', roles: ['PRINCIPAL', 'ADMIN'] }],
  joiningSteps: [
    { label: 'Department verification', roles: ['HOD', 'DEAN', 'PRINCIPAL'] },
    { label: 'Institution approval', roles: ['ADMIN', 'PRINCIPAL'] },
  ],
  contributionSteps: [{ label: 'Academic verification', roles: ['HOD', 'DEAN', 'PRINCIPAL'] }],
  joiningRequired: true,
  documentRequired: true,
  recordPayLevel: false,
  promotionCategories: ['Regular promotion', 'CAS promotion', 'Designation upgrade', 'Internal designation change'],
  appointmentTypes: ['Permanent', 'Temporary', 'Ad hoc', 'Deputation', 'Honorary'],
  eventTypes: ['Additional charge', 'Study leave', 'Deputation'],
};
const stepSchema = new Schema<IApprovalStep>({ label: { type: String, required: true, trim: true, maxlength: 80 }, roles: [{ type: String, enum: ['HOD', 'DEAN', 'PRINCIPAL', 'ADMIN'] }] }, { _id: false });
const policySchema = new Schema<IServicePolicy>(
  {
    key: { type: String, default: 'default', unique: true },
    orderSteps: [stepSchema],
    joiningSteps: [stepSchema],
    contributionSteps: [stepSchema],
    joiningRequired: Boolean,
    documentRequired: Boolean,
    recordPayLevel: Boolean,
    promotionCategories: [String],
    appointmentTypes: [String],
    eventTypes: [String],
    updatedByName: String,
  },
  { timestamps: true, collection: 'service_policies' }
);
export const ServicePolicy = tenantModel<IServicePolicy>('ServicePolicy', policySchema);
