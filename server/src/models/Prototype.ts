import { Schema, Types } from 'mongoose';
import './Department.js';
import './User.js';
import './Faculty.js';
import { tenantModel } from '../tenancy/tenantModel.js';
import { linkedPersonSchema, type ILinkedPerson } from './linkedPerson.js';

/**
 * Prototype and product development: who built it, why, with what funding, how far it has got,
 * and the evidence (reports, designs, photos, test results, demonstrations, awards).
 * Patents and publications that came out of it are linked through ResearchLink.
 */
export const PROTOTYPE_STAGES = ['CONCEPT', 'DESIGN', 'PROOF_OF_CONCEPT', 'LAB_PROTOTYPE', 'FIELD_TESTED', 'PRODUCT', 'COMMERCIALISED'] as const;
export type PrototypeStage = (typeof PROTOTYPE_STAGES)[number];

export const PROTOTYPE_DOC_TYPES = ['TECHNICAL_REPORT', 'DESIGN_DOCUMENT', 'PHOTO', 'VIDEO', 'TEST_REPORT', 'VALIDATION_REPORT', 'DEMONSTRATION', 'AWARD', 'OTHER'] as const;
export type PrototypeDocType = (typeof PROTOTYPE_DOC_TYPES)[number];

export const PROTOTYPE_VERIFICATION = ['DRAFT', 'SUBMITTED', 'VERIFIED', 'RETURNED_FOR_CORRECTION', 'REJECTED'] as const;
export type PrototypeVerification = (typeof PROTOTYPE_VERIFICATION)[number];

export interface IPrototypeDocument {
  _id: Types.ObjectId;
  type: PrototypeDocType;
  title: string;
  url: string;
  addedAt: Date;
}

export interface IPrototypeDemo {
  _id: Types.ObjectId;
  date: Date;
  event: string;
  audience?: string;
  outcome?: string;
}

export interface IPrototypeAward {
  _id: Types.ObjectId;
  title: string;
  awardedBy: string;
  date: Date;
  evidenceUrl?: string;
}

export interface IPrototype {
  _id: Types.ObjectId;
  facultyId: Types.ObjectId;
  userId: Types.ObjectId;
  departmentId: Types.ObjectId;
  title: string;
  /** The institution's own project or reference number, if any */
  projectCode?: string;
  purpose: string;
  description?: string;
  team: ILinkedPerson[];
  teamMix?: string;
  /** Free text when not funded by a project recorded here (a funded project is linked instead) */
  fundingNote?: string;
  stage: PrototypeStage;
  stageHistory: Array<{ stage: PrototypeStage; at: Date; byName?: string }>;
  /** Technology readiness level, only accepted with evidence */
  trl?: number;
  trlEvidenceUrl?: string;
  startDate?: Date;
  completionDate?: Date;
  academicYear: string;
  documents: IPrototypeDocument[];
  demonstrations: IPrototypeDemo[];
  awards: IPrototypeAward[];
  verificationStatus: PrototypeVerification;
  submittedAt?: Date;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  reviewRemarks?: string;
  createdAt: Date;
  updatedAt: Date;
}

const prototypeSchema = new Schema<IPrototype>(
  {
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    projectCode: { type: String, trim: true, maxlength: 60 },
    purpose: { type: String, required: true, trim: true, maxlength: 1000 },
    description: { type: String, trim: true, maxlength: 4000 },
    team: { type: [linkedPersonSchema], default: [] },
    teamMix: { type: String },
    fundingNote: { type: String, trim: true, maxlength: 300 },
    stage: { type: String, enum: PROTOTYPE_STAGES, default: 'CONCEPT', index: true },
    stageHistory: {
      type: [{ _id: false, stage: { type: String, enum: PROTOTYPE_STAGES }, at: Date, byName: String }],
      default: [],
    },
    trl: { type: Number, min: 1, max: 9 },
    trlEvidenceUrl: { type: String, trim: true, maxlength: 500 },
    startDate: Date,
    completionDate: Date,
    academicYear: { type: String, required: true, index: true },
    documents: {
      type: [
        {
          type: { type: String, enum: PROTOTYPE_DOC_TYPES, default: 'OTHER' },
          title: { type: String, required: true, trim: true, maxlength: 200 },
          url: { type: String, required: true, trim: true, maxlength: 500 },
          addedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    demonstrations: {
      type: [
        {
          date: { type: Date, required: true },
          event: { type: String, required: true, trim: true, maxlength: 200 },
          audience: { type: String, trim: true, maxlength: 200 },
          outcome: { type: String, trim: true, maxlength: 500 },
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
    verificationStatus: { type: String, enum: PROTOTYPE_VERIFICATION, default: 'DRAFT', index: true },
    submittedAt: Date,
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: Date,
    reviewRemarks: { type: String, trim: true, maxlength: 1000 },
  },
  { timestamps: true }
);

export const Prototype = tenantModel<IPrototype>('Prototype', prototypeSchema);
