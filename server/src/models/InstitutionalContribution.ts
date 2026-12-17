import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import { workflowFields, type IWorkflowFields } from './dossierWorkflow.js';
import { serviceEventSchema, stepApprovalSchema, type IServiceEvent, type IStepApproval } from './ServiceRecord.js';

/**
 * Work a faculty member does for the institution beyond teaching and research. Committee
 * membership keeps its own record (FacultyCommittee); a contribution that is part of committee
 * work links to it, so the two are never scored twice. Several people can share one record.
 */
export const CONTRIBUTION_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'RETURNED_FOR_CORRECTION', 'APPROVED', 'VERIFIED', 'REJECTED', 'ARCHIVED'] as const;
export type ContributionStatus = (typeof CONTRIBUTION_STATUSES)[number];
/** Awaiting a decision; APPROVED means one level has approved and another is still to decide */
export const CONTRIBUTION_PENDING: ContributionStatus[] = ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED'];

type FieldType = 'TEXT' | 'LONG_TEXT' | 'NUMBER' | 'DATE' | 'SELECT';
export interface CategoryField {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  required?: boolean;
  help?: string;
}
export interface ContributionCategoryDef {
  label: string;
  roles: string[];
  fields: CategoryField[];
  /** Contributions of this kind belong to a laboratory or centre */
  unit?: 'LAB' | 'CENTRE';
  students?: boolean;
  accreditation?: boolean;
  note?: string;
}
const t = (key: string, label: string, extra: Partial<CategoryField> = {}): CategoryField => ({ key, label, type: 'TEXT', ...extra });
const long = (key: string, label: string, extra: Partial<CategoryField> = {}) => t(key, label, { type: 'LONG_TEXT', ...extra });
const select = (key: string, label: string, options: string[], extra: Partial<CategoryField> = {}) => t(key, label, { type: 'SELECT', options, ...extra });
const number = (key: string, label: string, extra: Partial<CategoryField> = {}) => t(key, label, { type: 'NUMBER', ...extra });

export const CONTRIBUTION_CATEGORIES = {
  ADMISSION: {
    label: 'Admission support',
    roles: ['COORDINATOR', 'COUNSELLOR', 'COMMITTEE_MEMBER', 'VOLUNTEER', 'OTHER'],
    fields: [
      select('activityType', 'Kind of work', ['Admission committee work', 'Counselling', 'Campaign', 'School or college visit', 'Outreach', 'Admission event'], { required: true }),
      t('place', 'School, college or place visited'),
      number('peopleReached', 'Number of people reached', { help: 'A count only. Do not enter applicants’ names or contact details.' }),
    ],
    note: 'Do not enter applicants’ names, marks or contact details.',
  },
  ACCREDITATION: {
    label: 'Accreditation support',
    roles: ['COORDINATOR', 'CRITERION_LEAD', 'COMMITTEE_MEMBER', 'EVIDENCE_PREPARATION', 'OTHER'],
    fields: [
      select('framework', 'Framework', ['NAAC', 'NBA', 'NIRF', 'ABET', 'AACSB', 'Other'], { required: true }),
      t('criterion', 'Criterion or section', { required: true }),
      t('reportingPeriod', 'Reporting period', { help: 'For example 2025-2026 or 2021 to 2026' }),
      long('evidencePrepared', 'Evidence prepared'),
      long('correspondence', 'Correspondence or meetings'),
    ],
    accreditation: true,
  },
  INTERNSHIP: {
    label: 'Internship coordination',
    roles: ['COORDINATOR', 'SUPERVISOR', 'EVALUATOR', 'OTHER'],
    fields: [
      t('organisation', 'Company or organisation', { required: true }),
      t('programme', 'Internship programme'),
      number('studentCount', 'Number of students'),
      long('monitoring', 'Monitoring activities'),
      long('review', 'Report review or evaluation'),
      select('completion', 'Completion', ['Planned', 'Ongoing', 'Completed', 'Discontinued'], { required: true }),
    ],
    students: true,
  },
  PLACEMENT: {
    label: 'Placement support',
    roles: ['COORDINATOR', 'TRAINER', 'MENTOR', 'VOLUNTEER', 'OTHER'],
    fields: [
      select('activityType', 'Kind of work', ['Employer interaction', 'Campus drive', 'Student training', 'Mock interview', 'Career guidance', 'Placement event'], { required: true }),
      t('organisation', 'Employer or partner'),
      number('studentsSupported', 'Number of students supported'),
    ],
  },
  LABORATORY: {
    label: 'Laboratory work',
    roles: ['LAB_IN_CHARGE', 'CO_IN_CHARGE', 'SAFETY_OFFICER', 'STOCK_VERIFIER', 'OTHER'],
    fields: [
      select('workType', 'Kind of work', ['Laboratory in-charge', 'Laboratory development', 'Equipment or installation', 'Maintenance', 'Safety', 'Stock verification', 'Student practical support', 'Improvement project'], { required: true }),
      t('reference', 'Report, order or stock register reference'),
    ],
    unit: 'LAB',
  },
  CENTRE: {
    label: 'Centre work',
    roles: ['FOUNDER', 'DIRECTOR', 'COORDINATOR', 'TEAM_MEMBER', 'OTHER'],
    fields: [
      select('workType', 'Kind of work', ['Centre proposal', 'Centre establishment', 'Coordination', 'Event or activity', 'Project', 'Collaboration'], { required: true }),
      t('reference', 'Order or report reference'),
    ],
    unit: 'CENTRE',
  },
  ADMINISTRATION: {
    label: 'Institutional administration',
    roles: ['IN_CHARGE', 'COORDINATOR', 'MEMBER', 'OTHER'],
    fields: [t('responsibility', 'Responsibility', { required: true }), t('orderReference', 'Order reference')],
  },
} as const satisfies Record<string, ContributionCategoryDef>;
export type ContributionCategory = keyof typeof CONTRIBUTION_CATEGORIES;
export const CONTRIBUTION_CATEGORY_KEYS = Object.keys(CONTRIBUTION_CATEGORIES) as ContributionCategory[];
export const CONTRIBUTION_ROLES = [...new Set(CONTRIBUTION_CATEGORY_KEYS.flatMap((c) => CONTRIBUTION_CATEGORIES[c].roles as readonly string[]))];

