import { Schema, Document, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * Delegated access: an HOD, Dean, Principal or Admin lets a named faculty member act for them
 * for a limited time, in named departments. Every action taken under a delegation is recorded
 * with the delegation's id, so the approval history shows who verified and on whose authority.
 */
export const DELEGATION_CAPABILITIES = {
  /** Verify (approve, return, reject) submitted research and activity records */
  VERIFY_RECORDS: 'VERIFY_RECORDS',
  /** Act as accreditation coordinator: prepare and export faculty-related accreditation reports with their evidence */
  ACCREDITATION_REPORTS: 'ACCREDITATION_REPORTS',
} as const;

export type DelegationCapability = (typeof DELEGATION_CAPABILITIES)[keyof typeof DELEGATION_CAPABILITIES];

/**
 * Approval-queue record types a delegate may verify. Leave, attendance corrections and
 * appraisals stay with academic leadership (they are confidential or personnel decisions).
 */
export const DELEGABLE_RECORD_TYPES = [
  'PUBLICATION',
  'PROJECT',
  'ACADEMIC_ACTIVITY',
  'PATENT',
  'COPYRIGHT',
  'CONSULTANCY',
  'STUDENT_PROJECT',
  'PROTOTYPE',
  'ORGANISED_EVENT',
  'STUDENT_FEEDBACK',
  'CONTRIBUTION',
] as const;
/**
 * A delegation that names no record types covers these. CONTRIBUTION was added later and must be
 * named, so delegations already granted did not quietly become wider.
 */
export const DEFAULT_DELEGATED_TYPES = DELEGABLE_RECORD_TYPES.filter((t) => t !== 'CONTRIBUTION');

export type DelegableRecordType = (typeof DELEGABLE_RECORD_TYPES)[number];

export const DELEGATION_STATUS = { ACTIVE: 'ACTIVE', REVOKED: 'REVOKED' } as const;
export type DelegationStatus = (typeof DELEGATION_STATUS)[keyof typeof DELEGATION_STATUS];

export interface IDelegation extends Document {
  _id: Types.ObjectId;
  delegateUserId: Types.ObjectId;
  delegateName: string;
  delegateEmployeeId?: string;
  capability: DelegationCapability;
  departmentIds: Types.ObjectId[];
  /** Empty means every delegable record type */
  recordTypes: DelegableRecordType[];
  startsAt: Date;
  endsAt: Date;
  reason: string;
  grantedBy: Types.ObjectId;
  grantedByName: string;
  grantedByRole: string;
  status: DelegationStatus;
  revokedAt?: Date;
  revokedBy?: Types.ObjectId;
  revokedByName?: string;
  revokeReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const delegationSchema = new Schema<IDelegation>(
  {
    delegateUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    delegateName: { type: String, required: true, trim: true },
    delegateEmployeeId: { type: String, trim: true },
    capability: { type: String, enum: Object.values(DELEGATION_CAPABILITIES), required: true },
    departmentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Department' }],
      validate: { validator: (v: unknown[]) => Array.isArray(v) && v.length > 0, message: 'Choose at least one department.' },
    },
    recordTypes: { type: [{ type: String, enum: DELEGABLE_RECORD_TYPES }], default: [] },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    grantedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    grantedByName: { type: String, required: true },
    grantedByRole: { type: String, required: true },
    status: { type: String, enum: Object.values(DELEGATION_STATUS), default: DELEGATION_STATUS.ACTIVE, index: true },
    revokedAt: { type: Date },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    revokedByName: { type: String },
    revokeReason: { type: String, trim: true, maxlength: 500 },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

delegationSchema.index({ delegateUserId: 1, status: 1, endsAt: 1 });
delegationSchema.index({ departmentIds: 1, status: 1 });

export const Delegation = tenantModel<IDelegation>('Delegation', delegationSchema);
