import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { CitationProfile, CITATION_SOURCES, type ICitationProfile, type ICitationSnapshot, type CitationSource } from '../models/CitationProfile.js';
import { Faculty } from '../models/Faculty.js';
import type { AuthenticatedUser } from '../types/index.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];

export const SOURCE_LABELS: Record<CitationSource, string> = { SCOPUS: 'Scopus', WOS: 'Web of Science', GOOGLE_SCHOLAR: 'Google Scholar' };

const ID_PATTERNS: Record<CitationSource, { re: RegExp; hint: string }> = {
  SCOPUS: { re: /^\d{6,15}$/, hint: 'A Scopus Author ID is digits only, e.g. 57201234567.' },
  WOS: { re: /^[A-Z]{1,3}-\d{4}-\d{4}$|^[A-Za-z0-9-]{4,40}$/, hint: 'A Web of Science ResearcherID looks like AAA-1234-2020.' },
  GOOGLE_SCHOLAR: { re: /^[A-Za-z0-9_-]{12}$/, hint: 'A Google Scholar user ID is 12 characters, from the profile link after "user=".' },
};

export const profileInput = z.object({
  source: z.enum(CITATION_SOURCES),
  authorIdentifier: z.string().trim().min(3).max(100),
  profileUrl: z.string().trim().url().max(500).optional().or(z.literal('').transform(() => undefined)),
});

export const snapshotInput = z.object({
  asOf: z.coerce.date(),
  documents: z.coerce.number().int().min(0).max(100000),
  citations: z.coerce.number().int().min(0).max(10000000),
  citationsExcludingSelf: z.coerce.number().int().min(0).optional(),
  hIndex: z.coerce.number().int().min(0).max(1000),
  hIndexExcludingSelf: z.coerce.number().int().min(0).optional(),
  i10Index: z.coerce.number().int().min(0).optional(),
  byYear: z.array(z.object({ year: z.coerce.number().int().min(1950).max(2100), citations: z.coerce.number().int().min(0) })).max(80).default([]),
  method: z.enum(['MANUAL', 'LICENSED_EXPORT', 'API']).default('MANUAL'),
  evidenceUrl: z.string().trim().max(500).optional().or(z.literal('').transform(() => undefined)),
  coverageNote: z.string().trim().max(500).optional().or(z.literal('').transform(() => undefined)),
  correctsSnapshotId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  correctionReason: z.string().trim().max(500).optional(),
});

export const verifyInput = z.object({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  remarks: z.string().trim().max(500).optional(),
});

