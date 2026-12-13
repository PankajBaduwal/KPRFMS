import { apiGet, apiPost, apiPut } from '../api/client';

/**
 * Phase 2 research records: one shared record per paper (linked to each author's own claim),
 * author and student links, separate indexing databases, duplicate review, the research summary,
 * structured patent inventors and copyright contributors, and citation profiles per source.
 */

export type AuthorKind = 'FACULTY' | 'STUDENT' | 'EXTERNAL';
export type AuthorConfirmation = 'CONFIRMED' | 'PENDING' | 'DECLINED' | 'NOT_REQUIRED';
export type ClaimRole = 'AUTHOR' | 'SUPERVISOR';

export const INDEX_DATABASES = ['SCIE', 'SSCI', 'AHCI', 'ESCI', 'WOS_UNSPECIFIED', 'SCOPUS', 'UGC_CARE', 'PUBMED', 'IEEE_XPLORE', 'DBLP', 'OTHER'] as const;
export type IndexDatabase = (typeof INDEX_DATABASES)[number];
export const INDEX_DATABASE_LABELS: Record<IndexDatabase, string> = {
  SCIE: 'Web of Science – SCIE',
  SSCI: 'Web of Science – SSCI',
  AHCI: 'Web of Science – AHCI',
  ESCI: 'Web of Science – ESCI',
  WOS_UNSPECIFIED: 'Web of Science (collection not stated)',
  SCOPUS: 'Scopus',
  UGC_CARE: 'UGC-CARE',
  PUBMED: 'PubMed',
  IEEE_XPLORE: 'IEEE Xplore',
  DBLP: 'DBLP',
  OTHER: 'Other',
};

export const QUARTILE_SOURCES = ['JCR', 'SJR', 'SCOPUS_CITESCORE', 'OTHER', 'NONE'] as const;
export type QuartileSource = (typeof QUARTILE_SOURCES)[number];
export const QUARTILE_SOURCE_LABELS: Record<QuartileSource, string> = {
  JCR: 'JCR (Clarivate)',
  SJR: 'SJR (SCImago)',
  SCOPUS_CITESCORE: 'Scopus CiteScore',
  OTHER: 'Other',
  NONE: 'Not stated',
};

export const IDENTIFIER_SCHEMES = ['SCOPUS_EID', 'WOS_UT', 'PUBMED_ID', 'ARXIV', 'ISBN', 'OTHER'] as const;
export type IdentifierScheme = (typeof IDENTIFIER_SCHEMES)[number];
export const IDENTIFIER_LABELS: Record<IdentifierScheme, string> = {
  SCOPUS_EID: 'Scopus EID',
  WOS_UT: 'Web of Science UT',
  PUBMED_ID: 'PubMed ID',
  ARXIV: 'arXiv',
  ISBN: 'ISBN',
  OTHER: 'Other',
};

export const COLLABORATION_LABELS: Record<string, string> = {
  FACULTY_ONLY: 'Faculty only',
  STUDENT_ONLY: 'Student only',
  FACULTY_STUDENT: 'Faculty + student',
  INTRA_DEPARTMENTAL: 'Within one department',
  INTER_DEPARTMENTAL: 'Across departments',
  INTERDISCIPLINARY: 'Interdisciplinary (verified)',
  NATIONAL: 'National collaboration',
  INTERNATIONAL: 'International collaboration',
  INDUSTRY: 'Industry collaboration',
};

export const KIND_LABELS: Record<AuthorKind, string> = { FACULTY: 'Our faculty', STUDENT: 'Our student', EXTERNAL: 'External' };

export interface Ref {
  _id: string;
  name?: string;
  code?: string;
  employeeId?: string;
}

export interface AuthorAffiliation {
  name?: string;
  partnerInstitutionId?: string | (Ref & { type?: string; country?: string }) | null;
  department?: string;
  country?: string;
}

export interface Author {
  order: number;
  name: string;
  kind: AuthorKind;
  facultyId?: string | Ref | null;
  studentId?: string | null;
  departmentId?: string | Ref | null;
  programCode?: string;
  batch?: string;
  registerNumber?: string;
  isCorresponding?: boolean;
  affiliations?: AuthorAffiliation[];
  orcid?: string;
  confirmation?: AuthorConfirmation;
  declineReason?: string;
}

export interface IndexingEntry {
  database: IndexDatabase;
  quartile?: 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'NA';
  quartileSource?: QuartileSource;
  subjectCategory?: string;
  rankingYear?: number;
  impactFactor?: number;
  citeScore?: number;
  evidenceUrl?: string;
}

export interface OtherIdentifier {
  scheme: IdentifierScheme;
  value: string;
}

