import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import './User.js';
import './Faculty.js';

/**
 * One faculty member's appraisal for one academic year under one policy. Scores are worked out
 * live from linked records; this document keeps what people did with them: the faculty member's
 * self-evaluation (a snapshot taken at submission), reviewers' comments and reasoned adjustments,
 * the signed-off result (frozen: later record edits never change it) and any appeal.
 */

export const SCORECARD_STATUSES = ['SUBMITTED', 'RETURNED', 'REVIEWED', 'SIGNED_OFF', 'APPEALED'] as const;
export type ScorecardStatus = (typeof SCORECARD_STATUSES)[number];

export interface IAdjustment {
  _id: Types.ObjectId;
  categoryKey: string;
  ruleKey?: string;
  delta: number;
  reason: string;
  by: Types.ObjectId;
  byName: string;
  role: string;
  at: Date;
}

export interface IScorecard {
  _id: Types.ObjectId;
  facultyId: Types.ObjectId;
  userId: Types.ObjectId;
  facultyName: string;
  departmentId?: Types.ObjectId;
  academicYear: string;
  lineageId: Types.ObjectId;
  /** The policy version the scorecard is assessed under (fixed at submission) */
  policyId: Types.ObjectId;
  policyVersion: number;
  status: ScorecardStatus;
  selfRemarks?: string;
  submitted?: Record<string, unknown>;
  submittedAt?: Date;
  final?: Record<string, unknown>;
  signedOffBy?: Types.ObjectId;
  signedOffByName?: string;
  signedOffAt?: Date;
  adjustments: Types.DocumentArray<IAdjustment & Types.Subdocument>;
  comments: Array<{ by: Types.ObjectId; byName: string; role: string; at: Date; text: string }>;
  appeals: Array<{
    _id: Types.ObjectId;
    reason: string;
    raisedAt: Date;
    status: 'OPEN' | 'UPHELD' | 'DISMISSED';
    decidedBy?: Types.ObjectId;
    decidedByName?: string;
    decidedAt?: Date;
    decision?: string;
  }>;
  history: Array<{ at: Date; by: Types.ObjectId; byName: string; role: string; action: string; comment?: string; total?: number }>;
  createdAt: Date;
  updatedAt: Date;
}

const person = { by: { type: Schema.Types.ObjectId, ref: 'User', required: true }, byName: String, role: String };

const scorecardSchema = new Schema<IScorecard>(
  {
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    facultyName: { type: String, required: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
    academicYear: { type: String, required: true, match: /^\d{4}-\d{4}$/ },
    lineageId: { type: Schema.Types.ObjectId, required: true },
    policyId: { type: Schema.Types.ObjectId, ref: 'AppraisalPolicy', required: true },
    policyVersion: { type: Number, required: true },
    status: { type: String, enum: SCORECARD_STATUSES, required: true, index: true },
    selfRemarks: { type: String, trim: true, maxlength: 3000 },
    submitted: { type: Schema.Types.Mixed },
    submittedAt: Date,
    final: { type: Schema.Types.Mixed },
    signedOffBy: { type: Schema.Types.ObjectId, ref: 'User' },
    signedOffByName: String,
    signedOffAt: Date,
    adjustments: {
      type: [{ categoryKey: { type: String, required: true }, ruleKey: String, delta: { type: Number, required: true }, reason: { type: String, required: true }, ...person, at: { type: Date, default: Date.now } }],
      default: [],
    },
    comments: { type: [{ _id: false, ...person, at: { type: Date, default: Date.now }, text: String }], default: [] },
    appeals: {
      type: [{ reason: String, raisedAt: Date, status: { type: String, enum: ['OPEN', 'UPHELD', 'DISMISSED'] }, decidedBy: { type: Schema.Types.ObjectId, ref: 'User' }, decidedByName: String, decidedAt: Date, decision: String }],
      default: [],
    },
    history: { type: [{ _id: false, ...person, at: { type: Date, default: Date.now }, action: String, comment: String, total: Number }], default: [] },
  },
  { timestamps: true, collection: 'appraisal_scorecards', minimize: false }
);
scorecardSchema.index({ facultyId: 1, academicYear: 1, lineageId: 1 }, { unique: true });
scorecardSchema.index({ academicYear: 1, lineageId: 1, status: 1 });

export const AppraisalScorecard = tenantModel<IScorecard>('AppraisalScorecard', scorecardSchema);