/** Snapshots that still stand: not rejected and not replaced by a later correction */
function standing(p: Pick<ICitationProfile, 'snapshots'>) {
  const corrected = new Set(p.snapshots.filter((s) => s.correctsSnapshotId).map((s) => String(s.correctsSnapshotId)));
  return p.snapshots.filter((s) => s.verification !== 'REJECTED' && !corrected.has(String(s._id))).sort((a, b) => +new Date(b.asOf) - +new Date(a.asOf));
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

class CitationProfileService {
  private async facultyFor(facultyId: string) {
    const f = await Faculty.findById(facultyId).select('name employeeId departmentId userId').lean();
    if (!f) throw AppError.notFound('Faculty member not found.');
    return f;
  }

  private canView(f: { userId: unknown; departmentId: unknown }, user: AuthenticatedUser) {
    return LEADERS.includes(user.role) || String(f.userId) === user.id || (user.role === ROLES.HOD && String(f.departmentId) === user.departmentId);
  }

  private canEdit(f: { userId: unknown }, user: AuthenticatedUser) {
    return String(f.userId) === user.id || user.role === ROLES.ADMIN;
  }

  private present(p: ICitationProfile | Record<string, any>) {
    const o = typeof (p as ICitationProfile).toObject === 'function' ? (p as ICitationProfile).toObject() : p;
    const live = standing(o as ICitationProfile);
    const latestVerified = live.find((s) => s.verification === 'VERIFIED') ?? null;
    const latest = live[0] ?? null;
    return { ...o, latest, latestVerified, sourceLabel: SOURCE_LABELS[o.source as CitationSource] };
  }

  async mine(user: AuthenticatedUser) {
    const f = await Faculty.findOne({ userId: user.id }).select('_id').lean();
    if (!f) return [];
    return this.forFaculty(String(f._id), user);
  }

  async forFaculty(facultyId: string, user: AuthenticatedUser) {
    const f = await this.facultyFor(facultyId);
    if (!this.canView(f, user)) throw AppError.forbidden('You cannot view this faculty member’s citation profiles.');
    const rows = await CitationProfile.find({ facultyId: f._id }).sort({ source: 1 });
    return rows.map((r) => this.present(r));
  }

  async upsertProfile(facultyId: string, input: z.infer<typeof profileInput>, user: AuthenticatedUser, req?: Request) {
    const f = await this.facultyFor(facultyId);
    if (!this.canEdit(f, user)) throw AppError.forbidden('Only the faculty member or the Administrator can change their author IDs.');
    const pattern = ID_PATTERNS[input.source];
    if (!pattern.re.test(input.authorIdentifier)) throw AppError.badRequest(pattern.hint);
    const other = await CitationProfile.findOne({ source: input.source, authorIdentifier: input.authorIdentifier, facultyId: { $ne: f._id } }).select('facultyId').lean();
    if (other) throw AppError.conflict(`This ${SOURCE_LABELS[input.source]} ID is already linked to another faculty member.`);
    let p: ICitationProfile | null = await CitationProfile.findOne({ facultyId: f._id, source: input.source });
    const previous = p ? { authorIdentifier: p.authorIdentifier, profileUrl: p.profileUrl } : null;
    if (!p) p = new CitationProfile({ facultyId: f._id, departmentId: f.departmentId, source: input.source, snapshots: [] }) as ICitationProfile;
    p.authorIdentifier = input.authorIdentifier;
    p.profileUrl = input.profileUrl;
    p.departmentId = f.departmentId;
    await p.save();
    await recordAudit({
      userId: user.id,
      action: 'CITATION_PROFILE_SAVED',
      module: 'RESEARCH',
      resource: 'CitationProfile',
      resourceId: String(p._id),
      previousState: previous,
      newState: { source: input.source, authorIdentifier: input.authorIdentifier, profileUrl: input.profileUrl },
      req,
    });
    return this.present(p);
  }

  async addSnapshot(profileId: string, input: z.infer<typeof snapshotInput>, user: AuthenticatedUser, req?: Request) {
    const p = await CitationProfile.findById(profileId);
    if (!p) throw AppError.notFound('Citation profile not found.');
    const f = await this.facultyFor(String(p.facultyId));
    if (!this.canEdit(f, user)) throw AppError.forbidden('Only the faculty member or the Administrator can add citation figures.');

    const asOfYear = input.asOf.getUTCFullYear();
    if (input.asOf.getTime() > Date.now() + 86400000) throw AppError.badRequest('The "as of" date cannot be in the future.');
    if (input.hIndex > input.documents) throw AppError.badRequest('The h-index cannot be larger than the number of documents.');
    if (input.citationsExcludingSelf != null && input.citationsExcludingSelf > input.citations) throw AppError.badRequest('Citations without self-citations cannot exceed total citations.');
    if (input.hIndexExcludingSelf != null && input.hIndexExcludingSelf > input.hIndex) throw AppError.badRequest('The h-index without self-citations cannot exceed the h-index.');
    if (input.i10Index != null && p.source !== 'GOOGLE_SCHOLAR') throw AppError.badRequest('The i10-index is a Google Scholar figure only.');
    const years = input.byYear.map((y) => y.year);
    if (new Set(years).size !== years.length) throw AppError.badRequest('Each calendar year can appear once.');
    if (years.some((y) => y > asOfYear)) throw AppError.badRequest('Citations by year cannot include years after the "as of" date.');
    if (input.byYear.reduce((t, y) => t + y.citations, 0) > input.citations) throw AppError.badRequest('Citations by year add up to more than the total.');
    if (input.correctsSnapshotId) {
      if (!p.snapshots.id(input.correctsSnapshotId)) throw AppError.badRequest('The snapshot being corrected was not found.');
      if (!input.correctionReason || input.correctionReason.length < 5) throw AppError.badRequest('Say why the earlier figures are being corrected (at least 5 characters).');
    }

    p.snapshots.push({
      ...input,
      correctsSnapshotId: input.correctsSnapshotId ? new Types.ObjectId(input.correctsSnapshotId) : undefined,
      enteredBy: new Types.ObjectId(user.id),
      enteredByName: user.name,
      enteredAt: new Date(),
      verification: 'PENDING',
    } as ICitationSnapshot);
    await p.save();
    const snap = p.snapshots[p.snapshots.length - 1];
    await recordAudit({
      userId: user.id,
      action: input.correctsSnapshotId ? 'CITATION_SNAPSHOT_CORRECTED' : 'CITATION_SNAPSHOT_ADDED',
      module: 'RESEARCH',
      resource: 'CitationProfile',
      resourceId: String(p._id),
      details: { snapshotId: String(snap._id), source: p.source, citations: input.citations, hIndex: input.hIndex, asOf: input.asOf },
      reason: input.correctionReason,
      req,
    });
    return this.present(p);
  }

  async verifySnapshot(profileId: string, snapshotId: string, input: z.infer<typeof verifyInput>, user: AuthenticatedUser, req?: Request) {
    const p = await CitationProfile.findById(profileId);
    if (!p) throw AppError.notFound('Citation profile not found.');
    const f = await this.facultyFor(String(p.facultyId));
    const allowed = LEADERS.includes(user.role) || (user.role === ROLES.HOD && String(f.departmentId) === user.departmentId);
    if (!allowed) throw AppError.forbidden('Only the HOD, Dean, Principal or Administrator can verify citation figures.');
    if (String(f.userId) === user.id) throw AppError.forbidden('You cannot verify your own citation figures.');
    const snap = p.snapshots.id(snapshotId);
    if (!snap) throw AppError.notFound('Snapshot not found.');
    if (snap.verification !== 'PENDING') throw AppError.badRequest('These figures have already been reviewed.');
    if (input.decision === 'REJECTED' && (!input.remarks || input.remarks.length < 5)) throw AppError.badRequest('Give a reason for rejecting (at least 5 characters).');
    snap.verification = input.decision;
    snap.verifiedBy = new Types.ObjectId(user.id);
    snap.verifiedByName = user.name;
    snap.verifiedAt = new Date();
    snap.verificationRemarks = input.remarks;
    await p.save();
    await recordAudit({
      userId: user.id,
      action: input.decision === 'VERIFIED' ? 'CITATION_SNAPSHOT_VERIFIED' : 'CITATION_SNAPSHOT_REJECTED',
      module: 'RESEARCH',
      resource: 'CitationProfile',
      resourceId: String(p._id),
      details: { snapshotId },
      reason: input.remarks,
      req,
    });
    return this.present(p);
  }

  /** Figures waiting for a reviewer, within the reviewer's scope */
  async pending(user: AuthenticatedUser) {
    const scope: Record<string, unknown> = {};
    if (user.role === ROLES.HOD) scope.departmentId = new Types.ObjectId(user.departmentId);
    else if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only reviewers can see pending citation figures.');
    const rows = await CitationProfile.find({ ...scope, 'snapshots.verification': 'PENDING' })
      .populate('facultyId', 'name employeeId userId')
      .populate('departmentId', 'code')
      .lean();
    return rows
      .filter((r) => String((r.facultyId as unknown as { userId: unknown }).userId) !== user.id)
      .flatMap((r) =>
        r.snapshots
          .filter((s) => s.verification === 'PENDING')
          .map((s) => ({ profileId: r._id, source: r.source, sourceLabel: SOURCE_LABELS[r.source], authorIdentifier: r.authorIdentifier, profileUrl: r.profileUrl, faculty: r.facultyId, department: r.departmentId, snapshot: s }))
      );
  }

  /**
   * One database at a time: per-faculty figures from the latest verified snapshot.
   * Deliberately gives no summed h-index or summed citations: those are not institutional figures.
   */
  async report(f: { source: CitationSource; departmentId?: string }, user: AuthenticatedUser) {
    const filter: Record<string, unknown> = { source: f.source };
    if (user.role === ROLES.HOD) filter.departmentId = new Types.ObjectId(user.departmentId);
    else if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only the HOD, Dean, Principal or Administrator can see citation reports.');
    else if (f.departmentId) filter.departmentId = new Types.ObjectId(f.departmentId);
    const rows = await CitationProfile.find(filter).populate('facultyId', 'name employeeId designation').populate('departmentId', 'name code').lean();
    const faculty = rows
      .map((r) => {
        const live = standing(r as unknown as ICitationProfile);
        const v = live.find((s) => s.verification === 'VERIFIED') ?? null;
        return {
          profileId: r._id,
          faculty: r.facultyId,
          department: r.departmentId,
          authorIdentifier: r.authorIdentifier,
          profileUrl: r.profileUrl,
          verified: v && { asOf: v.asOf, documents: v.documents, citations: v.citations, citationsExcludingSelf: v.citationsExcludingSelf, hIndex: v.hIndex, i10Index: v.i10Index, byYear: v.byYear },
          pendingNewer: live.length > 0 && live[0].verification === 'PENDING',
        };
      })
      .sort((a, b) => (b.verified?.hIndex ?? -1) - (a.verified?.hIndex ?? -1));
    const hs = faculty.filter((x) => x.verified).map((x) => x.verified!.hIndex);
    const lastVerified = faculty.map((x) => x.verified?.asOf).filter(Boolean).sort().reverse()[0] ?? null;
    return {
      source: f.source,
      sourceLabel: SOURCE_LABELS[f.source],
      faculty,
      summary: {
        profiles: faculty.length,
        withVerifiedFigures: hs.length,
        medianHIndex: median(hs),
        highestHIndex: hs.length ? Math.max(...hs) : null,
        hIndexBands: { '0-4': hs.filter((h) => h < 5).length, '5-9': hs.filter((h) => h >= 5 && h < 10).length, '10-19': hs.filter((h) => h >= 10 && h < 20).length, '20+': hs.filter((h) => h >= 20).length },
        latestVerifiedAsOf: lastVerified,
      },
      note: `${SOURCE_LABELS[f.source]} figures only. H-indices and author citations are not added up: shared papers would be counted more than once.`,
    };
  }
}

export const citationProfileService = new CitationProfileService();
