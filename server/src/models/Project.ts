import { Schema, Document, Types } from 'mongoose';
import './Department.js';
import './User.js';
import './Faculty.js';
import { tenantModel } from '../tenancy/tenantModel.js';
import { FUNDING_STATUS, VERIFICATION, initialVerification, type VerificationStatus } from '../services/funding-lifecycle.js';

// Funding lifecycle (see services/funding-lifecycle.ts for meanings and transition rules)
export const PROJECT_STATUS = FUNDING_STATUS;

export type ProjectStatus = (typeof PROJECT_STATUS)[keyof typeof PROJECT_STATUS];

/** Internal seed money from the institution, or an external sponsored project */
export const GRANT_CATEGORIES = ['SPONSORED', 'SEED'] as const;
export type GrantCategory = (typeof GRANT_CATEGORIES)[number];

/** Grant-specific expenditure heads only: this is not institutional accounting */
export const EXPENDITURE_HEADS = ['EQUIPMENT', 'CONSUMABLES', 'MANPOWER', 'TRAVEL', 'CONTINGENCY', 'OVERHEAD', 'OTHER'] as const;
export type ExpenditureHead = (typeof EXPENDITURE_HEADS)[number];

export const MILESTONE_KINDS = ['MILESTONE', 'PROGRESS_REPORT', 'FINAL_REPORT', 'UTILISATION_CERTIFICATE', 'EXPENDITURE_STATEMENT'] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];

export interface IGrantInstalment {
  _id: Types.ObjectId;
  label: string;
  dueDate?: Date;
  amount: number;
  releasedOn?: Date;
  releasedAmount?: number;
  reference?: string;
  evidenceUrl?: string;
}

export interface IGrantMilestone {
  _id: Types.ObjectId;
  kind: MilestoneKind;
  title: string;
  dueDate: Date;
  completedOn?: Date;
  evidenceUrl?: string;
  note?: string;
}

export interface IGrantExpenditure {
  _id: Types.ObjectId;
  head: ExpenditureHead;
  amount: number;
  asOf: Date;
  note?: string;
  evidenceUrl?: string;
}

export interface IStudentTeamMember {
  studentId: Types.ObjectId;
  name: string;
  registerNumber: string;
  programCode?: string;
  role?: string;
}

export const FUNDING_TYPES = {
  GOVERNMENT: 'Government',
  INDUSTRY: 'Industry',
  INSTITUTIONAL: 'Institutional',
  INTERNATIONAL: 'International',
  OTHER: 'Other',
} as const;

export type FundingType = (typeof FUNDING_TYPES)[keyof typeof FUNDING_TYPES];

export const UTILIZATION_STATUS = {
  NOT_STARTED: 'Not Started',
  PARTIALLY_UTILIZED: 'Partially Utilized',
  FULLY_UTILIZED: 'Fully Utilized',
  AUDITED: 'Audited & UC Submitted',
} as const;

export type UtilizationStatus = (typeof UTILIZATION_STATUS)[keyof typeof UTILIZATION_STATUS];

export interface ICoInvestigator {
  name: string;
  facultyId?: Types.ObjectId;
  institution?: string;
  role?: string;
}

export const PROJECT_DOCUMENT_TYPES = ['SANCTION_ORDER', 'APPROVAL_LETTER', 'PROPOSAL', 'PROGRESS_REPORT', 'INTERIM_REPORT', 'COMPLETION_REPORT', 'UTILIZATION_CERTIFICATE', 'EXPENDITURE_STATEMENT', 'OTHER'] as const;
export type ProjectDocumentType = (typeof PROJECT_DOCUMENT_TYPES)[number];

export interface IProjectDocument {
  title: string;
  documentType: ProjectDocumentType;
  fileUrl: string;
  fileName: string;
  uploadedAt: Date;
}

export interface IProjectDoc extends Document {
  facultyId: Types.ObjectId; // PI's Faculty document ID
  userId: Types.ObjectId;    // PI's User document ID
  departmentId: Types.ObjectId;
  title: string;
  piName: string;
  piEmployeeId?: string;
  coInvestigators: ICoInvestigator[];
  grantCategory: GrantCategory;
  studentTeam: IStudentTeamMember[];
  instalments: IGrantInstalment[];
  milestones: IGrantMilestone[];
  expenditure: IGrantExpenditure[];
  /** Sum of the grant-specific expenditure recorded */
  utilisedAmount: number;
  fundingAgency: string;
  fundingType: FundingType;
  projectNumber?: string;
  grantNumber?: string;
  sanctionNumber?: string;
  proposalNumber?: string;
  requestedAmount: number;
  sanctionedAmount: number;
  receivedAmount: number;
  startDate?: Date;
  endDate?: Date;
  durationMonths?: number;
  academicYear: string;
  status: ProjectStatus;
  submissionDate?: Date;
  approvalDate?: Date;
  completionDate?: Date;
  utilizationStatus: UtilizationStatus;
  documents: IProjectDocument[];
  remarks?: string;
  /** Funding scheme within the agency, e.g. "Core Research Grant" */
  scheme?: string;
  applicationDate?: Date;
  expectedDecisionDate?: Date;
  decisionDate?: Date;
  /** Institutional verification of the record and its evidence (separate from the agency status) */
  verificationStatus: VerificationStatus;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  verificationRemarks?: string;
  reviewerComments: Array<{ at: Date; by?: Types.ObjectId; byName?: string; role?: string; source: 'AGENCY' | 'INSTITUTION' | 'INVESTIGATOR'; comment: string }>;
  statusHistory: Array<{ from?: string; to: string; at: Date; by?: Types.ObjectId; byName?: string; role?: string; note?: string }>;
  createdAt: Date;
  updatedAt: Date;
}

