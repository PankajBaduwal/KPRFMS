import { researchLinkService } from './research-link.service.js';
import { Types } from 'mongoose';
import type { Request } from 'express';
import {
  CanonicalPublication,
  type ICanonicalPublication,
  type IPublicationAuthor,
  type IIndexingEntry,
  type CollaborationTag,
  normalizeDoi,
  normalizeTitle,
} from '../models/CanonicalPublication.js';
import { Publication, type IPublicationDoc } from '../models/Publication.js';
import { Faculty } from '../models/Faculty.js';
import { Student } from '../models/Student.js';
import { PartnerInstitution } from '../models/PartnerInstitution.js';
import { AcademicYear } from '../models/AcademicYear.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { identifierKey } from '../models/linkedPerson.js';
import { peopleFromNames } from './ipr-people.service.js';
import type { AuthenticatedUser } from '../types/index.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { getInstitutionProfile } from '../utils/institution.js';
import { notificationService } from './notification.service.js';
import type { AuthorInput, CanonicalUpdateInput, ClaimExtras, IndexingInput } from '../validators/research-record.validator.js';

/** FacultyCore serves Indian institutions: affiliations in India are national collaborations */
export const HOME_COUNTRY = 'IN';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const REVIEWERS: string[] = [...LEADERS, ROLES.HOD];

const BIBLIO_FIELDS = ['title', 'publicationType', 'journalOrConference', 'publisher', 'issn', 'doi', 'url', 'publicationDate', 'volume', 'issue', 'pages'] as const;

/** Legacy single-value indexing on each claim, derived from the canonical record's list (best first) */
const LEGACY_INDEX: Record<string, string> = {
  SCIE: 'SCIE',
  SSCI: 'WEB_OF_SCIENCE',
  AHCI: 'WEB_OF_SCIENCE',
  ESCI: 'WEB_OF_SCIENCE',
  WOS_UNSPECIFIED: 'WEB_OF_SCIENCE',
  SCOPUS: 'SCOPUS',
  UGC_CARE: 'UGC_CARE',
  PUBMED: 'PUBMED',
  IEEE_XPLORE: 'IEEE_XPLORE',
  DBLP: 'OTHER',
  OTHER: 'OTHER',
};
const INDEX_PRIORITY = ['SCIE', 'SSCI', 'AHCI', 'SCOPUS', 'ESCI', 'WOS_UNSPECIFIED', 'PUBMED', 'IEEE_XPLORE', 'UGC_CARE', 'DBLP', 'OTHER'];

const oid = (v: unknown) => new Types.ObjectId(String(v));
const same = (a: unknown, b: unknown) => a != null && b != null && String(a) === String(b);

export function legacyFromIndexing(entries: IIndexingEntry[]): { indexing: string; quartile: string; impactFactor: number } {
  if (entries.length === 0) return { indexing: 'NONE', quartile: 'NA', impactFactor: 0 };
  const best = [...entries].sort((a, b) => INDEX_PRIORITY.indexOf(a.database) - INDEX_PRIORITY.indexOf(b.database))[0];
  const quartiles = entries.map((e) => e.quartile).filter((q) => q && q !== 'NA').sort();
  const ifs = entries.map((e) => e.impactFactor ?? 0);
  return { indexing: LEGACY_INDEX[best.database] ?? 'OTHER', quartile: quartiles[0] ?? 'NA', impactFactor: Math.max(0, ...ifs) };
}

/** Best-effort conversion of the old single indexing field into a list entry (the WoS collection is unknown) */
export function indexingFromLegacy(indexing?: string, quartile?: string, impactFactor?: number): IIndexingEntry[] {
  if (!indexing || indexing === 'NONE') return [];
  const map: Record<string, IIndexingEntry['database']> = {
    SCOPUS: 'SCOPUS',
    SCI: 'SCIE',
    SCIE: 'SCIE',
    WEB_OF_SCIENCE: 'WOS_UNSPECIFIED',
    UGC_CARE: 'UGC_CARE',
    IEEE_XPLORE: 'IEEE_XPLORE',
    PUBMED: 'PUBMED',
    OTHER: 'OTHER',
  };
  const q = (quartile as IIndexingEntry['quartile']) || 'NA';
  return [{ database: map[indexing] ?? 'OTHER', quartile: q, quartileSource: 'NONE' /* older records never said where the quartile came from */, impactFactor: impactFactor || undefined }];
}

/** Academic year containing a date: from the Academic calendar master, else June–May */
export async function academicYearFor(date: Date): Promise<string> {
  const ay = await AcademicYear.findOne({ startDate: { $lte: date }, endDate: { $gte: date } }).select('name').lean();
  if (ay?.name) return ay.name;
  const y = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 5 ? y : y - 1;
  return `${start}-${start + 1}`;
}

function positionFor(authors: IPublicationAuthor[], facultyId: unknown) {
  const a = authors.find((x) => same(x.facultyId, facultyId));
  if (!a) return null;
  const authorPosition = a.order === 1 ? 'FIRST_AUTHOR' : a.isCorresponding ? 'CORRESPONDING_AUTHOR' : a.order === 2 ? 'SECOND_AUTHOR' : 'CO_AUTHOR';
  return { authorPosition, correspondingAuthor: a.isCorresponding, name: a.name };
}

const indexKey = (e: Pick<IIndexingEntry, 'database' | 'otherName'>) => `${e.database}:${(e.otherName ?? '').toLowerCase()}`;

function assertUniqueIndexing(entries: Array<Pick<IIndexingEntry, 'database' | 'otherName'>>) {
  const seen = new Set<string>();
  for (const e of entries) {
    const k = indexKey(e);
    if (seen.has(k)) throw AppError.badRequest(`${e.database}${e.otherName ? ` (${e.otherName})` : ''} is listed twice under indexing.`);
    seen.add(k);
  }
}

class ResearchRecordService {
  // ---------------------------------------------------------------- authors

  private async ownAffiliation() {
    return { name: (await getInstitutionProfile()).name, country: HOME_COUNTRY };
  }

