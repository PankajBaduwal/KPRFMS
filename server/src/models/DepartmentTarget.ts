import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import type { Metric, IRuleFilter } from './AppraisalPolicy.js';

/**
 * A department's (or the institution's) target for an academic year, e.g. "12 Scopus journal
 * papers" or "₹50 lakh sponsored research". Progress is read live from verified records, with
 * records still awaiting verification shown separately.
 */
export interface IDepartmentTarget {
  _id: Types.ObjectId;
  academicYear: string;
  /** Empty: an institution-wide target */
  departmentId?: Types.ObjectId;
  label: string;
  metric: Metric;
  filter: IRuleFilter;
  aggregate: string;
  eligibility?: { designations?: string[] };
  target: number;
  note?: string;
  createdBy: Types.ObjectId;
  createdByName: string;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IDepartmentTarget>(
  {
    academicYear: { type: String, required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
    label: { type: String, required: true, trim: true, maxlength: 200 },
    metric: { type: String, required: true },
    filter: { type: Schema.Types.Mixed, default: {} },
    aggregate: { type: String, required: true },
    eligibility: { type: Schema.Types.Mixed },
    target: { type: Number, required: true, min: 0 },
    note: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
    updatedByName: String,
  },
  { timestamps: true, collection: 'department_targets', minimize: false }
);

export const DepartmentTarget = tenantModel<IDepartmentTarget>('DepartmentTarget', schema);