const coInvestigatorSchema = new Schema<ICoInvestigator>(
  {
    name: { type: String, required: true, trim: true },
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty' },
    institution: { type: String, trim: true, default: '' },
    role: { type: String, trim: true, default: 'Co-Investigator' },
  },
  { _id: false }
);

const projectDocumentSchema = new Schema<IProjectDocument>(
  {
    title: { type: String, required: true, trim: true },
    documentType: {
      type: String,
      enum: PROJECT_DOCUMENT_TYPES,
      default: 'OTHER',
    },
    fileUrl: { type: String, required: true },
    fileName: { type: String, required: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const projectSchema = new Schema<IProjectDoc>(
  {
    facultyId: {
      type: Schema.Types.ObjectId,
      ref: 'Faculty',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    departmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    piName: {
      type: String,
      required: true,
      trim: true,
    },
    piEmployeeId: {
      type: String,
      trim: true,
    },
    coInvestigators: {
      type: [coInvestigatorSchema],
      default: [],
    },
    grantCategory: { type: String, enum: GRANT_CATEGORIES, default: 'SPONSORED', index: true },
    studentTeam: {
      type: [
        {
          _id: false,
          studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
          name: { type: String, required: true, trim: true },
          registerNumber: { type: String, required: true, trim: true },
          programCode: { type: String, trim: true },
          role: { type: String, trim: true, maxlength: 100 },
        },
      ],
      default: [],
    },
    instalments: {
      type: [
        {
          label: { type: String, required: true, trim: true, maxlength: 100 },
          dueDate: Date,
          amount: { type: Number, required: true, min: 0 },
          releasedOn: Date,
          releasedAmount: { type: Number, min: 0 },
          reference: { type: String, trim: true, maxlength: 100 },
          evidenceUrl: { type: String, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
    milestones: {
      type: [
        {
          kind: { type: String, enum: MILESTONE_KINDS, default: 'MILESTONE' },
          title: { type: String, required: true, trim: true, maxlength: 200 },
          dueDate: { type: Date, required: true },
          completedOn: Date,
          evidenceUrl: { type: String, trim: true, maxlength: 500 },
          note: { type: String, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
    expenditure: {
      type: [
        {
          head: { type: String, enum: EXPENDITURE_HEADS, required: true },
          amount: { type: Number, required: true, min: 0 },
          asOf: { type: Date, required: true },
          note: { type: String, trim: true, maxlength: 300 },
          evidenceUrl: { type: String, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
    utilisedAmount: { type: Number, default: 0, min: 0 },
    fundingAgency: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    fundingType: {
      type: String,
      enum: Object.values(FUNDING_TYPES),
      default: FUNDING_TYPES.GOVERNMENT,
      index: true,
    },
    projectNumber: {
      type: String,
      trim: true,
      index: true,
    },
    grantNumber: {
      type: String,
      trim: true,
    },
    sanctionNumber: {
      type: String,
      trim: true,
      index: true,
    },
    proposalNumber: {
      type: String,
      trim: true,
    },
    requestedAmount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    sanctionedAmount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    receivedAmount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    startDate: {
      type: Date,
    },
    endDate: {
      type: Date,
    },
    durationMonths: {
      type: Number,
      min: 0,
    },
    academicYear: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(PROJECT_STATUS),
      default: PROJECT_STATUS.DRAFT,
      index: true,
    },
    submissionDate: {
      type: Date,
    },
    approvalDate: {
      type: Date,
    },
    completionDate: {
      type: Date,
    },
    utilizationStatus: {
      type: String,
      default: UTILIZATION_STATUS.NOT_STARTED,
    },
    documents: {
      type: [projectDocumentSchema],
      default: [],
    },
    remarks: {
      type: String,
      trim: true,
    },
    scheme: { type: String, trim: true },
    applicationDate: { type: Date },
    expectedDecisionDate: { type: Date },
    decisionDate: { type: Date },
    verificationStatus: {
      type: String,
      enum: Object.values(VERIFICATION),
      // New records start from their lifecycle status (drafts are not yet submitted for checking)
      default: function (this: { status?: string }) {
        return initialVerification(this.status);
      },
      index: true,
    },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: { type: Date },
    verificationRemarks: { type: String, trim: true },
    reviewerComments: {
      type: [
        {
          _id: false,
          at: { type: Date, default: Date.now },
          by: { type: Schema.Types.ObjectId, ref: 'User' },
          byName: String,
          role: String,
          source: { type: String, enum: ['AGENCY', 'INSTITUTION', 'INVESTIGATOR'], default: 'INSTITUTION' },
          comment: { type: String, trim: true, maxlength: 2000 },
        },
      ],
      default: [],
    },
    statusHistory: {
      type: [
        {
          _id: false,
          from: String,
          to: String,
          at: { type: Date, default: Date.now },
          by: { type: Schema.Types.ObjectId, ref: 'User' },
          byName: String,
          role: String,
          note: { type: String, maxlength: 2000 },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes for analytics and efficient filtering
projectSchema.index({ departmentId: 1, status: 1 });
projectSchema.index({ departmentId: 1, verificationStatus: 1 });
projectSchema.index({ facultyId: 1, status: 1 });
projectSchema.index({ academicYear: 1, status: 1 });
projectSchema.index({ fundingAgency: 1, fundingType: 1 });

// Text search index
projectSchema.index({
  title: 'text',
  fundingAgency: 'text',
  projectNumber: 'text',
  sanctionNumber: 'text',
  proposalNumber: 'text',
  piName: 'text',
});

export const Project = tenantModel<IProjectDoc>('Project', projectSchema);
