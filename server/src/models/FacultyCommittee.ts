import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import { workflowFields, type IWorkflowFields } from './dossierWorkflow.js';

/**
 * Committee service: membership, role and tenure, responsibilities, meetings attended, activity
 * reports and outcomes. Kept by the faculty member, verified by the HOD, Dean or Principal like
 * the other dossier records. Professional memberships, editorial roles and awards stay under
 * Achievements; certifications under Courses.
 */
export const COMMITTEE_TYPES = [
  'IQAC',
  'NAAC',
  'NBA',
  'NIRF',
  'EXAMINATION',
  'ADMISSION',
  'ACADEMIC_COUNCIL',
  'BOARD_OF_STUDIES',
  'ANTI_RAGGING',
  'GRIEVANCE',
  'INNOVATION_IIC',
  'DISCIPLINE',
  'PLACEMENT',
  'LIBRARY',
  'RESEARCH',
  'EVENT',
  'OTHER',
] as const;
export const COMMITTEE_LEVELS = ['DEPARTMENT', 'INSTITUTION', 'UNIVERSITY', 'STATE', 'NATIONAL', 'INTERNATIONAL'] as const;
export const COMMITTEE_ROLES = ['CHAIRPERSON', 'CONVENER', 'COORDINATOR', 'MEMBER_SECRETARY', 'MEMBER', 'EXTERNAL_EXPERT', 'OTHER'] as const;

export interface ICommitteeMeeting {
  date: Date;
  attended: boolean;
  notes?: string;
  minutesUrl?: string;
}
export interface ICommitteeReport {
  title: string;
  date: Date;
  url: string;
}

export interface IFacultyCommittee extends IWorkflowFields {
  _id: Types.ObjectId;
  /** Committee name */
  title: string;
  committeeType: (typeof COMMITTEE_TYPES)[number];
  level: (typeof COMMITTEE_LEVELS)[number];
  role: (typeof COMMITTEE_ROLES)[number];
  /** Appointing body, e.g. "Principal's office", "Anna University" */
  body?: string;
  appointmentReference?: string;
  startDate: Date;
  /** Empty while the membership continues */
  endDate?: Date;
  responsibilities?: string;
  meetings: ICommitteeMeeting[];
  reports: ICommitteeReport[];
  outcomes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const committeeSchema = new Schema<IFacultyCommittee>(
  {
    ...workflowFields(),
    title: { type: String, required: true, trim: true, maxlength: 200 },
    committeeType: { type: String, enum: COMMITTEE_TYPES, required: true, index: true },
    level: { type: String, enum: COMMITTEE_LEVELS, required: true },
    role: { type: String, enum: COMMITTEE_ROLES, required: true },
    body: { type: String, trim: true, maxlength: 200 },
    appointmentReference: { type: String, trim: true, maxlength: 120 },
    startDate: { type: Date, required: true },
    endDate: Date,
    responsibilities: { type: String, trim: true, maxlength: 3000 },
    meetings: {
      type: [
        {
          _id: false,
          date: { type: Date, required: true },
          attended: { type: Boolean, required: true },
          notes: { type: String, trim: true, maxlength: 1000 },
          minutesUrl: { type: String, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
    reports: {
      type: [
        {
          _id: false,
          title: { type: String, required: true, trim: true, maxlength: 200 },
          date: { type: Date, required: true },
          url: { type: String, required: true, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
    outcomes: { type: String, trim: true, maxlength: 3000 },
  },
  { timestamps: true, collection: 'faculty_committees' }
);
committeeSchema.index({ facultyId: 1, status: 1 });
committeeSchema.index({ departmentId: 1, status: 1 });

export const FacultyCommittee = tenantModel<IFacultyCommittee>('FacultyCommittee', committeeSchema);
