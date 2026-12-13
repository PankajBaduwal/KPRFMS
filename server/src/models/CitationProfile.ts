import { Schema, Document, Types } from 'mongoose';
import './Faculty.js';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * A faculty member's author profile in one citation database, with dated snapshots.
 * Scopus, Web of Science and Google Scholar are separate profiles and are never added together.
 * Snapshots are never edited: a correction is a new snapshot that names the one it corrects.
 */
export const CITATION_SOURCES = ['SCOPUS', 'WOS', 'GOOGLE_SCHOLAR'] as const;
export type CitationSource = (typeof CITATION_SOURCES)[number];

export const SNAPSHOT_METHODS = ['MANUAL', 'LICENSED_EXPORT', 'API'] as const;
export const SNAPSHOT_VERIFICATION = ['PENDING', 'VERIFIED', 'REJECTED'] as const;

export interface ICitationSnapshot {
  _id: Types.ObjectId;
  asOf: Date;
  documents: number;
  citations: number;
  citationsExcludingSelf?: number;
  hIndex: number;
  hIndexExcludingSelf?: number;
  i10Index?: number;
  /** Citations received in each calendar year, as reported by the source */
  byYear: Array<{ year: number; citations: number }>;
  method: (typeof SNAPSHOT_METHODS)[number];
  evidenceUrl?: string;
  coverageNote?: string;
  enteredBy: Types.ObjectId;
  enteredByName: string;
  enteredAt: Date;
  verification: (typeof SNAPSHOT_VERIFICATION)[number];
  verifiedBy?: Types.ObjectId;
  verifiedByName?: string;
  verifiedAt?: Date;
  verificationRemarks?: string;
  correctsSnapshotId?: Types.ObjectId;
  correctionReason?: string;
}

export interface ICitationProfile extends Document {
  _id: Types.ObjectId;
  facultyId: Types.ObjectId;
  departmentId: Types.ObjectId;
  source: CitationSource;
  authorIdentifier: string;
  profileUrl?: string;
  snapshots: Types.DocumentArray<ICitationSnapshot & Types.Subdocument>;
  createdAt: Date;
  updatedAt: Date;
}

const snapshotSchema = new Schema<ICitationSnapshot>({
  asOf: { type: Date, required: true },
  documents: { type: Number, required: true, min: 0 },
  citations: { type: Number, required: true, min: 0 },
  citationsExcludingSelf: { type: Number, min: 0 },
  hIndex: { type: Number, required: true, min: 0 },
  hIndexExcludingSelf: { type: Number, min: 0 },
  i10Index: { type: Number, min: 0 },
  byYear: {
    type: [new Schema({ year: { type: Number, required: true, min: 1950, max: 2100 }, citations: { type: Number, required: true, min: 0 } }, { _id: false })],
    default: [],
  },
  method: { type: String, enum: SNAPSHOT_METHODS, default: 'MANUAL' },
  evidenceUrl: { type: String, trim: true, maxlength: 500 },
  coverageNote: { type: String, trim: true, maxlength: 500 },
  enteredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  enteredByName: { type: String, required: true },
  enteredAt: { type: Date, default: Date.now },
  verification: { type: String, enum: SNAPSHOT_VERIFICATION, default: 'PENDING' },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  verifiedByName: String,
  verifiedAt: Date,
  verificationRemarks: { type: String, trim: true, maxlength: 500 },
  correctsSnapshotId: { type: Schema.Types.ObjectId },
  correctionReason: { type: String, trim: true, maxlength: 500 },
});

const citationProfileSchema = new Schema<ICitationProfile>(
  {
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    source: { type: String, enum: CITATION_SOURCES, required: true },
    authorIdentifier: { type: String, required: true, trim: true, maxlength: 100 },
    profileUrl: { type: String, trim: true, maxlength: 500 },
    snapshots: { type: [snapshotSchema], default: [] },
  },
  { timestamps: true }
);

citationProfileSchema.index({ facultyId: 1, source: 1 }, { unique: true });
citationProfileSchema.index({ source: 1, authorIdentifier: 1 });

export const CitationProfile = tenantModel<ICitationProfile>('CitationProfile', citationProfileSchema);
