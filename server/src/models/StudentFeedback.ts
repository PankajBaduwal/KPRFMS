import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import './Department.js';
import './Faculty.js';
import './User.js';

/**
 * Student feedback is stored as aggregate scores only (an average and a response count per course
 * or semester), never as identifiable student responses. Scores come from the ERP, an Excel sheet
 * or are entered by hand, and count once an authorised HOD, Dean or Principal has approved them.
 */

// ---------------- Rating scales ----------------
export const SCALE_STATUSES = ['ACTIVE', 'PROPOSED', 'RETIRED'] as const;
export interface IFeedbackScale {
  _id: Types.ObjectId;
  name: string;
  min: number;
  max: number;
  description?: string;
  /** Empty: usable across the institution; set: proposed for one department */
  departmentId?: Types.ObjectId;
  status: (typeof SCALE_STATUSES)[number];
  isDefault: boolean;
  proposedBy?: Types.ObjectId;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
const scaleSchema = new Schema<IFeedbackScale>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    min: { type: Number, required: true, min: 0 },
    max: { type: Number, required: true, min: 1, max: 1000 },
    description: { type: String, trim: true, maxlength: 300 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    status: { type: String, enum: SCALE_STATUSES, default: 'PROPOSED', index: true },
    isDefault: { type: Boolean, default: false },
    proposedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
  },
  { timestamps: true, collection: 'feedback_scales' }
);
export const FeedbackScale = tenantModel<IFeedbackScale>('FeedbackScale', scaleSchema);

// ---------------- Policy (one per institution) ----------------
export interface IFeedbackPolicy {
  _id: Types.ObjectId;
  key: 'default';
  /** Relative weight of theory, lab and overall scores when combining them */
  componentWeights: { THEORY: number; LAB: number; OVERALL: number };
  /** Scores from fewer responses than this are shown but not counted in the verified average */
  minResponses: number;
  updatedBy?: Types.ObjectId;
  updatedAt: Date;
}
const policySchema = new Schema<IFeedbackPolicy>(
  {
    key: { type: String, default: 'default', unique: true },
    componentWeights: {
      THEORY: { type: Number, min: 0, max: 100, default: 1 },
      LAB: { type: Number, min: 0, max: 100, default: 1 },
      OVERALL: { type: Number, min: 0, max: 100, default: 1 },
    },
    minResponses: { type: Number, min: 0, max: 10000, default: 10 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'feedback_policy' }
);
export const FeedbackPolicy = tenantModel<IFeedbackPolicy>('FeedbackPolicy', policySchema);

// ---------------- Feedback scores ----------------
export const FEEDBACK_COMPONENTS = ['THEORY', 'LAB', 'OVERALL'] as const;
export type FeedbackComponent = (typeof FEEDBACK_COMPONENTS)[number];
export const FEEDBACK_TERMS = ['ODD', 'EVEN', 'SUMMER'] as const;
export const FEEDBACK_SOURCES = ['MANUAL', 'EXCEL', 'ERP'] as const;
export const FEEDBACK_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export interface IFeedbackHistory {
  at: Date;
  by: Types.ObjectId;
  byName: string;
  action: 'ENTERED' | 'IMPORTED' | 'CHANGED' | 'APPROVED' | 'REJECTED';
  average?: number;
  responses?: number;
  comment?: string;
}

export interface IStudentFeedback {
  _id: Types.ObjectId;
  facultyId: Types.ObjectId;
  userId: Types.ObjectId;
  facultyName: string;
  employeeId: string;
  departmentId: Types.ObjectId;
  academicYear: string;
  term: (typeof FEEDBACK_TERMS)[number];
  semesterNumber?: number;
  /** Empty for a semester-level score that covers all the faculty member's courses */
  courseCode: string;
  courseName?: string;
  component: FeedbackComponent;
  scaleId: Types.ObjectId;
  scaleName: string;
  scaleMin: number;
  scaleMax: number;
  average: number;
  /** The average on a 0–100 scale, so different scales can be combined */
  percent: number;
  responseCount: number;
  source: (typeof FEEDBACK_SOURCES)[number];
  sourceRef?: string;
  reportUrl?: string;
  status: FeedbackStatus;
  enteredBy: Types.ObjectId;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  remarks?: string;
  history: IFeedbackHistory[];
  createdAt: Date;
  updatedAt: Date;
}

const feedbackSchema = new Schema<IStudentFeedback>(
  {
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    facultyName: { type: String, required: true, trim: true },
    employeeId: { type: String, required: true, trim: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    academicYear: { type: String, required: true, match: /^\d{4}-\d{4}$/, index: true },
    term: { type: String, enum: FEEDBACK_TERMS, required: true },
    semesterNumber: { type: Number, min: 1, max: 12 },
    courseCode: { type: String, trim: true, uppercase: true, maxlength: 30, default: '' },
    courseName: { type: String, trim: true, maxlength: 200 },
    component: { type: String, enum: FEEDBACK_COMPONENTS, required: true },
    scaleId: { type: Schema.Types.ObjectId, ref: 'FeedbackScale', required: true },
    scaleName: { type: String, required: true },
    scaleMin: { type: Number, required: true },
    scaleMax: { type: Number, required: true },
    average: { type: Number, required: true },
    percent: { type: Number, required: true, min: 0, max: 100 },
    responseCount: { type: Number, required: true, min: 1 },
    source: { type: String, enum: FEEDBACK_SOURCES, required: true },
    sourceRef: { type: String, trim: true, maxlength: 200 },
    reportUrl: { type: String, trim: true, maxlength: 500 },
    status: { type: String, enum: FEEDBACK_STATUSES, default: 'PENDING_APPROVAL', index: true },
    enteredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    remarks: { type: String, trim: true, maxlength: 1000 },
    history: {
      type: [
        {
          _id: false,
          at: { type: Date, default: Date.now },
          by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          byName: { type: String, required: true },
          action: { type: String, required: true },
          average: Number,
          responses: Number,
          comment: { type: String, maxlength: 1000 },
        },
      ],
      default: [],
    },
  },
  { timestamps: true, collection: 'student_feedback' }
);
// One score per faculty member, term, course and component
feedbackSchema.index({ facultyId: 1, academicYear: 1, term: 1, courseCode: 1, component: 1 }, { unique: true });
feedbackSchema.index({ departmentId: 1, academicYear: 1, status: 1 });

export const StudentFeedback = tenantModel<IStudentFeedback>('StudentFeedback', feedbackSchema);
