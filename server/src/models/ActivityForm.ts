import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import { workflowFields, type IWorkflowFields } from './dossierWorkflow.js';
import { CUSTOM_FIELD_TYPES, type CustomFieldType } from './Governance.js';

/**
 * Activity forms an institution designs without code (addendum 5.1, A12): a new kind of faculty
 * activity with its own fields. Faculty fill it in once; it goes through the same review as every
 * other record and can be counted by appraisal rules and saved reports.
 *
 * A published form keeps its fields: a field can be switched off but never removed, so entries
 * made under an earlier version still read correctly. Each change to a published form raises
 * its version, and every entry remembers the version it was made under.
 */
export const ACTIVITY_FORM_CATEGORIES = ['RESEARCH', 'TEACHING', 'SERVICE', 'PROFESSIONAL_DEVELOPMENT', 'STUDENT_SUPPORT', 'OTHER'] as const;
export type ActivityFormCategory = (typeof ACTIVITY_FORM_CATEGORIES)[number];
export const ACTIVITY_FORM_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type ActivityFormStatus = (typeof ACTIVITY_FORM_STATUSES)[number];

export interface IActivityFormField {
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  help?: string;
  active: boolean;
  order: number;
}

export interface IActivityForm {
  _id: Types.ObjectId;
  name: string;
  description?: string;
  category: ActivityFormCategory;
  fields: IActivityFormField[];
  /** Whether an entry needs at least one evidence document before it can be submitted */
  evidenceRequired: boolean;
  /** A NUMBER field whose value appraisal rules and reports can add up as an amount (₹) */
  amountFieldKey?: string;
  /** A NUMBER field whose value appraisal rules and reports can add up as hours */
  hoursFieldKey?: string;
  status: ActivityFormStatus;
  version: number;
  publishedAt?: Date;
  createdByName: string;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const fieldSchema = new Schema<IActivityFormField>(
  {
    key: { type: String, required: true, match: /^[a-z][a-z0-9_]{1,39}$/ },
    label: { type: String, required: true, trim: true, maxlength: 120 },
    type: { type: String, enum: CUSTOM_FIELD_TYPES, required: true },
    options: { type: [{ type: String, trim: true, maxlength: 100 }], default: [] },
    required: { type: Boolean, default: false },
    help: { type: String, trim: true, maxlength: 300 },
    active: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
  },
  { _id: false }
);

const formSchema = new Schema<IActivityForm>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 1000 },
    category: { type: String, enum: ACTIVITY_FORM_CATEGORIES, default: 'OTHER' },
    fields: { type: [fieldSchema], default: [] },
    evidenceRequired: { type: Boolean, default: true },
    amountFieldKey: String,
    hoursFieldKey: String,
    status: { type: String, enum: ACTIVITY_FORM_STATUSES, default: 'DRAFT', index: true },
    version: { type: Number, default: 1 },
    publishedAt: Date,
    createdByName: { type: String, required: true },
    updatedByName: String,
  },
  { timestamps: true, collection: 'activity_forms' }
);
formSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export const ActivityForm = tenantModel<IActivityForm>('ActivityForm', formSchema);

export interface IActivityEntry extends IWorkflowFields {
  _id: Types.ObjectId;
  formId: Types.ObjectId;
  formName: string;
  /** The form version the entry was last saved under */
  formVersion: number;
  title: string;
  date: Date;
  values: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const entrySchema = new Schema<IActivityEntry>(
  {
    ...workflowFields(),
    formId: { type: Schema.Types.ObjectId, ref: 'ActivityForm', required: true, index: true },
    formName: { type: String, required: true },
    formVersion: { type: Number, required: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    date: { type: Date, required: true },
    values: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, collection: 'activity_entries', minimize: false }
);
entrySchema.index({ formId: 1, facultyId: 1, academicYear: 1 });
entrySchema.index({ departmentId: 1, status: 1 });

export const ActivityEntry = tenantModel<IActivityEntry>('ActivityEntry', entrySchema);
