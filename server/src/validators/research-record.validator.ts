import { z } from 'zod';
import { AUTHOR_KINDS, INDEX_DATABASES, QUARTILE_SOURCES, IDENTIFIER_SCHEMES } from '../models/CanonicalPublication.js';
import { PUBLICATION_TYPES } from '../models/Publication.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const optText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));

export const affiliationInput = z.object({
  name: z.string().trim().min(1, 'Affiliation name is required').max(300),
  partnerInstitutionId: objectId.optional(),
  department: optText(200),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Country must be a two-letter ISO code')
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

export const authorInput = z
  .object({
    name: z.string().trim().max(200).default(''),
    kind: z.enum(AUTHOR_KINDS),
    facultyId: objectId.optional(),
    studentId: objectId.optional(),
    isCorresponding: z.boolean().default(false),
    affiliations: z.array(affiliationInput).max(5).default([]),
    orcid: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/, 'ORCID must look like 0000-0002-1825-0097')
      .optional()
      .or(z.literal('').transform(() => undefined)),
  })
  .superRefine((a, ctx) => {
    if (a.kind === 'FACULTY' && !a.facultyId) ctx.addIssue({ code: 'custom', message: 'Choose the faculty member for an internal author.' });
    if (a.kind === 'STUDENT' && !a.studentId) ctx.addIssue({ code: 'custom', message: 'Choose the student for a student author.' });
    if (a.kind === 'EXTERNAL' && a.name.length < 1) ctx.addIssue({ code: 'custom', message: 'External authors need a name.' });
  });

export const indexingInput = z.object({
  database: z.enum(INDEX_DATABASES),
  otherName: optText(100),
  quartile: z.enum(['Q1', 'Q2', 'Q3', 'Q4', 'NA']).default('NA'),
  quartileSource: z.enum(QUARTILE_SOURCES).default('NONE'),
  subjectCategory: optText(200),
  rankingYear: z.coerce.number().int().min(1990).max(2100).optional(),
  impactFactor: z.coerce.number().min(0).max(1000).optional(),
  citeScore: z.coerce.number().min(0).max(1000).optional(),
  evidenceUrl: optText(500),
});

export const identifierInput = z.object({
  scheme: z.enum(IDENTIFIER_SCHEMES),
  value: z.string().trim().min(1).max(100),
});

/** Optional extras accepted when a faculty member records a publication */
export const claimExtrasSchema = z.object({
  claimRole: z.enum(['AUTHOR', 'SUPERVISOR']).optional(),
  // Older clients sent a plain list of names here, which was ignored; keep ignoring it
  authors: z.preprocess(
    (v) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? undefined : v),
    z.array(authorInput).min(1).max(500).optional()
  ),
  indexingEntries: z.array(indexingInput).max(15).optional(),
  isbn: optText(40),
  otherIdentifiers: z.array(identifierInput).max(10).optional(),
});

export const canonicalUpdateSchema = z.object({
  title: z.string().trim().min(3).max(500).optional(),
  publicationType: z.enum(Object.values(PUBLICATION_TYPES) as [string, ...string[]]).optional(),
  venue: z.string().trim().min(2).max(300).optional(),
  publisher: optText(200),
  issn: optText(40),
  isbn: optText(40),
  doi: z.string().trim().max(200).optional(),
  otherIdentifiers: z.array(identifierInput).max(10).optional(),
  url: optText(500),
  publicationDate: z.coerce.date().optional(),
  volume: optText(40),
  issue: optText(40),
  pages: optText(40),
  authors: z.array(authorInput).min(1).max(500).optional(),
  indexing: z.array(indexingInput).max(15).optional(),
  interdisciplinary: z.object({ verified: z.boolean(), subjects: z.array(z.string().trim().min(2).max(100)).max(6).default([]) }).optional(),
  reason: z.string().trim().max(500).optional(),
});

export const mergeSchema = z.object({
  keepId: objectId,
  mergeId: objectId,
  reason: z.string().trim().min(5, 'Give a short reason (at least 5 characters).').max(500),
});

export const distinctSchema = z.object({
  reason: z.string().trim().min(5, 'Give a short reason (at least 5 characters).').max(500),
});

export const declineSchema = z.object({
  reason: z.string().trim().min(5, 'Say briefly why this is not you (at least 5 characters).').max(500),
});

export type AuthorInput = z.infer<typeof authorInput>;
export type IndexingInput = z.infer<typeof indexingInput>;
export type ClaimExtras = z.infer<typeof claimExtrasSchema>;
export type CanonicalUpdateInput = z.infer<typeof canonicalUpdateSchema>;

/** An inventor or copyright contributor */
export const linkedPersonInput = z
  .object({
    name: z.string().trim().max(200).default(''),
    kind: z.enum(['FACULTY', 'STUDENT', 'EXTERNAL']),
    facultyId: objectId.optional(),
    studentId: objectId.optional(),
    affiliation: optText(300),
  })
  .superRefine((a, ctx) => {
    if (a.kind === 'FACULTY' && !a.facultyId) ctx.addIssue({ code: 'custom', message: 'Choose the faculty member.' });
    if (a.kind === 'STUDENT' && !a.studentId) ctx.addIssue({ code: 'custom', message: 'Choose the student.' });
    if (a.kind === 'EXTERNAL' && !a.name) ctx.addIssue({ code: 'custom', message: 'External people need a name.' });
  });
export type LinkedPersonInput = z.infer<typeof linkedPersonInput>;

export const patentExtrasSchema = z.object({
  claimRole: z.enum(['AUTHOR', 'SUPERVISOR']).optional(),
  inventorLinks: z.array(linkedPersonInput).min(1).max(50).optional(),
  applicants: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
  licenceStatus: z.enum(['NONE', 'UNDER_NEGOTIATION', 'LICENSED', 'COMMERCIALISED']).optional(),
  technicalReportUrl: optText(500),
});

export const copyrightExtrasSchema = z.object({
  claimRole: z.enum(['AUTHOR', 'SUPERVISOR']).optional(),
  contributorLinks: z.array(linkedPersonInput).min(1).max(50).optional(),
  ownership: optText(300),
  registrationStatus: z.enum(['APPLIED', 'REGISTERED']).optional(),
});
