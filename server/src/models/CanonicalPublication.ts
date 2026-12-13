import { Schema, Document, Types } from 'mongoose';
import './Department.js';
import './Faculty.js';
import './Student.js';
import './PartnerInstitution.js';
import { tenantModel } from '../tenancy/tenantModel.js';

/**
 * One record per real-world paper, book or chapter, shared by every faculty member who claims it.
 *
 * Each faculty member still has their own `Publication` (a claim, with its own verification),
 * so profiles, approvals and appraisals keep working; institution and department totals count
 * canonical records instead, so a joint paper is counted once.
 */

export const AUTHOR_KINDS = ['FACULTY', 'STUDENT', 'EXTERNAL'] as const;
export type AuthorKind = (typeof AUTHOR_KINDS)[number];

export const AUTHOR_CONFIRMATION = ['CONFIRMED', 'PENDING', 'DECLINED', 'NOT_REQUIRED'] as const;
export type AuthorConfirmation = (typeof AUTHOR_CONFIRMATION)[number];

/** Each database is stored separately: never merge Web of Science collections or add them to Scopus */
export const INDEX_DATABASES = ['SCIE', 'SSCI', 'AHCI', 'ESCI', 'WOS_UNSPECIFIED', 'SCOPUS', 'UGC_CARE', 'PUBMED', 'IEEE_XPLORE', 'DBLP', 'OTHER'] as const;
export type IndexDatabase = (typeof INDEX_DATABASES)[number];

export const QUARTILE_SOURCES = ['JCR', 'SJR', 'SCOPUS_CITESCORE', 'OTHER', 'NONE'] as const;

export const IDENTIFIER_SCHEMES = ['SCOPUS_EID', 'WOS_UT', 'PUBMED_ID', 'ARXIV', 'ISBN', 'OTHER'] as const;

export const COLLABORATION_TAGS = [
  'FACULTY_ONLY',
  'STUDENT_ONLY',
  'FACULTY_STUDENT',
  'INTRA_DEPARTMENTAL',
  'INTER_DEPARTMENTAL',
  'INTERDISCIPLINARY',
  'NATIONAL',
  'INTERNATIONAL',
  'INDUSTRY',
] as const;
export type CollaborationTag = (typeof COLLABORATION_TAGS)[number];

export interface IAuthorAffiliation {
  name: string;
  partnerInstitutionId?: Types.ObjectId;
  department?: string;
  country?: string;
}

export interface IPublicationAuthor {
  _id?: Types.ObjectId;
  order: number;
  name: string;
  kind: AuthorKind;
  facultyId?: Types.ObjectId;
  studentId?: Types.ObjectId;
  /** Department at the time of the paper; kept even if the person later moves */
  departmentId?: Types.ObjectId;
  programId?: Types.ObjectId;
  programCode?: string;
  batch?: string;
  registerNumber?: string;
  isCorresponding: boolean;
  affiliations: IAuthorAffiliation[];
  orcid?: string;
  confirmation: AuthorConfirmation;
  confirmedAt?: Date;
  declineReason?: string;
}

export interface IIndexingEntry {
  database: IndexDatabase;
  otherName?: string;
  quartile: 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'NA';
  quartileSource: (typeof QUARTILE_SOURCES)[number];
  subjectCategory?: string;
  rankingYear?: number;
  impactFactor?: number;
  citeScore?: number;
  evidenceUrl?: string;
}

export interface ICanonicalPublication extends Document {
  _id: Types.ObjectId;
  title: string;
  normalizedTitle: string;
  publicationType: string;
  venue: string;
  publisher?: string;
  issn?: string;
  isbn?: string;
  doi?: string;
  otherIdentifiers: Array<{ scheme: (typeof IDENTIFIER_SCHEMES)[number]; value: string }>;
  url?: string;
  publicationDate: Date;
  year: number;
  volume?: string;
  issue?: string;
  pages?: string;
  authors: IPublicationAuthor[];
  indexing: IIndexingEntry[];
  interdisciplinary: { verified: boolean; subjects: string[]; verifiedBy?: Types.ObjectId; verifiedAt?: Date };
  partnerInstitutionIds: Types.ObjectId[];
  departmentIds: Types.ObjectId[];
  collaborationTags: CollaborationTag[];
  duplicateReview: {
    status: 'NONE' | 'PENDING' | 'DISTINCT';
    candidateIds: Types.ObjectId[];
    reason?: string;
    resolvedBy?: Types.ObjectId;
    resolvedAt?: Date;
  };
  status: 'ACTIVE' | 'MERGED';
  mergedInto?: Types.ObjectId;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const affiliationSchema = new Schema<IAuthorAffiliation>(
  {
    name: { type: String, required: true, trim: true, maxlength: 300 },
    partnerInstitutionId: { type: Schema.Types.ObjectId, ref: 'PartnerInstitution' },
    department: { type: String, trim: true, maxlength: 200 },
    country: { type: String, trim: true, uppercase: true, match: /^[A-Z]{2}$/ },
  },
  { _id: false }
);

const authorSchema = new Schema<IPublicationAuthor>({
  order: { type: Number, required: true, min: 1 },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  kind: { type: String, enum: AUTHOR_KINDS, required: true },
  facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty' },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student' },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
  programId: { type: Schema.Types.ObjectId, ref: 'Program' },
  programCode: { type: String, trim: true },
  batch: { type: String, trim: true },
  registerNumber: { type: String, trim: true },
  isCorresponding: { type: Boolean, default: false },
  affiliations: { type: [affiliationSchema], default: [] },
  orcid: { type: String, trim: true, match: /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/ },
  confirmation: { type: String, enum: AUTHOR_CONFIRMATION, default: 'NOT_REQUIRED' },
  confirmedAt: Date,
  declineReason: { type: String, trim: true, maxlength: 500 },
});