export interface IParticipant {
  facultyId: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  role: string;
}
export interface IInstitutionalContribution extends Omit<IWorkflowFields, 'status' | 'history'> {
  _id: Types.ObjectId;
  status: ContributionStatus;
  history: IServiceEvent[];
  category: ContributionCategory;
  title: string;
  titleKey: string;
  role: string;
  startDate: Date;
  endDate?: Date;
  activitiesCount: number;
  description?: string;
  outcomes?: string;
  details: Record<string, unknown>;
  participants: IParticipant[];
  unitId?: Types.ObjectId;
  unitName?: string;
  committeeId?: Types.ObjectId;
  accreditationTemplateId?: Types.ObjectId;
  reportSnapshotId?: Types.ObjectId;
  studentIds: Types.ObjectId[];
  step: number;
  approvals: IStepApproval[];
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IInstitutionalContribution>(
  {
    ...workflowFields(),
    status: { type: String, enum: CONTRIBUTION_STATUSES, default: 'DRAFT', index: true },
    history: { type: [serviceEventSchema], default: [] },
    category: { type: String, enum: CONTRIBUTION_CATEGORY_KEYS, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    titleKey: { type: String, required: true },
    role: { type: String, enum: CONTRIBUTION_ROLES, required: true },
    startDate: { type: Date, required: true },
    endDate: Date,
    activitiesCount: { type: Number, default: 1, min: 0, max: 10000 },
    description: { type: String, trim: true, maxlength: 3000 },
    outcomes: { type: String, trim: true, maxlength: 3000 },
    details: { type: Schema.Types.Mixed, default: {} },
    participants: {
      type: [{ _id: false, facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true }, userId: { type: Schema.Types.ObjectId, ref: 'User', required: true }, name: { type: String, required: true }, role: { type: String, enum: CONTRIBUTION_ROLES, required: true } }],
      default: [],
    },
    unitId: { type: Schema.Types.ObjectId, ref: 'InstitutionalUnit', index: true },
    unitName: String,
    committeeId: { type: Schema.Types.ObjectId, ref: 'FacultyCommittee' },
    accreditationTemplateId: { type: Schema.Types.ObjectId, ref: 'AccreditationTemplate' },
    reportSnapshotId: { type: Schema.Types.ObjectId, ref: 'ReportSnapshot' },
    studentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Student' }], default: [] },
    step: { type: Number, default: 0 },
    approvals: { type: [stepApprovalSchema], default: [] },
    version: { type: Number, default: 1 },
  },
  { timestamps: true, collection: 'institutional_contributions', minimize: false }
);
schema.index({ departmentId: 1, status: 1 });
schema.index({ 'participants.facultyId': 1, academicYear: 1 });
schema.index({ 'participants.userId': 1 });
schema.index({ category: 1, titleKey: 1 });
export const InstitutionalContribution = tenantModel<IInstitutionalContribution>('InstitutionalContribution', schema);

// ---------------- Laboratories and centres ----------------

export const UNIT_KINDS = ['LAB', 'CENTRE'] as const;
export const CENTRE_TYPES = ['RESEARCH', 'INNOVATION', 'ENTREPRENEURSHIP', 'SKILL_DEVELOPMENT', 'CENTRE_OF_EXCELLENCE', 'INDUSTRY_COLLABORATION', 'OTHER'] as const;
export const UNIT_STATUSES = ['PROPOSED', 'ACTIVE', 'SUSPENDED', 'CLOSED', 'REJECTED'] as const;
export const UNIT_ROLES = ['FOUNDER', 'DIRECTOR', 'COORDINATOR', 'LAB_IN_CHARGE', 'CO_IN_CHARGE', 'SAFETY_OFFICER', 'STOCK_VERIFIER', 'TEAM_MEMBER'] as const;
export const UNIT_LOG_TYPES = ['ACTIVITY', 'EVENT', 'PROJECT', 'COLLABORATION', 'DEVELOPMENT', 'EQUIPMENT', 'MAINTENANCE', 'SAFETY', 'STOCK_VERIFICATION', 'UTILISATION', 'IMPROVEMENT', 'NOTE'] as const;

export interface IInstitutionalUnit {
  _id: Types.ObjectId;
  kind: (typeof UNIT_KINDS)[number];
  name: string;
  centreType?: (typeof CENTRE_TYPES)[number];
  departmentId?: Types.ObjectId;
  purpose?: string;
  objectives?: string;
  establishmentDate?: Date;
  approvalOrder?: string;
  fundingSource?: string;
  facilities?: string;
  equipmentReferences: string[];
  collaborations?: string;
  outcomes?: string;
  status: (typeof UNIT_STATUSES)[number];
  members: Array<{ _id: Types.ObjectId; facultyId: Types.ObjectId; userId: Types.ObjectId; name: string; role: (typeof UNIT_ROLES)[number]; from: Date; to?: Date; responsibilities?: string }>;
  log: Array<{ _id: Types.ObjectId; type: (typeof UNIT_LOG_TYPES)[number]; date: Date; title: string; details?: string; reference?: string; byName: string; by: Types.ObjectId; at: Date }>;
  documentIds: Types.ObjectId[];
  history: IServiceEvent[];
  closedAt?: Date;
  createdBy: Types.ObjectId;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
}
const unitSchema = new Schema<IInstitutionalUnit>(
  {
    kind: { type: String, enum: UNIT_KINDS, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    centreType: { type: String, enum: CENTRE_TYPES },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
    purpose: { type: String, trim: true, maxlength: 2000 },
    objectives: { type: String, trim: true, maxlength: 3000 },
    establishmentDate: Date,
    approvalOrder: { type: String, trim: true, maxlength: 120 },
    fundingSource: { type: String, trim: true, maxlength: 200 },
    facilities: { type: String, trim: true, maxlength: 3000 },
    equipmentReferences: { type: [{ type: String, trim: true, maxlength: 200 }], default: [] },
    collaborations: { type: String, trim: true, maxlength: 2000 },
    outcomes: { type: String, trim: true, maxlength: 3000 },
    status: { type: String, enum: UNIT_STATUSES, required: true, index: true },
    members: {
      type: [
        new Schema({
          facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
          userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          name: { type: String, required: true },
          role: { type: String, enum: UNIT_ROLES, required: true },
          from: { type: Date, required: true },
          to: Date,
          responsibilities: { type: String, trim: true, maxlength: 1000 },
        }),
      ],
      default: [],
    },
    log: {
      type: [
        new Schema({
          type: { type: String, enum: UNIT_LOG_TYPES, required: true },
          date: { type: Date, required: true },
          title: { type: String, required: true, trim: true, maxlength: 200 },
          details: { type: String, trim: true, maxlength: 2000 },
          reference: { type: String, trim: true, maxlength: 200 },
          byName: { type: String, required: true },
          by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          at: { type: Date, default: Date.now },
        }),
      ],
      default: [],
    },
    documentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'DocumentRecord' }], default: [], index: true },
    history: { type: [serviceEventSchema], default: [] },
    closedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: true, collection: 'institutional_units' }
);
unitSchema.index({ 'members.userId': 1 });
export const InstitutionalUnit = tenantModel<IInstitutionalUnit>('InstitutionalUnit', unitSchema);
