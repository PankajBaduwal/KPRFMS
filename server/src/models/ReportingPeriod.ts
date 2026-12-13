import { Schema, Document, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * Reporting periods: the months, quarters, half-years and years an institution reports on.
 * Each institution sets its own quarter dates (academic or calendar). Dates are whole days,
 * stored as UTC midnight; a period includes both its start and end day.
 * Later phases attach approved report snapshots and targets to these periods.
 */
export const PERIOD_TYPES = {
  MONTH: 'MONTH',
  QUARTER: 'QUARTER',
  HALF_YEAR: 'HALF_YEAR',
  ACADEMIC_YEAR: 'ACADEMIC_YEAR',
  CALENDAR_YEAR: 'CALENDAR_YEAR',
  CUSTOM: 'CUSTOM',
} as const;

export type PeriodType = (typeof PERIOD_TYPES)[keyof typeof PERIOD_TYPES];

export const PERIOD_SCHEMES = { ACADEMIC: 'ACADEMIC', CALENDAR: 'CALENDAR' } as const;
export type PeriodScheme = (typeof PERIOD_SCHEMES)[keyof typeof PERIOD_SCHEMES];

export interface IReportingPeriod extends Document {
  _id: Types.ObjectId;
  name: string;
  type: PeriodType;
  scheme?: PeriodScheme;
  academicYear?: string;
  startDate: Date;
  endDate: Date;
  /** When the internal report for this period is due */
  reportDueDate?: Date;
  status: 'OPEN' | 'CLOSED';
  note?: string;
  createdBy?: Types.ObjectId;
  closedAt?: Date;
  closedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const reportingPeriodSchema = new Schema<IReportingPeriod>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    type: { type: String, enum: Object.values(PERIOD_TYPES), required: true, index: true },
    scheme: { type: String, enum: Object.values(PERIOD_SCHEMES) },
    academicYear: { type: String, trim: true, index: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    reportDueDate: { type: Date },
    status: { type: String, enum: ['OPEN', 'CLOSED'], default: 'OPEN', index: true },
    note: { type: String, trim: true, maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedAt: { type: Date },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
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

reportingPeriodSchema.index({ type: 1, startDate: 1, endDate: 1 }, { unique: true });

export const ReportingPeriod = tenantModel<IReportingPeriod>('ReportingPeriod', reportingPeriodSchema);
