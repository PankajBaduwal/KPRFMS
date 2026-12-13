import { Schema, Document, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * Minimal student master: only what is needed to link students to publications, patents,
 * projects and mentoring. It is deliberately not a student ERP (no marks, fees or contact
 * history). The register number is the institution's own student identifier.
 */
export const STUDENT_STATUS = { ACTIVE: 'ACTIVE', GRADUATED: 'GRADUATED', LEFT: 'LEFT' } as const;
export type StudentStatus = (typeof STUDENT_STATUS)[keyof typeof STUDENT_STATUS];

export interface IStudent extends Document {
  _id: Types.ObjectId;
  registerNumber: string;
  name: string;
  email?: string;
  programId: Types.ObjectId;
  programCode: string;
  departmentId: Types.ObjectId;
  /** Batch as "start-end", e.g. "2022-2026" */
  batch: string;
  admissionYear: number;
  section?: string;
  status: StudentStatus;
  /** Set when a graduated or departed student's personal details were erased (two-person approval) */
  personalDataErasedAt?: Date;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const studentSchema = new Schema<IStudent>(
  {
    registerNumber: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, trim: true, lowercase: true, maxlength: 160 },
    programId: { type: Schema.Types.ObjectId, ref: 'Program', required: true, index: true },
    programCode: { type: String, required: true, uppercase: true, trim: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    batch: { type: String, required: true, trim: true, match: /^\d{4}-\d{4}$/ },
    admissionYear: { type: Number, required: true, index: true },
    section: { type: String, trim: true, uppercase: true, maxlength: 10 },
    status: { type: String, enum: Object.values(STUDENT_STATUS), default: STUDENT_STATUS.ACTIVE, index: true },
    personalDataErasedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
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

studentSchema.index({ departmentId: 1, batch: 1 });
studentSchema.index({ name: 'text', registerNumber: 'text' });

export const Student = tenantModel<IStudent>('Student', studentSchema);
