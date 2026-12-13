import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * A report frozen at a point in time: a period report (month, quarter, half-year, year, custom)
 * or an accreditation report. Once approved its data never changes: a later correction is a new
 * version that supersedes it, and the old version stays readable. A hash of the data, taken when
 * it is generated, lets anyone check that an approved snapshot is exactly as it was approved.
 */
export const SNAPSHOT_KINDS = ['PERIOD', 'ACCREDITATION'] as const;
export type SnapshotKind = (typeof SNAPSHOT_KINDS)[number];
export const SNAPSHOT_STATUSES = ['DRAFT', 'APPROVED', 'SUPERSEDED'] as const;
export type SnapshotStatus = (typeof SNAPSHOT_STATUSES)[number];

export interface ISnapshotEvent {
  at: Date;
  by: Types.ObjectId;
  byName: string;
  role: string;
  action: 'GENERATED' | 'REFRESHED' | 'APPROVED' | 'SUPERSEDED' | 'CORRECTION_STARTED';
  comment?: string;
}

export interface IReportSnapshot {
  _id: Types.ObjectId;
  kind: SnapshotKind;
  title: string;
  /** Same report, same scope: versions of one snapshot share this key */
  lineageKey: string;
  version: number;
  status: SnapshotStatus;
  periodId?: Types.ObjectId;
  periodName?: string;
  startDate?: Date;
  endDate?: Date;
  academicYear?: string;
  templateId?: Types.ObjectId;
  templateVersion?: number;
  departmentId?: Types.ObjectId;
  programmeId?: Types.ObjectId;
  scopeName: string;
  data: Record<string, unknown>;
  dataHash: string;
  generatedAt: Date;
  generatedBy: Types.ObjectId;
  generatedByName: string;
  approvedAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  /** Why this version corrects the previous one */
  correctionReason?: string;
  previousId?: Types.ObjectId;
  supersededAt?: Date;
  supersededById?: Types.ObjectId;
  history: ISnapshotEvent[];
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IReportSnapshot>(
  {
    kind: { type: String, enum: SNAPSHOT_KINDS, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    lineageKey: { type: String, required: true, index: true },
    version: { type: Number, required: true, min: 1 },
    status: { type: String, enum: SNAPSHOT_STATUSES, default: 'DRAFT', index: true },
    periodId: { type: Schema.Types.ObjectId, ref: 'ReportingPeriod', index: true },
    periodName: String,
    startDate: Date,
    endDate: Date,
    academicYear: { type: String, index: true },
    templateId: { type: Schema.Types.ObjectId, ref: 'AccreditationTemplate' },
    templateVersion: Number,
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
    programmeId: { type: Schema.Types.ObjectId, ref: 'Program' },
    scopeName: { type: String, required: true },
    data: { type: Schema.Types.Mixed, required: true },
    dataHash: { type: String, required: true },
    generatedAt: { type: Date, required: true },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    generatedByName: { type: String, required: true },
    approvedAt: Date,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    correctionReason: { type: String, trim: true, maxlength: 1000 },
    previousId: { type: Schema.Types.ObjectId, ref: 'ReportSnapshot' },
    supersededAt: Date,
    supersededById: { type: Schema.Types.ObjectId, ref: 'ReportSnapshot' },
    history: [{ _id: false, at: Date, by: Schema.Types.ObjectId, byName: String, role: String, action: String, comment: String }],
  },
  { timestamps: true, collection: 'report_snapshots', minimize: false }
);

schema.index({ lineageKey: 1, version: 1 }, { unique: true });

/** An approved (or superseded) snapshot's data and hash can never be rewritten */
schema.pre('save', async function () {
  if (this.isNew) return;
  if (!this.isModified('data') && !this.isModified('dataHash') && !this.isModified('generatedAt')) return;
  const before = await (this.constructor as typeof ReportSnapshot).findById(this._id).select('status').lean();
  if (before && before.status !== 'DRAFT') throw new Error('An approved report snapshot cannot be changed; start a corrected version instead.');
});
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate'] as const) {
  schema.pre(op, function () {
    const u = (this.getUpdate() ?? {}) as Record<string, unknown>;
    const set = { ...(u.$set as object), ...u } as Record<string, unknown>;
    if ('data' in set || 'dataHash' in set) {
      const f = this.getFilter() as Record<string, unknown>;
      if (f.status !== 'DRAFT') throw new Error('Report snapshot data can only be replaced on a draft, through the snapshot service.');
    }
  });
}

export const ReportSnapshot = tenantModel<IReportSnapshot>('ReportSnapshot', schema);
