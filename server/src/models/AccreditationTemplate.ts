import { Schema, Types } from 'mongoose';
import { tenantModel } from '../tenancy/tenantModel.js';
import type { Metric, IRuleFilter } from './AppraisalPolicy.js';

/**
 * An institution's mapping from its verified faculty records to the faculty-related items of an
 * accreditation or ranking framework (NBA, NIRF, ABET, NAAC or another). Each item says which
 * records count, how they are counted, over how many years, who owns the data and when it is due.
 *
 * Templates are versioned per framework edition: an active version is never edited; a new edition
 * or a correction is a new version, and the old one is kept (retired) so earlier reports can be
 * read against the mapping they used. These reports cover faculty-related inputs only: they are
 * not official scores and not a full self-assessment report.
 */
export const FRAMEWORKS = ['NBA', 'NIRF', 'ABET', 'NAAC', 'OTHER'] as const;
export type Framework = (typeof FRAMEWORKS)[number];
export const TEMPLATE_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];
export const ITEM_OWNERS = ['HOD', 'DEAN', 'PRINCIPAL', 'COORDINATOR', 'NAMED'] as const;
export type ItemOwner = (typeof ITEM_OWNERS)[number];

export interface ITemplateItem {
  key: string;
  /** The framework's own item code, e.g. "5.7.1" */
  code: string;
  label: string;
  guidance?: string;
  metric: Metric;
  filter: IRuleFilter;
  aggregate: string;
  eligibility?: { designations?: string[] };
  /** How many academic years the item covers, counting back from the reporting year (1 = that year only) */
  years: number;
  required: boolean;
  owner: { kind: ItemOwner; name?: string };
  dueDate?: Date;
}

export interface ITemplateEvent {
  at: Date;
  by: Types.ObjectId;
  byName: string;
  role: string;
  action: 'CREATED' | 'EDITED' | 'ACTIVATED' | 'RETIRED' | 'REVISED';
  comment?: string;
}

export interface IAccreditationTemplate {
  _id: Types.ObjectId;
  framework: Framework;
  name: string;
  /** The framework edition this mapping follows, e.g. "SAR 2024, UG Engineering Tier II" */
  edition: string;
  description?: string;
  lineageId: Types.ObjectId;
  version: number;
  status: TemplateStatus;
  /** Programmes the template is for; empty means any */
  programmeIds: Types.ObjectId[];
  /** When the data for this template is due internally */
  dueDate?: Date;
  starterKey?: string;
  changeSummary?: string;
  items: ITemplateItem[];
  createdBy: Types.ObjectId;
  activatedBy?: Types.ObjectId;
  activatedAt?: Date;
  history: ITemplateEvent[];
  createdAt: Date;
  updatedAt: Date;
}

const itemSchema = new Schema<ITemplateItem>(
  {
    key: { type: String, required: true },
    code: { type: String, required: true, trim: true, maxlength: 40 },
    label: { type: String, required: true, trim: true, maxlength: 200 },
    guidance: { type: String, trim: true, maxlength: 1000 },
    metric: { type: String, required: true },
    filter: { type: Schema.Types.Mixed, default: {} },
    aggregate: { type: String, required: true },
    eligibility: { type: Schema.Types.Mixed },
    years: { type: Number, min: 1, max: 6, default: 1 },
    required: { type: Boolean, default: true },
    owner: {
      kind: { type: String, enum: ITEM_OWNERS, default: 'HOD' },
      name: { type: String, trim: true, maxlength: 120 },
    },
    dueDate: Date,
  },
  { _id: false }
);

