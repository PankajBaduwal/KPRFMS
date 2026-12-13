import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import { ACTIVITY_LEVELS, ACTIVITY_MODES, ACTIVITY_TYPES, type ActivityLevel, type ActivityType } from './AcademicActivity.js';
import './Department.js';
import './Faculty.js';
import './User.js';

/**
 * A workshop, seminar, conference, FDP, STTP or training the institution organised. One coordinator
 * keeps the shared record; once verified, every participating faculty member's profile gets an entry
 * with their role (organiser, resource person, participant), so the event is recorded once.
 */
export const EVENT_STATUSES = ['PLANNED', 'COMPLETED', 'CANCELLED'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EVENT_VERIFICATION = ['DRAFT', 'SUBMITTED', 'VERIFIED', 'RETURNED_FOR_CORRECTION', 'REJECTED'] as const;
export type EventVerification = (typeof EVENT_VERIFICATION)[number];
export const TEAM_ROLES = ['COORDINATOR', 'CO_COORDINATOR', 'ORGANISING_SECRETARY', 'MEMBER'] as const;
export const EVENT_EXPENSE_HEADS = ['HONORARIUM', 'TRAVEL', 'VENUE', 'FOOD', 'PRINTING', 'MATERIALS', 'OTHER'] as const;

export interface IEventTeamMember {
  facultyId: Types.ObjectId;
  name: string;
  departmentId?: Types.ObjectId;
  role: (typeof TEAM_ROLES)[number];
}
export interface IResourcePerson {
  kind: 'FACULTY' | 'EXTERNAL';
  facultyId?: Types.ObjectId;
  name: string;
  designation?: string;
  affiliation?: string;
  topic?: string;
  sessionDate?: Date;
}

export interface IOrganisedEvent {
  _id: Types.ObjectId;
  title: string;
  eventType: ActivityType;
  level: ActivityLevel;
  mode: string;
  startDate: Date;
  endDate: Date;
  hours?: number;
  venue?: string;
  theme?: string;
  description?: string;
  academicYear: string;
  /** Department that organised it, and any co-organising departments */
  departmentId: Types.ObjectId;
  coOrganisingDepartmentIds: Types.ObjectId[];
  /** The coordinator who keeps the record */
  userId: Types.ObjectId;
  facultyId: Types.ObjectId;
  coordinatorName: string;
  /** Institutional approval to hold the event (office order / sanction) */
  approval: { reference?: string; approvedOn?: Date; documentUrl?: string };
  brochureUrl?: string;
  organisingTeam: IEventTeamMember[];
  resourcePersons: IResourcePerson[];
  /** Our own faculty who attended as participants */
  participantFaculty: Array<{ facultyId: Types.ObjectId; name: string; departmentId?: Types.ObjectId }>;
  participation: { registered?: number; attended?: number; internalFaculty?: number; students?: number; external?: number };
  attendanceUrl?: string;
  photoUrls: string[];
  sponsorships: Array<{ sponsor: string; amount: number; reference?: string }>;
  registrationIncome: number;
  expenditure: Array<{ head: (typeof EVENT_EXPENSE_HEADS)[number]; amount: number; note?: string }>;
  feedback: { responses?: number; averageScore?: number; scaleMax?: number; reportUrl?: string };
  finalReportUrl?: string;
  outcomes?: string;
  eventStatus: EventStatus;
  verificationStatus: EventVerification;
  submittedAt?: Date;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  reviewRemarks?: string;
  /** When the participants' profile entries were last brought in line with this record */
  profilesSyncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const money = { type: Number, min: 0, max: 1e10 };

const eventSchema = new Schema<IOrganisedEvent>(
  {
    title: { type: String, required: true, trim: true, maxlength: 300 },
    eventType: { type: String, enum: Object.values(ACTIVITY_TYPES), required: true, index: true },
    level: { type: String, enum: ACTIVITY_LEVELS, required: true },
    mode: { type: String, enum: Object.values(ACTIVITY_MODES), default: ACTIVITY_MODES.OFFLINE },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    hours: { type: Number, min: 0, max: 2000 },
    venue: { type: String, trim: true, maxlength: 200 },
    theme: { type: String, trim: true, maxlength: 300 },
    description: { type: String, trim: true, maxlength: 4000 },
    academicYear: { type: String, required: true, match: /^\d{4}-\d{4}$/, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    coOrganisingDepartmentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Department' }], default: [] },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true, index: true },
    coordinatorName: { type: String, required: true, trim: true },
    approval: {
      reference: { type: String, trim: true, maxlength: 120 },
      approvedOn: Date,
      documentUrl: { type: String, trim: true, maxlength: 500 },
    },
    brochureUrl: { type: String, trim: true, maxlength: 500 },
    organisingTeam: {
      type: [
        {
          _id: false,
          facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
          name: { type: String, required: true, trim: true },
          departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
          role: { type: String, enum: TEAM_ROLES, default: 'MEMBER' },
        },
      ],
      default: [],
    },
    resourcePersons: {
      type: [
        {
          _id: false,
          kind: { type: String, enum: ['FACULTY', 'EXTERNAL'], required: true },
          facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty' },
          name: { type: String, required: true, trim: true, maxlength: 150 },
          designation: { type: String, trim: true, maxlength: 150 },
          affiliation: { type: String, trim: true, maxlength: 200 },
          topic: { type: String, trim: true, maxlength: 300 },
          sessionDate: Date,
        },
      ],
      default: [],
    },
    participantFaculty: {
      type: [
        {
          _id: false,
          facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
          name: { type: String, required: true, trim: true },
          departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
        },
      ],
      default: [],
    },
    participation: {
      registered: { type: Number, min: 0 },
      attended: { type: Number, min: 0 },
      internalFaculty: { type: Number, min: 0 },
      students: { type: Number, min: 0 },
      external: { type: Number, min: 0 },
    },
    attendanceUrl: { type: String, trim: true, maxlength: 500 },
    photoUrls: { type: [String], default: [] },
    sponsorships: {
      type: [{ _id: false, sponsor: { type: String, required: true, trim: true, maxlength: 200 }, amount: { ...money, required: true }, reference: { type: String, trim: true, maxlength: 120 } }],
      default: [],
    },
    registrationIncome: { ...money, default: 0 },
    expenditure: {
      type: [{ _id: false, head: { type: String, enum: EVENT_EXPENSE_HEADS, required: true }, amount: { ...money, required: true }, note: { type: String, trim: true, maxlength: 200 } }],
      default: [],
    },
    feedback: {
      responses: { type: Number, min: 0 },
      averageScore: { type: Number, min: 0 },
      scaleMax: { type: Number, min: 1, max: 1000 },
      reportUrl: { type: String, trim: true, maxlength: 500 },
    },
    finalReportUrl: { type: String, trim: true, maxlength: 500 },
    outcomes: { type: String, trim: true, maxlength: 3000 },
    eventStatus: { type: String, enum: EVENT_STATUSES, default: 'PLANNED', index: true },
    verificationStatus: { type: String, enum: EVENT_VERIFICATION, default: 'DRAFT', index: true },
    submittedAt: Date,
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
    reviewRemarks: { type: String, trim: true, maxlength: 1000 },
    profilesSyncedAt: Date,
  },
  { timestamps: true, collection: 'organised_events' }
);
eventSchema.index({ departmentId: 1, verificationStatus: 1, academicYear: 1 });
eventSchema.index({ 'organisingTeam.facultyId': 1 });
eventSchema.index({ 'resourcePersons.facultyId': 1 });
eventSchema.index({ 'participantFaculty.facultyId': 1 });

export const OrganisedEvent = tenantModel<IOrganisedEvent>('OrganisedEvent', eventSchema);