export interface SharedRecord {
  _id: string;
  title: string;
  publicationType: string;
  venue: string;
  publisher?: string;
  issn?: string;
  isbn?: string;
  doi?: string;
  url?: string;
  publicationDate: string;
  year: number;
  volume?: string;
  issue?: string;
  pages?: string;
  authors: Author[];
  indexing: IndexingEntry[];
  otherIdentifiers: OtherIdentifier[];
  collaborationTags: string[];
  departmentIds: Ref[];
  partnerInstitutionIds: Array<Ref & { type?: string; country?: string }>;
  interdisciplinary?: { verified: boolean; subjects?: string[]; verifiedAt?: string };
  duplicateReview?: { status: 'NONE' | 'PENDING' | 'DISTINCT' };
  claims: Array<{ _id: string; facultyId?: Ref; departmentId?: Ref; verificationStatus: string; claimRole: ClaimRole; academicYear: string }>;
  access: { canEdit: boolean; locked: boolean; needsReason: boolean; reviewer: boolean };
}

export interface SharedRecordInfo {
  canonicalId: string;
  linkedToExisting: boolean;
  possibleDuplicates: number;
}

export interface PendingConfirmation {
  _id: string;
  title: string;
  venue: string;
  year: number;
  doi?: string;
  publicationType: string;
  authors: Array<{ order: number; name: string; kind: AuthorKind; me: boolean }>;
}

export interface DuplicateBrief {
  _id: string;
  title: string;
  venue: string;
  year: number;
  doi?: string;
  publicationType: string;
  authors: string[];
  claims: Array<{ faculty?: string; department?: string; verificationStatus: string }>;
}

export interface ResearchSummary {
  scope: { academicYear: string | null; departmentId: string | null; basis: 'VERIFIED' | 'SUBMITTED_OR_VERIFIED' };
  publications: {
    unique: number;
    profileEntries: number;
    byDepartment: Array<{ departmentId: string; code: string; name: string; publications: number }>;
    sumOfDepartmentCounts: number;
    sharedAcrossDepartments: number;
    departmentPairs: Array<{ a: string; b: string; publications: number }>;
    byCollaboration: Record<string, number>;
    byFunding?: Record<string, number>;
    byIndexing: Record<string, number>;
    byType: Record<string, number>;
    collaboration: {
      byPartnerType: Record<string, number>;
      byCountry: Array<{ country: string; publications: number }>;
      byQsRank: Record<string, number>;
      withUnrankedPartner: number;
      topPartners: Array<{ partnerId: string; name: string; country?: string; publications: number }>;
      foreign: number;
    };
  };
  patents: { unique: number; profileEntries: number; byInventorMix: Record<string, number>; byStatus: Record<string, number> };
  copyrights: { unique: number; profileEntries: number; byContributorMix: Record<string, number> };
  notes: string[];
}

export interface PersonInput {
  kind: AuthorKind;
  facultyId?: string;
  studentId?: string;
  name?: string;
  affiliation?: string;
}

export interface LinkedPerson {
  order: number;
  name: string;
  kind: AuthorKind;
  facultyId?: string | Ref | null;
  studentId?: string | null;
  registerNumber?: string;
  programCode?: string;
  affiliation?: string;
}

export type CitationSource = 'SCOPUS' | 'WOS' | 'GOOGLE_SCHOLAR';
export const CITATION_SOURCES: CitationSource[] = ['SCOPUS', 'WOS', 'GOOGLE_SCHOLAR'];
export const CITATION_SOURCE_LABELS: Record<CitationSource, string> = { SCOPUS: 'Scopus', WOS: 'Web of Science', GOOGLE_SCHOLAR: 'Google Scholar' };
export const CITATION_ID_HINTS: Record<CitationSource, string> = {
  SCOPUS: 'Scopus Author ID: 10–11 digits, e.g. 57190123456',
  WOS: 'Web of Science ResearcherID, e.g. ABC-1234-2019',
  GOOGLE_SCHOLAR: 'The user= part of the Scholar profile link, 12 characters',
};

export interface CitationSnapshot {
  _id: string;
  asOf: string;
  documents: number;
  citations: number;
  citationsExcludingSelf?: number;
  hIndex: number;
  hIndexExcludingSelf?: number;
  i10Index?: number;
  byYear: Array<{ year: number; citations: number }>;
  method: 'MANUAL' | 'LICENSED_EXPORT' | 'API';
  evidenceUrl?: string;
  coverageNote?: string;
  enteredByName?: string;
  enteredAt: string;
  verification: 'PENDING' | 'VERIFIED' | 'REJECTED';
  verifiedByName?: string;
  verifiedAt?: string;
  verificationRemarks?: string;
  correctsSnapshotId?: string;
  correctionReason?: string;
}