const indexingSchema = new Schema<IIndexingEntry>(
  {
    database: { type: String, enum: INDEX_DATABASES, required: true },
    otherName: { type: String, trim: true, maxlength: 100 },
    quartile: { type: String, enum: ['Q1', 'Q2', 'Q3', 'Q4', 'NA'], default: 'NA' },
    quartileSource: { type: String, enum: QUARTILE_SOURCES, default: 'NONE' },
    subjectCategory: { type: String, trim: true, maxlength: 200 },
    rankingYear: { type: Number, min: 1990, max: 2100 },
    impactFactor: { type: Number, min: 0 },
    citeScore: { type: Number, min: 0 },
    evidenceUrl: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false }
);

const canonicalPublicationSchema = new Schema<ICanonicalPublication>(
  {
    title: { type: String, required: true, trim: true },
    normalizedTitle: { type: String, required: true, index: true },
    publicationType: { type: String, required: true },
    venue: { type: String, required: true, trim: true },
    publisher: { type: String, trim: true },
    issn: { type: String, trim: true },
    isbn: { type: String, trim: true },
    doi: { type: String, trim: true, lowercase: true },
    otherIdentifiers: {
      type: [new Schema({ scheme: { type: String, enum: IDENTIFIER_SCHEMES, required: true }, value: { type: String, required: true, trim: true } }, { _id: false })],
      default: [],
    },
    url: { type: String, trim: true },
    publicationDate: { type: Date, required: true },
    year: { type: Number, required: true, index: true },
    volume: { type: String, trim: true },
    issue: { type: String, trim: true },
    pages: { type: String, trim: true },
    authors: { type: [authorSchema], default: [] },
    indexing: { type: [indexingSchema], default: [] },
    interdisciplinary: {
      verified: { type: Boolean, default: false },
      subjects: { type: [String], default: [] },
      verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      verifiedAt: Date,
    },
    partnerInstitutionIds: { type: [{ type: Schema.Types.ObjectId, ref: 'PartnerInstitution' }], default: [], index: true },
    departmentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Department' }], default: [], index: true },
    collaborationTags: { type: [String], enum: COLLABORATION_TAGS, default: [], index: true },
    duplicateReview: {
      status: { type: String, enum: ['NONE', 'PENDING', 'DISTINCT'], default: 'NONE', index: true },
      candidateIds: { type: [{ type: Schema.Types.ObjectId, ref: 'CanonicalPublication' }], default: [] },
      reason: String,
      resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      resolvedAt: Date,
    },
    status: { type: String, enum: ['ACTIVE', 'MERGED'], default: 'ACTIVE', index: true },
    mergedInto: { type: Schema.Types.ObjectId, ref: 'CanonicalPublication' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.__v;
        delete ret.normalizedTitle;
        return ret;
      },
    },
  }
);

// A DOI identifies exactly one active record
canonicalPublicationSchema.index({ doi: 1 }, { unique: true, partialFilterExpression: { doi: { $type: 'string' }, status: 'ACTIVE' } });
canonicalPublicationSchema.index({ 'authors.facultyId': 1 });
canonicalPublicationSchema.index({ 'authors.studentId': 1 });
canonicalPublicationSchema.index({ normalizedTitle: 1, year: 1 });

export const CanonicalPublication = tenantModel<ICanonicalPublication>('CanonicalPublication', canonicalPublicationSchema);

/** Lower-case DOI without resolver prefixes, or undefined when it does not look like a DOI. */
export function normalizeDoi(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const s = raw
    .trim()
    .replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
    .toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(s) ? s : undefined;
}

/** Title folded for duplicate matching: lower case, accents and punctuation removed, single spaces. */
export function normalizeTitle(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