  /** Turns submitted author rows into stored authors, keeping each person's original department and confirmation */
  private async resolveAuthors(input: AuthorInput[], canonical: ICanonicalPublication | null) {
    const existing = canonical?.authors ?? [];
    const claimants = canonical ? await Publication.find({ canonicalId: canonical._id }).select('facultyId').lean() : [];
    const claimed = new Set(claimants.map((c) => String(c.facultyId)));
    const own = await this.ownAffiliation();

    const facultyIds = input.filter((a) => a.kind === 'FACULTY').map((a) => a.facultyId!);
    const studentIds = input.filter((a) => a.kind === 'STUDENT').map((a) => a.studentId!);
    if (new Set(facultyIds).size !== facultyIds.length) throw AppError.badRequest('The same faculty member is listed twice as an author.');
    if (new Set(studentIds).size !== studentIds.length) throw AppError.badRequest('The same student is listed twice as an author.');

    const [faculty, students, partners] = await Promise.all([
      Faculty.find({ _id: { $in: facultyIds } }).select('name departmentId userId').lean(),
      Student.find({ _id: { $in: studentIds } }).select('name registerNumber programId programCode batch departmentId').lean(),
      PartnerInstitution.find({ _id: { $in: input.flatMap((a) => a.affiliations.map((f) => f.partnerInstitutionId).filter(Boolean)) as string[] } })
        .select('name country')
        .lean(),
    ]);
    const fById = new Map(faculty.map((f) => [String(f._id), f]));
    const sById = new Map(students.map((s) => [String(s._id), s]));
    const pById = new Map(partners.map((p) => [String(p._id), p]));

    const newlyPending: Array<{ facultyId: string; userId: string; name: string }> = [];
    const authors: IPublicationAuthor[] = input.map((a, i) => {
      const affiliations = a.affiliations.map((f) => {
        const p = f.partnerInstitutionId ? pById.get(f.partnerInstitutionId) : undefined;
        if (f.partnerInstitutionId && !p) throw AppError.badRequest(`Affiliation "${f.name}" refers to a partner institution that no longer exists.`);
        return { name: f.name || p!.name, partnerInstitutionId: p ? p._id : undefined, department: f.department, country: f.country ?? p?.country };
      });
      const base = { order: i + 1, isCorresponding: a.isCorresponding, orcid: a.orcid };
      if (a.kind === 'FACULTY') {
        const f = fById.get(a.facultyId!);
        if (!f) throw AppError.badRequest('One of the faculty authors was not found.');
        const prev = existing.find((x) => same(x.facultyId, f._id));
        let confirmation: IPublicationAuthor['confirmation'] = claimed.has(String(f._id)) ? 'CONFIRMED' : (prev?.confirmation ?? 'PENDING');
        if (confirmation === 'DECLINED' || confirmation === 'NOT_REQUIRED') confirmation = claimed.has(String(f._id)) ? 'CONFIRMED' : 'PENDING';
        if (confirmation === 'PENDING' && !prev) newlyPending.push({ facultyId: String(f._id), userId: String(f.userId), name: f.name });
        return {
          ...base,
          kind: 'FACULTY',
          name: a.name || f.name,
          facultyId: f._id,
          departmentId: prev?.departmentId ?? f.departmentId,
          affiliations: affiliations.length ? affiliations : [own],
          confirmation,
          confirmedAt: confirmation === 'CONFIRMED' ? (prev?.confirmedAt ?? new Date()) : undefined,
        } as IPublicationAuthor;
      }
      if (a.kind === 'STUDENT') {
        const st = sById.get(a.studentId!);
        if (!st) throw AppError.badRequest('One of the student authors was not found.');
        const prev = existing.find((x) => same(x.studentId, st._id));
        return {
          ...base,
          kind: 'STUDENT',
          name: a.name || st.name,
          studentId: st._id,
          registerNumber: st.registerNumber,
          programId: st.programId,
          programCode: st.programCode,
          batch: st.batch,
          departmentId: prev?.departmentId ?? st.departmentId,
          affiliations: affiliations.length ? affiliations : [own],
          confirmation: 'NOT_REQUIRED',
        } as IPublicationAuthor;
      }
      return { ...base, kind: 'EXTERNAL', name: a.name, affiliations, confirmation: 'NOT_REQUIRED' } as IPublicationAuthor;
    });
    return { authors, newlyPending };
  }

  /** Departments, partners and collaboration classes from the author list (classes overlap; never add them up) */
  async computeDerived(doc: ICanonicalPublication) {
    const internal = doc.authors.filter((a) => a.kind !== 'EXTERNAL');
    const depts = [...new Set(internal.map((a) => a.departmentId && String(a.departmentId)).filter(Boolean) as string[])];
    const outside = doc.authors.flatMap((a) => (a.kind === 'EXTERNAL' ? a.affiliations : a.affiliations.filter((f) => f.partnerInstitutionId)));
    const partnerIds = [...new Set(outside.map((f) => f.partnerInstitutionId && String(f.partnerInstitutionId)).filter(Boolean) as string[])];
    const partners = partnerIds.length ? await PartnerInstitution.find({ _id: { $in: partnerIds } }).select('type country').lean() : [];

    const tags = new Set<CollaborationTag>();
    const hasF = internal.some((a) => a.kind === 'FACULTY');
    const hasS = internal.some((a) => a.kind === 'STUDENT');
    if (hasF && hasS) tags.add('FACULTY_STUDENT');
    else if (hasF) tags.add('FACULTY_ONLY');
    else if (hasS) tags.add('STUDENT_ONLY');
    if (depts.length >= 2) tags.add('INTER_DEPARTMENTAL');
    else if (internal.length >= 2 && depts.length === 1) tags.add('INTRA_DEPARTMENTAL');
    if (doc.interdisciplinary?.verified) tags.add('INTERDISCIPLINARY');
    const countries = [...outside.map((f) => f.country), ...partners.map((p) => p.country)].filter(Boolean) as string[];
    if (countries.some((c) => c === HOME_COUNTRY)) tags.add('NATIONAL');
    if (countries.some((c) => c !== HOME_COUNTRY)) tags.add('INTERNATIONAL');
    if (partners.some((p) => p.type === 'INDUSTRY')) tags.add('INDUSTRY');

    doc.departmentIds = depts.map(oid);
    doc.partnerInstitutionIds = partnerIds.map(oid);
    doc.collaborationTags = [...tags];
  }

  /** Copies the shared record's details onto every faculty claim, so existing screens and counts stay correct */
  async syncClaims(doc: ICanonicalPublication, opts: { dateChanged?: boolean } = {}) {
    const legacy = legacyFromIndexing(doc.indexing);
    const set: Record<string, unknown> = {
      title: doc.title,
      publicationType: doc.publicationType,
      journalOrConference: doc.venue,
      publisher: doc.publisher,
      issn: doc.issn,
      doi: doc.doi,
      url: doc.url,
      publicationDate: doc.publicationDate,
      volume: doc.volume,
      issue: doc.issue,
      pages: doc.pages,
      numberOfAuthors: Math.max(1, doc.authors.length),
      ...legacy,
    };
    if (opts.dateChanged) set.academicYear = await academicYearFor(doc.publicationDate);
    await Publication.updateMany({ canonicalId: doc._id }, { $set: set });
    const claims = await Publication.find({ canonicalId: doc._id }).select('facultyId claimRole').lean();
    for (const c of claims) {
      const pos = positionFor(doc.authors, c.facultyId);
      const coAuthors = doc.authors.filter((a) => !same(a.facultyId, c.facultyId)).map((a) => a.name);
      await Publication.updateOne(
        { _id: c._id },
        { $set: { coAuthors, ...(pos ? { authorPosition: pos.authorPosition, correspondingAuthor: pos.correspondingAuthor } : {}) } }
      );
    }
  }