export interface CitationProfile {
  _id: string;
  facultyId: string;
  source: CitationSource;
  sourceLabel: string;
  authorIdentifier: string;
  profileUrl?: string;
  snapshots: CitationSnapshot[];
  latest: CitationSnapshot | null;
  latestVerified: CitationSnapshot | null;
}

export interface CitationPending {
  profileId: string;
  source: CitationSource;
  sourceLabel: string;
  authorIdentifier: string;
  profileUrl?: string;
  faculty: Ref;
  department?: Ref;
  snapshot: CitationSnapshot;
}

export interface CitationReport {
  source: CitationSource;
  sourceLabel: string;
  faculty: Array<{
    profileId: string;
    faculty: Ref;
    department?: Ref;
    authorIdentifier: string;
    profileUrl?: string;
    verified: Pick<CitationSnapshot, 'asOf' | 'documents' | 'citations' | 'citationsExcludingSelf' | 'hIndex' | 'i10Index' | 'byYear'> | null;
    pendingNewer: boolean;
  }>;
  summary: { profiles: number; withVerifiedFigures: number; medianHIndex: number | null; highestHIndex: number | null; hIndexBands: Record<string, number>; latestVerifiedAsOf: string | null };
  note: string;
}

export interface FacultyLookup {
  _id: string;
  name: string;
  employeeId: string;
  designation?: string;
  departmentCode?: string;
}

const qs = (params: Record<string, string | boolean | undefined | null>) => {
  const u = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  });
  const s = u.toString();
  return s ? `?${s}` : '';
};

export const refId = (v: unknown): string | undefined => (v && typeof v === 'object' ? (v as { _id?: string })._id : (v as string | undefined)) || undefined;

export const researchService = {
  async byClaim(claimId: string) {
    return (await apiGet<SharedRecord>(`/research-records/by-claim/${claimId}`)).data;
  },
  async get(id: string) {
    return (await apiGet<SharedRecord>(`/research-records/${id}`)).data;
  },
  async update(id: string, body: Record<string, unknown>) {
    return (await apiPut<SharedRecord>(`/research-records/${id}`, body)).data;
  },
  async confirmations() {
    return (await apiGet<PendingConfirmation[]>('/research-records/confirmations')).data;
  },
  async confirm(id: string) {
    return (await apiPost<{ _id: string }>(`/research-records/${id}/confirm`, {})).data;
  },
  async decline(id: string, reason: string) {
    return (await apiPost<unknown>(`/research-records/${id}/decline`, { reason })).data;
  },
  async duplicates() {
    return (await apiGet<Array<{ record: DuplicateBrief; candidates: DuplicateBrief[] }>>('/research-records/duplicates')).data;
  },
  async merge(keepId: string, mergeId: string, reason: string) {
    return (await apiPost<SharedRecord>('/research-records/merge', { keepId, mergeId, reason })).data;
  },
  async distinct(id: string, reason: string) {
    return (await apiPost<unknown>(`/research-records/${id}/distinct`, { reason })).data;
  },
  async summary(f: { academicYear?: string; departmentId?: string; includePending?: boolean }) {
    return (await apiGet<ResearchSummary>(`/research-records/summary${qs(f)}`)).data;
  },
  async findFaculty(q: string) {
    return (await apiGet<FacultyLookup[]>(`/research-records/people/faculty${qs({ q })}`)).data;
  },

  // Citation profiles
  async myCitationProfiles() {
    return (await apiGet<CitationProfile[]>('/citation-profiles/mine')).data;
  },
  async saveCitationProfile(facultyId: string, body: { source: CitationSource; authorIdentifier: string; profileUrl?: string }) {
    return (await apiPut<CitationProfile>(`/citation-profiles/faculty/${facultyId}`, body)).data;
  },
  async addSnapshot(profileId: string, body: Record<string, unknown>) {
    return (await apiPost<CitationProfile>(`/citation-profiles/${profileId}/snapshots`, body)).data;
  },
  async verifySnapshot(profileId: string, snapshotId: string, decision: 'VERIFIED' | 'REJECTED', remarks?: string) {
    return (await apiPost<CitationProfile>(`/citation-profiles/${profileId}/snapshots/${snapshotId}/verify`, { decision, remarks })).data;
  },
  async pendingCitations() {
    return (await apiGet<CitationPending[]>('/citation-profiles/pending')).data;
  },
  async citationReport(source: CitationSource, departmentId?: string) {
    return (await apiGet<CitationReport>(`/citation-profiles/report${qs({ source, departmentId })}`)).data;
  },
};
