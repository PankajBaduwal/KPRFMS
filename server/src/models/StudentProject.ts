import { Schema, Document, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';

export const STUDENT_PROJECT_STATUS = {
  PROPOSED: 'PROPOSED',
  APPROVED: 'APPROVED',
  ONGOING: 'ONGOING',
  SUBMITTED: 'SUBMITTED',
  UNDER_REVIEW: 'UNDER_REVIEW',
  COMPLETED: 'COMPLETED',
} as const;

/** What kind of work it is, separate from the degree level in projectType */
export const STUDENT_PROJECT_CATEGORIES = ['MINI', 'CAPSTONE', 'INNOVATIVE', 'RESEARCH'] as const;
export type StudentProjectCategory = (typeof STUDENT_PROJECT_CATEGORIES)[number];

export interface IProgressMeeting {
  _id: Types.ObjectId;
  date: Date;
  mode?: 'IN_PERSON' | 'ONLINE';
  notes: string;
  attendees: string[];
  nextSteps?: string;
}

export interface IStudentProjectExpo {
  _id: Types.ObjectId;
  event: string;
  date: Date;
  level?: 'DEPARTMENT' | 'INSTITUTION' | 'STATE' | 'NATIONAL' | 'INTERNATIONAL';
  result?: string;
}

export interface IStudentProjectAward {
  _id: Types.ObjectId;
  title: string;
  awardedBy: string;
  date: Date;
  evidenceUrl?: string;
}

export type StudentProjectStatus =
  (typeof STUDENT_PROJECT_STATUS)[keyof typeof STUDENT_PROJECT_STATUS];

export const STUDENT_PROJECT_TYPES = {
  UG: 'UG',
  PG: 'PG',
  MINI_PROJECT: 'MINI_PROJECT',
  CAPSTONE: 'CAPSTONE',
  INTERNSHIP: 'INTERNSHIP',
  OTHER: 'OTHER',
} as const;

export type StudentProjectType =
  (typeof STUDENT_PROJECT_TYPES)[keyof typeof STUDENT_PROJECT_TYPES];

export interface IStudentProjectDoc extends Document {
  _id: Types.ObjectId;
  projectTitle: string;
  projectType: StudentProjectType;
  department: string;
  departmentId: Types.ObjectId;
  batch: string;
  section: string;
  academicYear: string;
  teamMembers: string[];
  registerNumbers: string[];
  guide: string;
  guideFacultyId: Types.ObjectId;
  guideUserId: Types.ObjectId;
  coGuide?: string;
  coGuideFacultyId?: Types.ObjectId;
  startDate: Date;
  submissionDate?: Date;
  status: StudentProjectStatus;
  publication?: string;
  patent?: string;
  industryCollaboration?: string;
  document?: string;
  remarks?: string;
  category?: StudentProjectCategory;
  objectives?: string;
  endDate?: Date;
  /** The team, linked to the student master (register number, programme, batch) */
  students: Array<{ studentId: Types.ObjectId; registerNumber: string; name: string; programCode?: string }>;
  progressMeetings: IProgressMeeting[];
  assessment?: { outcome?: string; grade?: string; score?: number; assessedOn?: Date };
  reportUrl?: string;
  evidenceUrls: string[];
  expos: IStudentProjectExpo[];
  awards: IStudentProjectAward[];
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  reviewRemarks?: string;
  createdAt: Date;
  updatedAt: Date;
}

const studentProjectSchema = new Schema<IStudentProjectDoc>(
  {
    projectTitle: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    projectType: {
      type: String,
      enum: Object.values(STUDENT_PROJECT_TYPES),
      default: STUDENT_PROJECT_TYPES.CAPSTONE,
      required: true,
      index: true,
    },
    department: {
      type: String,
      required: true,
      trim: true,
    },
    departmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      required: true,
      index: true,
    },
    batch: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    section: {
      type: String,
      required: true,
      trim: true,
    },
    academicYear: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    teamMembers: {
      type: [String],
      required: true,
      validate: [(val: string[]) => val.length > 0, 'At least one team member is required'],
    },
    registerNumbers: {
      type: [String],
      required: true,
      validate: [(val: string[]) => val.length > 0, 'At least one register number is required'],
      index: true,
    },
    guide: {
      type: String,
      required: true,
      trim: true,
    },
    guideFacultyId: {
      type: Schema.Types.ObjectId,
      ref: 'Faculty',
      required: true,
      index: true,
    },
    guideUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    coGuide: {
      type: String,
      trim: true,
    },
    coGuideFacultyId: {
      type: Schema.Types.ObjectId,
      ref: 'Faculty',
    },
    startDate: {
      type: Date,
      required: true,
    },
    submissionDate: {
      type: Date,
    },
    status: {
      type: String,
      enum: Object.values(STUDENT_PROJECT_STATUS),
      default: STUDENT_PROJECT_STATUS.PROPOSED,
      required: true,
      index: true,
    },
    publication: {
      type: String,
      trim: true,
    },
    patent: {
      type: String,
      trim: true,
    },
    industryCollaboration: {
      type: String,
      trim: true,
    },
    document: {
      type: String,
      trim: true,
    },
    remarks: {
      type: String,
      trim: true,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    reviewedAt: {
      type: Date,
    },
    reviewRemarks: {
      type: String,
      trim: true,
    },
    category: { type: String, enum: STUDENT_PROJECT_CATEGORIES, index: true },
    objectives: { type: String, trim: true, maxlength: 3000 },
    endDate: Date,
    students: {
      type: [
        {
          _id: false,
          studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
          registerNumber: { type: String, required: true, trim: true },
          name: { type: String, required: true, trim: true },
          programCode: { type: String, trim: true },
        },
      ],
      default: [],
    },
    progressMeetings: {
      type: [
        {
          date: { type: Date, required: true },
          mode: { type: String, enum: ['IN_PERSON', 'ONLINE'] },
          notes: { type: String, required: true, trim: true, maxlength: 2000 },
          attendees: { type: [String], default: [] },
          nextSteps: { type: String, trim: true, maxlength: 1000 },
        },
      ],
      default: [],
    },
    assessment: {
      outcome: { type: String, trim: true, maxlength: 1000 },
      grade: { type: String, trim: true, maxlength: 20 },
      score: { type: Number, min: 0, max: 100 },
      assessedOn: Date,
    },
    reportUrl: { type: String, trim: true, maxlength: 500 },
    evidenceUrls: { type: [String], default: [] },
    expos: {
      type: [
        {
          event: { type: String, required: true, trim: true, maxlength: 200 },
          date: { type: Date, required: true },
          level: { type: String, enum: ['DEPARTMENT', 'INSTITUTION', 'STATE', 'NATIONAL', 'INTERNATIONAL'] },
          result: { type: String, trim: true, maxlength: 200 },
        },
      ],
      default: [],
    },
    awards: {
      type: [
        {
          title: { type: String, required: true, trim: true, maxlength: 200 },
          awardedBy: { type: String, required: true, trim: true, maxlength: 200 },
          date: { type: Date, required: true },
          evidenceUrl: { type: String, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

studentProjectSchema.index({ guideFacultyId: 1, academicYear: 1 });
studentProjectSchema.index({ departmentId: 1, academicYear: 1, status: 1 });
studentProjectSchema.index({
  projectTitle: 'text',
  teamMembers: 'text',
  registerNumbers: 'text',
  industryCollaboration: 'text',
});

export const StudentProject = tenantModel<IStudentProjectDoc>(
  'StudentProject',
  studentProjectSchema
);