  private async notifyPending(list: Array<{ userId: string; name: string }>, doc: ICanonicalPublication, actor: { id: string; name?: string }) {
    for (const p of list) {
      if (same(p.userId, actor.id)) continue;
      await notificationService
        .notifySystemNotification({
          recipientId: p.userId,
          senderId: actor.id,
          title: 'Are you an author of this paper?',
          message: `${actor.name ?? 'A colleague'} listed you as an author of "${doc.title}". Confirm it to add it to your profile, or say it is not you.`,
          actionUrl: '/portal/research-outputs?tab=confirm',
        })
        .catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- claims

  /** Call before creating a claim: a faculty member may record the same paper only once */
  async assertNotAlreadyClaimed(facultyId: unknown, doi?: string | null, exceptClaimId?: unknown) {
    const n = normalizeDoi(doi);
    if (!n) return;
    const existing = await CanonicalPublication.findOne({ doi: n, status: 'ACTIVE' }).select('_id').lean();
    if (!existing) return;
    const filter: Record<string, unknown> = { canonicalId: existing._id, facultyId };
    if (exceptClaimId) filter._id = { $ne: exceptClaimId };
    const dup = await Publication.findOne(filter)
      .select('_id title')
      .lean();
    if (dup) throw new AppError(`You have already recorded this paper ("${dup.title}").`, 409, 'DUPLICATE_CLAIM', [{ publicationId: String(dup._id) }]);
  }

  /** Links a newly saved claim to the shared record for its DOI, or creates one (flagging look-alikes for review). */
  async linkClaim(
    claim: IPublicationDoc,
    extras: ClaimExtras = {},
    actor: { id: string; name?: string },
    opts: { notify?: boolean } = { notify: true }
  ): Promise<{ canonical: ICanonicalPublication; linkedToExisting: boolean; possibleDuplicates: number }> {
    const faculty = await Faculty.findById(claim.facultyId).select('name departmentId userId').lean();
    if (!faculty) throw AppError.notFound('Faculty profile not found.');
    const doi = normalizeDoi(claim.doi);
    let canonical: ICanonicalPublication | null = doi ? await CanonicalPublication.findOne({ doi, status: 'ACTIVE' }) : null;
    const linkedToExisting = !!canonical;
    let newlyPending: Array<{ facultyId: string; userId: string; name: string }> = [];
    let possibleDuplicates = 0;

    if (canonical) {
      // The shared record already exists: make sure this faculty member appears on it as an author
      if (claim.claimRole !== 'SUPERVISOR') {
        const mine = canonical.authors.find((a) => same(a.facultyId, faculty._id));
        if (mine) {
          mine.confirmation = 'CONFIRMED';
          mine.confirmedAt = mine.confirmedAt ?? new Date();
        } else {
          const byName = canonical.authors.find((a) => a.kind === 'EXTERNAL' && normalizeTitle(a.name) === normalizeTitle(faculty.name));
          if (byName) {
            byName.kind = 'FACULTY';
            byName.facultyId = faculty._id;
            byName.departmentId = faculty.departmentId;
            byName.confirmation = 'CONFIRMED';
            byName.confirmedAt = new Date();
            if (!byName.affiliations.length) byName.affiliations = [await this.ownAffiliation()];
          } else {
            canonical.authors.push({
              order: canonical.authors.length + 1,
              name: faculty.name,
              kind: 'FACULTY',
              facultyId: faculty._id,
              departmentId: faculty.departmentId,
              isCorresponding: !!claim.correspondingAuthor,
              affiliations: [await this.ownAffiliation()],
              confirmation: 'CONFIRMED',
              confirmedAt: new Date(),
            } as IPublicationAuthor);
          }
        }
      }
      // Add indexing the shared record does not have yet; never overwrite what is there
      const incoming = extras.indexingEntries ?? indexingFromLegacy(claim.indexing, claim.quartile, claim.impactFactor);
      const have = new Set(canonical.indexing.map(indexKey));
      for (const e of incoming) if (!have.has(indexKey(e as IIndexingEntry))) canonical.indexing.push(e as IIndexingEntry);
    } else {
      const indexing = (extras.indexingEntries as IIndexingEntry[] | undefined) ?? indexingFromLegacy(claim.indexing, claim.quartile, claim.impactFactor);
      assertUniqueIndexing(indexing);
      canonical = new CanonicalPublication({
        title: claim.title,
        normalizedTitle: normalizeTitle(claim.title),
        publicationType: claim.publicationType,
        venue: claim.journalOrConference,
        publisher: claim.publisher,
        issn: claim.issn,
        isbn: extras.isbn,
        doi,
        otherIdentifiers: extras.otherIdentifiers ?? [],
        url: claim.url,
        publicationDate: claim.publicationDate,
        year: claim.publicationDate.getUTCFullYear(),
        volume: claim.volume,
        issue: claim.issue,
        pages: claim.pages,
        indexing,
        createdBy: oid(actor.id),
      }) as ICanonicalPublication;
      if (extras.authors?.length) {
        const r = await this.resolveAuthors(extras.authors, null);
        canonical.authors = r.authors;
        newlyPending = r.newlyPending;
        const listed = r.authors.some((a) => same(a.facultyId, faculty._id));
        if (claim.claimRole !== 'SUPERVISOR' && !listed) throw AppError.badRequest('Add yourself to the author list, or record this as a supervised student paper.');
        if (claim.claimRole === 'SUPERVISOR' && listed) throw AppError.badRequest('You are listed as an author, so record this as your own paper rather than as supervisor.');
        if (claim.claimRole === 'SUPERVISOR' && !r.authors.some((a) => a.kind === 'STUDENT'))
          throw AppError.badRequest('A supervised paper must list at least one student author.');
        const me = canonical.authors.find((a) => same(a.facultyId, faculty._id));
        if (me) {
          me.confirmation = 'CONFIRMED';
          me.confirmedAt = new Date();
        }
        newlyPending = newlyPending.filter((p) => p.facultyId !== String(faculty._id));
      } else {
        canonical.authors = await this.defaultAuthors(claim, faculty);
      }
      // Same title in the same or a neighbouring year, unless both carry different DOIs: ask a reviewer
      const lookalikes = await CanonicalPublication.find({
        status: 'ACTIVE',
        normalizedTitle: canonical.normalizedTitle,
        year: { $in: [canonical.year - 1, canonical.year, canonical.year + 1] },
      })
        .select('_id doi')
        .lean();
      const candidates = lookalikes.filter((c) => !(c.doi && doi && c.doi !== doi));
      possibleDuplicates = candidates.length;
      if (candidates.length) canonical.duplicateReview = { status: 'PENDING', candidateIds: candidates.map((c) => c._id), reason: 'Same title' } as ICanonicalPublication['duplicateReview'];
    }

    await this.computeDerived(canonical);
    await canonical.save();
    claim.canonicalId = canonical._id;
    await Publication.updateOne({ _id: claim._id }, { $set: { canonicalId: canonical._id } });
    await this.syncClaims(canonical);
    if (opts.notify !== false) await this.notifyPending(newlyPending, canonical, actor);
    return { canonical, linkedToExisting, possibleDuplicates };
  }

  /** Author list for a record entered the old way: the claimant at their stated position, co-author names around them */
  private async defaultAuthors(claim: IPublicationDoc, faculty: { _id: Types.ObjectId; name: string; departmentId: Types.ObjectId }) {
    const own = await this.ownAffiliation();
    const others = (claim.coAuthors ?? []).filter((n) => n && normalizeTitle(n) !== normalizeTitle(faculty.name));
    const names: Array<{ name: string; me: boolean }> = others.map((n) => ({ name: n, me: false }));
    if (claim.claimRole !== 'SUPERVISOR') {
      const at = claim.authorPosition === 'FIRST_AUTHOR' ? 0 : claim.authorPosition === 'SECOND_AUTHOR' ? Math.min(1, names.length) : claim.authorPosition === 'CORRESPONDING_AUTHOR' ? 0 : names.length;
      names.splice(at, 0, { name: faculty.name, me: true });
    }
    return names.map(
      (n, i) =>
        ({
          order: i + 1,
          name: n.name,
          kind: n.me ? 'FACULTY' : 'EXTERNAL',
          facultyId: n.me ? faculty._id : undefined,
          departmentId: n.me ? faculty.departmentId : undefined,
          isCorresponding: n.me ? !!claim.correspondingAuthor || claim.authorPosition === 'CORRESPONDING_AUTHOR' : false,
          affiliations: n.me ? [own] : [],
          confirmation: n.me ? 'CONFIRMED' : 'NOT_REQUIRED',
          confirmedAt: n.me ? new Date() : undefined,
        }) as IPublicationAuthor
    );
  }

  /**
   * Before a claimant saves edits to shared details: refused when a colleague's claim on the same paper
   * is already verified (a reviewer must correct it), or when the new DOI belongs to another record they already hold.
   */
  async assertClaimEditAllowed(claim: IPublicationDoc, data: Record<string, unknown>, user: AuthenticatedUser) {
    if (!claim.canonicalId) return;
    const touches = BIBLIO_FIELDS.some((f) => f in data) || 'indexing' in data || 'quartile' in data || 'indexingEntries' in data;
    if (!touches || REVIEWERS.includes(user.role)) {
      if ('doi' in data) await this.assertNotAlreadyClaimed(claim.facultyId, data.doi as string, claim._id);
      return;
    }
    const verifiedOther = await Publication.countDocuments({ canonicalId: claim.canonicalId, _id: { $ne: claim._id }, verificationStatus: 'VERIFIED' });
    const changed = BIBLIO_FIELDS.some((f) => f in data && String(data[f] ?? '') !== String((claim as unknown as Record<string, unknown>)[f] ?? ''));
    if (verifiedOther > 0 && changed)
      throw new AppError(
        'Colleagues share this paper and their record of it is already verified. Ask your HOD to correct the shared details.',
        409,
        'SHARED_RECORD_LOCKED'
      );
    if ('doi' in data) await this.assertNotAlreadyClaimed(claim.facultyId, data.doi as string, claim._id);
  }

  /** After a claimant edits their record: move it to another shared record if the DOI now points there, else update the shared one */
  async afterClaimEdited(claim: IPublicationDoc, data: Record<string, unknown> & ClaimExtras, actor: { id: string; name?: string }) {
    if (!claim.canonicalId) {
      await this.linkClaim(claim, data, actor);
      return;
    }
    const canonical = await CanonicalPublication.findById(claim.canonicalId);
    if (!canonical) {
      claim.canonicalId = undefined;
      await this.linkClaim(claim, data, actor);
      return;
    }
    const doi = normalizeDoi(claim.doi);
    if (doi && doi !== canonical.doi) {
      const other = await CanonicalPublication.findOne({ doi, status: 'ACTIVE', _id: { $ne: canonical._id } });
      if (other) {
        await Publication.updateOne({ _id: claim._id }, { $unset: { canonicalId: 1 } });
        await this.releaseClaim(canonical, claim.facultyId);
        claim.canonicalId = undefined;
        await this.linkClaim(claim, data, actor);
        return;
      }
    }
    const dateChanged = canonical.publicationDate.getTime() !== new Date(claim.publicationDate).getTime();
    canonical.title = claim.title;
    canonical.normalizedTitle = normalizeTitle(claim.title);
    canonical.publicationType = claim.publicationType;
    canonical.venue = claim.journalOrConference;
    canonical.publisher = claim.publisher;
    canonical.issn = claim.issn;
    canonical.doi = doi;
    canonical.url = claim.url;
    canonical.publicationDate = claim.publicationDate;
    canonical.year = new Date(claim.publicationDate).getUTCFullYear();
    canonical.volume = claim.volume;
    canonical.issue = claim.issue;
    canonical.pages = claim.pages;
    if (data.isbn !== undefined) canonical.isbn = data.isbn;
    if (data.otherIdentifiers) canonical.otherIdentifiers = data.otherIdentifiers;
    if (data.indexingEntries) {
      assertUniqueIndexing(data.indexingEntries);
      canonical.indexing = data.indexingEntries as IIndexingEntry[];
    } else if (('indexing' in data || 'quartile' in data) && canonical.indexing.length <= 1) {
      canonical.indexing = indexingFromLegacy(claim.indexing, claim.quartile, claim.impactFactor);
    }
    let newlyPending: Array<{ facultyId: string; userId: string; name: string }> = [];
    if (data.authors) {
      const r = await this.resolveAuthors(data.authors, canonical);
      this.assertClaimantsKept(canonical, r.authors, await this.claimantIds(canonical._id), false);
      canonical.authors = r.authors;
      newlyPending = r.newlyPending;
    }
    await this.computeDerived(canonical);
    await canonical.save();
    await this.syncClaims(canonical, { dateChanged });
    await this.notifyPending(newlyPending, canonical, actor);
  }

  /** A claim was deleted (or moved): forget the shared record if nobody else holds it */
  async releaseClaim(canonical: ICanonicalPublication | null, facultyId: unknown) {
    if (!canonical) return;
    const remaining = await Publication.countDocuments({ canonicalId: canonical._id });
    if (remaining === 0) {
      await CanonicalPublication.updateMany({ 'duplicateReview.candidateIds': canonical._id }, { $pull: { 'duplicateReview.candidateIds': canonical._id } });
      await CanonicalPublication.updateMany({ 'duplicateReview.status': 'PENDING', 'duplicateReview.candidateIds': { $size: 0 } }, { $set: { 'duplicateReview.status': 'NONE' } });
      await CanonicalPublication.deleteOne({ _id: canonical._id });
      return;
    }
    const a = canonical.authors.find((x) => same(x.facultyId, facultyId));
    if (a && a.confirmation === 'CONFIRMED') {
      a.confirmation = 'PENDING';
      a.confirmedAt = undefined;
      await canonical.save();
    }
  }

  async afterClaimDeleted(claim: IPublicationDoc) {
    if (!claim.canonicalId) return;
    await this.releaseClaim(await CanonicalPublication.findById(claim.canonicalId), claim.facultyId);
  }

  private async claimantIds(canonicalId: unknown) {
    return (await Publication.find({ canonicalId: canonicalId as Types.ObjectId }).select('facultyId').lean()).map((c) => String(c.facultyId));
  }

  private assertClaimantsKept(canonical: ICanonicalPublication, next: IPublicationAuthor[], claimants: string[], reviewer: boolean) {
    if (reviewer) return;
    for (const fid of claimants) {
      const wasAuthor = canonical.authors.some((a) => same(a.facultyId, fid));
      if (wasAuthor && !next.some((a) => same(a.facultyId, fid)))
        throw AppError.badRequest('A colleague who has recorded this paper cannot be removed from its authors. They can delete their own record, or a reviewer can correct it.');
    }
  }

  // ---------------------------------------------------------------- shared record view and edits

  private async access(canonical: ICanonicalPublication, user: AuthenticatedUser) {
    const claims = await Publication.find({ canonicalId: canonical._id }).select('userId departmentId verificationStatus').lean();
    const isClaimant = claims.some((c) => same(c.userId, user.id));
    const hodHere =
      user.role === ROLES.HOD && !!user.departmentId && (canonical.departmentIds.some((d) => same(d, user.departmentId)) || claims.some((c) => same(c.departmentId, user.departmentId)));
    const reviewer = LEADERS.includes(user.role) || hodHere;
    const locked = claims.some((c) => c.verificationStatus === 'VERIFIED');
    const myFaculty = user.role === ROLES.FACULTY || user.role === ROLES.HOD ? await Faculty.findOne({ userId: user.id }).select('_id').lean() : null;
    const listed = !!myFaculty && canonical.authors.some((a) => same(a.facultyId, myFaculty._id));
    const sameDeptVerified = claims.some((c) => c.verificationStatus === 'VERIFIED' && same(c.departmentId, user.departmentId));
    const canView = reviewer || isClaimant || listed || sameDeptVerified;
    const canEdit = reviewer || (isClaimant && !locked);
    return { canView, canEdit, reviewer, locked, needsReason: locked, isClaimant };
  }

  async get(id: string, user: AuthenticatedUser) {
    let canonical = await CanonicalPublication.findById(id);
    if (canonical?.status === 'MERGED' && canonical.mergedInto) canonical = await CanonicalPublication.findById(canonical.mergedInto);
    if (!canonical) throw AppError.notFound('Publication record not found.');
    const acc = await this.access(canonical, user);
    if (!acc.canView) throw AppError.forbidden('You cannot view this publication record.');
    return this.present(canonical, acc);
  }

  async getByClaim(claimId: string, user: AuthenticatedUser) {
    const claim = await Publication.findById(claimId).select('canonicalId userId').lean();
    if (!claim) throw AppError.notFound('Publication not found.');
    if (!claim.canonicalId) {
      // Records from before shared records existed are linked on first open
      const full = await Publication.findById(claimId);
      if (!full) throw AppError.notFound('Publication not found.');
      await this.linkClaim(full, {}, { id: user.id, name: user.name }, { notify: false });
      return this.get(String(full.canonicalId), user);
    }
    return this.get(String(claim.canonicalId), user);
  }

  private async present(canonical: ICanonicalPublication, acc: Awaited<ReturnType<ResearchRecordService['access']>>) {
    const [doc, claims] = await Promise.all([
      CanonicalPublication.findById(canonical._id)
        .populate('authors.facultyId', 'name employeeId')
        .populate('authors.departmentId', 'name code')
        .populate('authors.affiliations.partnerInstitutionId', 'name type country')
        .populate('partnerInstitutionIds', 'name type country qsRankings')
        .populate('departmentIds', 'name code')
        .lean(),
      Publication.find({ canonicalId: canonical._id })
        .select('facultyId departmentId verificationStatus claimRole academicYear')
        .populate('facultyId', 'name employeeId')
        .populate('departmentId', 'code')
        .lean(),
    ]);
    return { ...doc, claims, access: { canEdit: acc.canEdit, locked: acc.locked, needsReason: acc.locked, reviewer: acc.reviewer } };
  }

  async update(id: string, input: CanonicalUpdateInput, user: AuthenticatedUser, req?: Request) {
    const canonical = await CanonicalPublication.findById(id);
    if (!canonical || canonical.status !== 'ACTIVE') throw AppError.notFound('Publication record not found.');
    const acc = await this.access(canonical, user);
    if (!acc.canEdit)
      throw AppError.forbidden(acc.locked ? 'This paper is verified. Only a reviewer can correct it.' : 'Only colleagues who recorded this paper, or a reviewer, can edit it.');
    if (acc.locked && (!input.reason || input.reason.length < 5)) throw AppError.badRequest('Give a reason for correcting a verified paper (at least 5 characters).');
    if (input.interdisciplinary && !acc.reviewer) throw AppError.forbidden('Only a reviewer can confirm a paper as interdisciplinary.');

    const before = { authors: canonical.authors.map((a) => ({ order: a.order, name: a.name, kind: a.kind })), indexing: canonical.indexing, doi: canonical.doi, title: canonical.title };
    const dateBefore = canonical.publicationDate.getTime();

    if (input.doi !== undefined) {
      const n = input.doi ? normalizeDoi(input.doi) : undefined;
      if (input.doi && !n) throw AppError.badRequest('That does not look like a DOI (it should start with 10.).');
      if (n && n !== canonical.doi) {
        const other = await CanonicalPublication.findOne({ doi: n, status: 'ACTIVE', _id: { $ne: canonical._id } }).select('_id title').lean();
        if (other)
          throw new AppError(`Another record already has this DOI ("${other.title}"). Merge the two records instead.`, 409, 'DOI_IN_USE', [{ canonicalId: String(other._id) }]);
      }
      canonical.doi = n;
    }
    if (input.title) {
      canonical.title = input.title;
      canonical.normalizedTitle = normalizeTitle(input.title);
    }
    if (input.publicationType) canonical.publicationType = input.publicationType;
    if (input.venue) canonical.venue = input.venue;
    for (const k of ['publisher', 'issn', 'isbn', 'url', 'volume', 'issue', 'pages'] as const) if (k in input) canonical[k] = input[k];
    if (input.otherIdentifiers) canonical.otherIdentifiers = input.otherIdentifiers;
    if (input.publicationDate) {
      canonical.publicationDate = input.publicationDate;
      canonical.year = input.publicationDate.getUTCFullYear();
    }
    if (input.indexing) {
      assertUniqueIndexing(input.indexing);
      canonical.indexing = input.indexing as IIndexingEntry[];
    }
    if (input.interdisciplinary) {
      canonical.interdisciplinary = {
        verified: input.interdisciplinary.verified,
        subjects: input.interdisciplinary.subjects,
        verifiedBy: input.interdisciplinary.verified ? oid(user.id) : undefined,
        verifiedAt: input.interdisciplinary.verified ? new Date() : undefined,
      };
    }
    let newlyPending: Array<{ facultyId: string; userId: string; name: string }> = [];
    if (input.authors) {
      const r = await this.resolveAuthors(input.authors, canonical);
      const claimants = await Publication.find({ canonicalId: canonical._id }).select('facultyId claimRole').lean();
      this.assertClaimantsKept(canonical, r.authors, claimants.filter((c) => c.claimRole !== 'SUPERVISOR').map((c) => String(c.facultyId)), acc.reviewer);
      // A reviewer removing a claimant's authorship must also handle their record; refuse silently orphaning it
      for (const c of claimants)
        if (c.claimRole !== 'SUPERVISOR' && !r.authors.some((a) => same(a.facultyId, c.facultyId)))
          throw AppError.badRequest('Someone who recorded this paper would no longer be an author. Return their record for correction first.');
      canonical.authors = r.authors;
      newlyPending = r.newlyPending;
    }

    await this.computeDerived(canonical);
    await canonical.save();
    await this.syncClaims(canonical, { dateChanged: canonical.publicationDate.getTime() !== dateBefore });
    await this.notifyPending(newlyPending, canonical, user);
    await recordAudit({
      userId: user.id,
      action: acc.locked ? 'PUBLICATION_RECORD_CORRECTED' : 'PUBLICATION_RECORD_UPDATED',
      module: 'RESEARCH',
      resource: 'CanonicalPublication',
      resourceId: String(canonical._id),
      previousState: before as unknown as Record<string, unknown>,
      newState: { authors: canonical.authors.map((a) => ({ order: a.order, name: a.name, kind: a.kind })), indexing: canonical.indexing, doi: canonical.doi, title: canonical.title } as unknown as Record<string, unknown>,
      reason: input.reason,
      req,
    });
    return this.get(String(canonical._id), user);
  }

  // ---------------------------------------------------------------- author confirmation

  async myPendingConfirmations(user: AuthenticatedUser) {
    const me = await Faculty.findOne({ userId: user.id }).select('_id').lean();
    if (!me) return [];
    const docs = await CanonicalPublication.find({ status: 'ACTIVE', authors: { $elemMatch: { facultyId: me._id, confirmation: 'PENDING' } } })
      .select('title venue year doi publicationType authors')
      .sort({ year: -1 })
      .lean();
    const claimed = new Set((await Publication.find({ facultyId: me._id, canonicalId: { $in: docs.map((d) => d._id) } }).select('canonicalId').lean()).map((c) => String(c.canonicalId)));
    return docs
      .filter((d) => !claimed.has(String(d._id)))
      .map((d) => ({
        _id: d._id,
        title: d.title,
        venue: d.venue,
        year: d.year,
        doi: d.doi,
        publicationType: d.publicationType,
        authors: d.authors.map((a) => ({ order: a.order, name: a.name, kind: a.kind, me: same(a.facultyId, me._id) })),
      }));
  }

  /** "Yes, this is my paper": adds it to the faculty member's own records as a draft they can submit */
  async confirmAuthorship(canonicalId: string, user: AuthenticatedUser, req?: Request) {
    const me = await Faculty.findOne({ userId: user.id }).select('_id name departmentId').lean();
    if (!me) throw AppError.notFound('Faculty profile not found for this user account.');
    const canonical = await CanonicalPublication.findById(canonicalId);
    if (!canonical || canonical.status !== 'ACTIVE') throw AppError.notFound('Publication record not found.');
    const author = canonical.authors.find((a) => same(a.facultyId, me._id));
    if (!author) throw AppError.forbidden('You are not listed as an author of this paper.');
    const existing = await Publication.findOne({ canonicalId: canonical._id, facultyId: me._id }).select('_id').lean();
    if (existing) throw new AppError('This paper is already in your records.', 409, 'DUPLICATE_CLAIM', [{ publicationId: String(existing._id) }]);

    const sibling = await Publication.findOne({ canonicalId: canonical._id }).select('academicYear publicationStatus affiliation pdfUrl pdfFileName').lean();
    const legacy = legacyFromIndexing(canonical.indexing);
    const pos = positionFor(canonical.authors, me._id)!;
    const claim = await Publication.create({
      canonicalId: canonical._id,
      claimRole: 'AUTHOR',
      facultyId: me._id,
      userId: oid(user.id),
      departmentId: me.departmentId,
      title: canonical.title,
      publicationType: canonical.publicationType as IPublicationDoc['publicationType'],
      journalOrConference: canonical.venue,
      publisher: canonical.publisher,
      issn: canonical.issn,
      doi: canonical.doi,
      url: canonical.url,
      publicationDate: canonical.publicationDate,
      academicYear: sibling?.academicYear ?? (await academicYearFor(canonical.publicationDate)),
      volume: canonical.volume,
      issue: canonical.issue,
      pages: canonical.pages,
      ...(legacy as Pick<IPublicationDoc, 'indexing' | 'quartile' | 'impactFactor'>),
      authorPosition: pos.authorPosition as IPublicationDoc['authorPosition'],
      correspondingAuthor: pos.correspondingAuthor,
      numberOfAuthors: canonical.authors.length,
      coAuthors: canonical.authors.filter((a) => !same(a.facultyId, me._id)).map((a) => a.name),
      affiliation: (await getInstitutionProfile()).name,
      publicationStatus: sibling?.publicationStatus ?? 'PUBLISHED',
      verificationStatus: 'DRAFT',
    });
    author.confirmation = 'CONFIRMED';
    author.confirmedAt = new Date();
    await canonical.save();
    await recordAudit({ userId: user.id, action: 'PUBLICATION_AUTHORSHIP_CONFIRMED', module: 'RESEARCH', resource: 'CanonicalPublication', resourceId: String(canonical._id), details: { publicationId: String(claim._id) }, req });
    return claim;
  }

  /** "This is not me": the author row stays (with the name as printed) but is no longer linked to this faculty member */
  async declineAuthorship(canonicalId: string, reason: string, user: AuthenticatedUser, req?: Request) {
    const me = await Faculty.findOne({ userId: user.id }).select('_id').lean();
    if (!me) throw AppError.notFound('Faculty profile not found for this user account.');
    const canonical = await CanonicalPublication.findById(canonicalId);
    if (!canonical || canonical.status !== 'ACTIVE') throw AppError.notFound('Publication record not found.');
    const author = canonical.authors.find((a) => same(a.facultyId, me._id));
    if (!author) throw AppError.forbidden('You are not listed as an author of this paper.');
    if (await Publication.exists({ canonicalId: canonical._id, facultyId: me._id }))
      throw AppError.badRequest('You have recorded this paper yourself. Delete your record first if you are not an author.');
    author.kind = 'EXTERNAL';
    author.facultyId = undefined;
    author.departmentId = undefined;
    author.confirmation = 'DECLINED';
    author.declineReason = reason;
    await this.computeDerived(canonical);
    await canonical.save();
    await this.syncClaims(canonical);
    const claimants = await Publication.find({ canonicalId: canonical._id }).select('userId').lean();
    for (const c of claimants)
      await notificationService
        .notifySystemNotification({
          recipientId: c.userId,
          senderId: user.id,
          title: 'A listed co-author says it is not them',
          message: `${user.name} says they are not "${author.name}" on "${canonical.title}": ${reason}. Check the author list.`,
          actionUrl: '/portal/publications',
        })
        .catch(() => undefined);
    await recordAudit({ userId: user.id, action: 'PUBLICATION_AUTHORSHIP_DECLINED', module: 'RESEARCH', resource: 'CanonicalPublication', resourceId: String(canonical._id), reason, req });
  }

  // ---------------------------------------------------------------- duplicate review

  private reviewerScope(user: AuthenticatedUser): Record<string, unknown> {
    if (LEADERS.includes(user.role)) return {};
    if (user.role === ROLES.HOD && user.departmentId) return { departmentIds: oid(user.departmentId) };
    throw AppError.forbidden('Only reviewers can resolve duplicate publications.');
  }

  async duplicateQueue(user: AuthenticatedUser) {
    const docs = await CanonicalPublication.find({ status: 'ACTIVE', 'duplicateReview.status': 'PENDING', ...this.reviewerScope(user) })
      .populate('duplicateReview.candidateIds')
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean();
    const ids = docs.flatMap((d) => [d._id, ...((d.duplicateReview.candidateIds as unknown as ICanonicalPublication[]) ?? []).map((c) => c._id)]);
    const claims = await Publication.find({ canonicalId: { $in: ids } })
      .select('canonicalId verificationStatus facultyId departmentId')
      .populate('facultyId', 'name')
      .populate('departmentId', 'code')
      .lean();
    const byCanon = new Map<string, typeof claims>();
    for (const c of claims) byCanon.set(String(c.canonicalId), [...(byCanon.get(String(c.canonicalId)) ?? []), c]);
    const brief = (d: ICanonicalPublication) => ({
      _id: d._id,
      title: d.title,
      venue: d.venue,
      year: d.year,
      doi: d.doi,
      publicationType: d.publicationType,
      authors: d.authors.map((a) => a.name),
      claims: (byCanon.get(String(d._id)) ?? []).map((c) => ({
        faculty: (c.facultyId as unknown as { name?: string })?.name,
        department: (c.departmentId as unknown as { code?: string })?.code,
        verificationStatus: c.verificationStatus,
      })),
    });
    return docs.map((d) => ({
      record: brief(d as unknown as ICanonicalPublication),
      candidates: ((d.duplicateReview.candidateIds as unknown as ICanonicalPublication[]) ?? []).filter((c) => c && c.status === 'ACTIVE').map(brief),
    }));
  }

  async markDistinct(id: string, reason: string, user: AuthenticatedUser, req?: Request) {
    const scope = this.reviewerScope(user);
    const doc = await CanonicalPublication.findOne({ _id: id, ...scope });
    if (!doc) throw AppError.notFound('Publication record not found.');
    doc.duplicateReview = { status: 'DISTINCT', candidateIds: doc.duplicateReview.candidateIds, reason, resolvedBy: oid(user.id), resolvedAt: new Date() };
    await doc.save();
    await recordAudit({ userId: user.id, action: 'PUBLICATION_DUPLICATE_DISMISSED', module: 'RESEARCH', resource: 'CanonicalPublication', resourceId: id, reason, req });
  }

  /** Folds one record into another: claims move, authors and indexing are combined, the merged one is kept as a pointer */
  async merge(keepId: string, mergeId: string, reason: string, user: AuthenticatedUser, req?: Request) {
    if (keepId === mergeId) throw AppError.badRequest('Choose two different records.');
    this.reviewerScope(user);
    const [keep, drop] = await Promise.all([CanonicalPublication.findById(keepId), CanonicalPublication.findById(mergeId)]);
    if (!keep || !drop || keep.status !== 'ACTIVE' || drop.status !== 'ACTIVE') throw AppError.notFound('Both records must exist and not already be merged.');
    if (user.role === ROLES.HOD) {
      const mine = (d: ICanonicalPublication) => d.departmentIds.some((x) => same(x, user.departmentId));
      if (!mine(keep) && !mine(drop)) throw AppError.forbidden('These records do not involve your department.');
    }
    if (keep.doi && drop.doi && keep.doi !== drop.doi) throw AppError.badRequest('These records have different DOIs, so they are different papers.');

    const [keepClaims, dropClaims] = await Promise.all([
      Publication.find({ canonicalId: keep._id }).select('facultyId').populate('facultyId', 'name').lean(),
      Publication.find({ canonicalId: drop._id }).select('facultyId').lean(),
    ]);
    const twice = keepClaims.filter((k) => dropClaims.some((d) => same(d.facultyId, (k.facultyId as unknown as { _id: unknown })._id)));
    if (twice.length)
      throw AppError.badRequest(
        `${twice.map((t) => (t.facultyId as unknown as { name: string }).name).join(', ')} recorded both versions. Ask them to delete one of their records first.`
      );

    // Combine authors: same person (faculty, student, or same name) is listed once, in the kept order
    const authors = [...keep.authors];
    for (const a of drop.authors) {
      const match = authors.find(
        (x) => (a.facultyId && same(x.facultyId, a.facultyId)) || (a.studentId && same(x.studentId, a.studentId)) || normalizeTitle(x.name) === normalizeTitle(a.name)
      );
      if (match) {
        if (match.kind === 'EXTERNAL' && a.kind !== 'EXTERNAL') {
          Object.assign(match, { kind: a.kind, facultyId: a.facultyId, studentId: a.studentId, departmentId: a.departmentId, registerNumber: a.registerNumber, programId: a.programId, programCode: a.programCode, batch: a.batch });
        }
        if (a.confirmation === 'CONFIRMED') match.confirmation = 'CONFIRMED';
        match.isCorresponding = match.isCorresponding || a.isCorresponding;
      } else authors.push({ ...(a as unknown as { toObject?: () => IPublicationAuthor }).toObject?.() ?? a, _id: undefined, order: authors.length + 1 } as IPublicationAuthor);
    }
    keep.authors = authors.map((a, i) => ({ ...((a as unknown as { toObject?: () => IPublicationAuthor }).toObject?.() ?? a), order: i + 1 }) as IPublicationAuthor);
    const have = new Set(keep.indexing.map(indexKey));
    for (const e of drop.indexing) if (!have.has(indexKey(e))) keep.indexing.push(e);
    const ids = new Set(keep.otherIdentifiers.map((x) => `${x.scheme}:${x.value}`));
    for (const x of drop.otherIdentifiers) if (!ids.has(`${x.scheme}:${x.value}`)) keep.otherIdentifiers.push(x);
    for (const k of ['doi', 'isbn', 'issn', 'publisher', 'url', 'volume', 'issue', 'pages'] as const) if (!keep[k] && drop[k]) keep[k] = drop[k];
    keep.duplicateReview = { status: 'NONE', candidateIds: [] };

    drop.status = 'MERGED';
    drop.mergedInto = keep._id;
    drop.doi = undefined;
    drop.duplicateReview = { status: 'NONE', candidateIds: [] };
    await drop.save();
    await Publication.updateMany({ canonicalId: drop._id }, { $set: { canonicalId: keep._id } });
    // Grants, prototypes and student projects that listed the dropped record now point at the kept one
    await researchLinkService.moveOutcome('PUBLICATION', drop._id, keep._id);
    await CanonicalPublication.updateMany({ 'duplicateReview.candidateIds': drop._id }, { $pull: { 'duplicateReview.candidateIds': drop._id } });
    await CanonicalPublication.updateMany({ 'duplicateReview.status': 'PENDING', 'duplicateReview.candidateIds': { $size: 0 } }, { $set: { 'duplicateReview.status': 'NONE' } });
    // Faculty who now hold a claim are confirmed authors
    const claimants = await this.claimantIds(keep._id);
    for (const a of keep.authors) if (a.facultyId && claimants.includes(String(a.facultyId))) a.confirmation = 'CONFIRMED';
    await this.computeDerived(keep);
    await keep.save();
    await this.syncClaims(keep, { dateChanged: false });
    await recordAudit({
      userId: user.id,
      action: 'PUBLICATION_RECORDS_MERGED',
      module: 'RESEARCH',
      resource: 'CanonicalPublication',
      resourceId: String(keep._id),
      details: { mergedId: String(drop._id), mergedTitle: drop.title },
      reason,
      req,
    });
    return this.get(String(keep._id), user);
  }

  /** Links every claim that predates shared records; safe to run repeatedly */
  async backfill(actorUserId: string) {
    let linked = 0;
    const claims = await Publication.find({ canonicalId: { $exists: false } }).sort({ createdAt: 1 });
    for (const c of claims) {
      try {
        await this.linkClaim(c, {}, { id: actorUserId }, { notify: false });
        linked++;
      } catch {
        /* a broken legacy row should not stop the rest */
      }
    }

    // Older patents and copyrights: the key that spots the same filing twice, and who the people are
    const owners = new Map<string, { _id: Types.ObjectId; name: string; departmentId: Types.ObjectId } | null>();
    const ownerOf = async (id: unknown) => {
      const k = String(id);
      if (!owners.has(k)) owners.set(k, (await Faculty.findById(id).select('name departmentId').lean()) as never);
      return owners.get(k) ?? null;
    };
    let patents = 0;
    for (const pt of await Patent.find({ $or: [{ familyKey: { $exists: false } }, { inventorMix: { $exists: false } }] })) {
      const owner = await ownerOf(pt.facultyId);
      if (!owner) continue;
      pt.familyKey = pt.familyKey ?? identifierKey(pt.jurisdiction || 'Indian', pt.applicationNumber);
      if (!pt.inventorLinks?.length) {
        const people = peopleFromNames(pt.inventors ?? [], owner, (pt.claimRole as 'AUTHOR' | 'SUPERVISOR') ?? 'AUTHOR');
        pt.inventorLinks = people.people;
        pt.inventorMix = people.mix;
      }
      await pt.save({ validateBeforeSave: false });
      patents++;
    }
    let copyrights = 0;
    for (const cr of await Copyright.find({ $or: [{ registrationKey: { $exists: false } }, { contributorMix: { $exists: false } }] })) {
      const owner = await ownerOf(cr.facultyId);
      if (!owner) continue;
      cr.registrationKey = cr.registrationKey ?? identifierKey('IN', cr.registrationNumber);
      if (!cr.contributorLinks?.length) {
        const people = peopleFromNames(cr.applicants ?? [], owner, (cr.claimRole as 'AUTHOR' | 'SUPERVISOR') ?? 'AUTHOR');
        cr.contributorLinks = people.people;
        cr.contributorMix = people.mix;
      }
      await cr.save({ validateBeforeSave: false });
      copyrights++;
    }
    return { linked, total: claims.length, patents, copyrights };
  }
}

export const researchRecordService = new ResearchRecordService();
export type { IndexingInput };