const schema = new Schema<IAccreditationTemplate>(
  {
    framework: { type: String, enum: FRAMEWORKS, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    edition: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 2000 },
    lineageId: { type: Schema.Types.ObjectId, required: true, index: true },
    version: { type: Number, required: true, min: 1 },
    status: { type: String, enum: TEMPLATE_STATUSES, default: 'DRAFT', index: true },
    programmeIds: [{ type: Schema.Types.ObjectId, ref: 'Program' }],
    dueDate: Date,
    starterKey: String,
    changeSummary: { type: String, trim: true, maxlength: 500 },
    items: { type: [itemSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    activatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    activatedAt: Date,
    history: [
      {
        _id: false,
        at: Date,
        by: Schema.Types.ObjectId,
        byName: String,
        role: String,
        action: String,
        comment: String,
      },
    ],
  },
  { timestamps: true, collection: 'accreditation_templates' }
);

schema.index({ lineageId: 1, version: 1 }, { unique: true });

export const AccreditationTemplate = tenantModel<IAccreditationTemplate>('AccreditationTemplate', schema);

type StarterItem = Omit<ITemplateItem, 'owner' | 'required' | 'filter'> & { filter?: IRuleFilter; owner?: ITemplateItem['owner']; required?: boolean };

export interface StarterTemplate {
  key: string;
  framework: Framework;
  name: string;
  edition: string;
  description: string;
  items: StarterItem[];
}

const CHECK_CODES =
  'Starting point only: item codes and counting rules differ between editions and programme types. Check every item against the manual you report under before activating.';

/**
 * Starting points an institution copies and edits. They map only faculty-related inputs this
 * product holds; institutional and programme inputs (student intake, results, finances, outcomes)
 * stay outside it.
 */
export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    key: 'NBA_UG_ENGG_C5',
    framework: 'NBA',
    name: 'NBA: faculty information and contributions',
    edition: 'SAR, UG Engineering (starter)',
    description: `Faculty research, development and professional activity for the faculty criterion. ${CHECK_CODES}`,
    items: [
      { key: 'FDP_PARTICIPATION', code: '5.6', label: 'Faculty who took part in FDPs and STTPs', metric: 'ACTIVITIES', filter: { activityTypes: ['FDP', 'STTP'], participationRoles: ['ATTENDED', 'PRESENTED'] }, aggregate: 'FACULTY_WITH', years: 3 },
      { key: 'FDP_RESOURCE', code: '5.6', label: 'FDPs and STTPs where faculty were resource persons', metric: 'ACTIVITIES', filter: { activityTypes: ['FDP', 'STTP', 'WORKSHOP'], participationRoles: ['RESOURCE_PERSON'] }, aggregate: 'COUNT_CLAIMS', years: 3, required: false },
      { key: 'JOURNALS', code: '5.7.1', label: 'Indexed journal papers', guidance: 'Scopus or Web of Science indexed journal papers; a paper by several faculty counts once.', metric: 'PUBLICATIONS', filter: { publicationTypes: ['JOURNAL', 'REVIEW_PAPER'], indexing: ['SCOPUS', 'WEB_OF_SCIENCE', 'SCI', 'SCIE'] }, aggregate: 'COUNT_UNIQUE', years: 3 },
      { key: 'CONFERENCES', code: '5.7.1', label: 'Indexed conference papers', metric: 'PUBLICATIONS', filter: { publicationTypes: ['CONFERENCE'], indexing: ['SCOPUS', 'WEB_OF_SCIENCE', 'IEEE_XPLORE'] }, aggregate: 'COUNT_UNIQUE', years: 3 },
      { key: 'BOOKS', code: '5.7.1', label: 'Books and book chapters', metric: 'PUBLICATIONS', filter: { publicationTypes: ['BOOK', 'BOOK_CHAPTER', 'EDITED_BOOK'] }, aggregate: 'COUNT_UNIQUE', years: 3, required: false },
      { key: 'PHD_GUIDED', code: '5.7.1', label: 'PhD scholars guided (registered or awarded)', metric: 'PHD_SUPERVISION', filter: {}, aggregate: 'COUNT_UNIQUE', years: 3, required: false },
      { key: 'SPONSORED', code: '5.7.2', label: 'Sponsored research: amount sanctioned', guidance: 'Verified funded projects; a project shared by several faculty counts once.', metric: 'PROJECTS', filter: { grantCategories: ['SPONSORED'] }, aggregate: 'SUM_AMOUNT', years: 3 },
      { key: 'DEVELOPMENT', code: '5.7.3', label: 'Development activities: prototypes and working models', metric: 'PROTOTYPES', filter: {}, aggregate: 'COUNT_UNIQUE', years: 3, required: false },
      { key: 'PATENTS', code: '5.7.3', label: 'Patents filed, published or granted', metric: 'PATENTS', filter: { patentStatuses: ['FILED', 'PUBLISHED', 'GRANTED'] }, aggregate: 'COUNT_UNIQUE', years: 3, required: false },
      { key: 'CONSULTANCY', code: '5.7.4', label: 'Consultancy: amount received', metric: 'CONSULTANCY', filter: {}, aggregate: 'SUM_AMOUNT', years: 3 },
    ],
  },
  {
    key: 'NIRF_ENGG_RP',
    framework: 'NIRF',
    name: 'NIRF: research and professional practice (faculty inputs)',
    edition: 'Engineering (starter)',
    description: `Faculty-held inputs for research and professional practice. Publication and citation counts for the ranking itself come from the institution's own database profiles, not from adding up faculty profiles. ${CHECK_CODES}`,
    items: [
      { key: 'PU', code: 'RP-PU', label: 'Indexed publications (counted once each)', metric: 'PUBLICATIONS', filter: { indexing: ['SCOPUS', 'WEB_OF_SCIENCE', 'SCI', 'SCIE'] }, aggregate: 'COUNT_UNIQUE', years: 3 },
      { key: 'QP', code: 'RP-QP', label: 'Papers in Q1 and Q2 journals', guidance: 'A quality indicator only. Citation totals must not be made by adding faculty citation counts.', metric: 'PUBLICATIONS', filter: { publicationTypes: ['JOURNAL', 'REVIEW_PAPER'], quartiles: ['Q1', 'Q2'] }, aggregate: 'COUNT_UNIQUE', years: 3 },
      { key: 'IPR_PUBLISHED', code: 'RP-IPR', label: 'Patents published', metric: 'PATENTS', filter: { patentStatuses: ['PUBLISHED'] }, aggregate: 'COUNT_UNIQUE', years: 3 },
      { key: 'IPR_GRANTED', code: 'RP-IPR', label: 'Patents granted', metric: 'PATENTS', filter: { patentStatuses: ['GRANTED'] }, aggregate: 'COUNT_UNIQUE', years: 3 },
      { key: 'FPPP_RESEARCH', code: 'RP-FPPP', label: 'Sponsored research: amount sanctioned', metric: 'PROJECTS', filter: { grantCategories: ['SPONSORED'] }, aggregate: 'SUM_AMOUNT', years: 3 },
      { key: 'FPPP_CONSULTANCY', code: 'RP-FPPP', label: 'Consultancy: amount received', metric: 'CONSULTANCY', filter: {}, aggregate: 'SUM_AMOUNT', years: 3 },
      { key: 'PHD', code: 'GO-GPHD', label: 'PhD scholars guided by faculty', metric: 'PHD_SUPERVISION', filter: {}, aggregate: 'COUNT_UNIQUE', years: 3, required: false },
    ],
  },
  {
    key: 'ABET_C6',
    framework: 'ABET',
    name: 'ABET: faculty (criterion 6 inputs)',
    edition: 'General criterion 6 (starter)',
    description: `Faculty qualifications, professional development, scholarship and service for the faculty criterion and its faculty table. ${CHECK_CODES}`,
    items: [
      { key: 'PROF_DEV', code: 'C6 PD', label: 'Professional development activities', metric: 'ACTIVITIES', filter: { participationRoles: ['ATTENDED', 'PRESENTED'] }, aggregate: 'COUNT_CLAIMS', years: 2 },
      { key: 'COURSES', code: 'C6 PD', label: 'Courses and certifications completed', metric: 'COURSES', filter: {}, aggregate: 'COUNT_CLAIMS', years: 2, required: false },
      { key: 'SCHOLARSHIP', code: 'C6 SCH', label: 'Scholarly publications', metric: 'PUBLICATIONS', filter: {}, aggregate: 'COUNT_UNIQUE', years: 2 },
      { key: 'RESEARCH', code: 'C6 SCH', label: 'Funded research projects', metric: 'PROJECTS', filter: {}, aggregate: 'COUNT_UNIQUE', years: 2, required: false },
      { key: 'SERVICE', code: 'C6 SRV', label: 'Institutional and professional service (committees)', metric: 'COMMITTEES', filter: {}, aggregate: 'COUNT_CLAIMS', years: 2 },
      { key: 'INDUSTRY', code: 'C6 IND', label: 'Industry consulting', metric: 'CONSULTANCY', filter: {}, aggregate: 'COUNT_UNIQUE', years: 2, required: false },
    ],
  },
  {
    key: 'NAAC_C3_C6',
    framework: 'NAAC',
    name: 'NAAC: research, extension and faculty empowerment (faculty inputs)',
    edition: 'Affiliated / autonomous colleges (starter)',
    description: `Faculty-held inputs for research, innovation and extension, and for faculty empowerment. ${CHECK_CODES}`,
    items: [
      { key: 'GRANTS', code: 'C3 grants', label: 'Research grants: amount sanctioned', metric: 'PROJECTS', filter: {}, aggregate: 'SUM_AMOUNT', years: 5 },
      { key: 'EVENTS_ORGANISED', code: 'C3 events', label: 'Workshops and seminars organised', metric: 'ACTIVITIES', filter: { activityTypes: ['WORKSHOP', 'SEMINAR', 'CONFERENCE', 'FDP', 'STTP'], participationRoles: ['ORGANISED'] }, aggregate: 'COUNT_UNIQUE', years: 5 },
      { key: 'UGC_CARE', code: 'C3 papers', label: 'Papers in UGC-CARE listed journals', metric: 'PUBLICATIONS', filter: { publicationTypes: ['JOURNAL', 'REVIEW_PAPER'], indexing: ['UGC_CARE'] }, aggregate: 'COUNT_UNIQUE', years: 5 },
      { key: 'BOOKS', code: 'C3 books', label: 'Books, chapters and conference proceedings papers', metric: 'PUBLICATIONS', filter: { publicationTypes: ['BOOK', 'BOOK_CHAPTER', 'EDITED_BOOK', 'CONFERENCE'] }, aggregate: 'COUNT_UNIQUE', years: 5 },
      { key: 'PATENTS', code: 'C3 IPR', label: 'Patents published or granted', metric: 'PATENTS', filter: { patentStatuses: ['PUBLISHED', 'GRANTED'] }, aggregate: 'COUNT_UNIQUE', years: 5, required: false },
      { key: 'CONSULTANCY', code: 'C3 consultancy', label: 'Consultancy: amount received', metric: 'CONSULTANCY', filter: {}, aggregate: 'SUM_AMOUNT', years: 5, required: false },
      { key: 'FDP', code: 'C6 FDP', label: 'Teachers who attended FDPs and training', metric: 'ACTIVITIES', filter: { activityTypes: ['FDP', 'STTP', 'TRAINING'], participationRoles: ['ATTENDED'] }, aggregate: 'FACULTY_WITH', years: 5 },
    ],
  },
];
