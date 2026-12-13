import { Types } from 'mongoose';
import { Publication } from '../models/Publication.js';
import { CanonicalPublication, COLLABORATION_TAGS } from '../models/CanonicalPublication.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { Department } from '../models/Department.js';
import { PartnerInstitution } from '../models/PartnerInstitution.js';
import type { AuthenticatedUser } from '../types/index.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { latestQs } from './partner-institution.service.js';
import { HOME_COUNTRY } from './research-record.service.js';
import { publicationExtras } from './appraisal-metrics.js';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];

const castIds = (filter: Record<string, unknown>) => {
  const out = { ...filter };
  for (const k of ['departmentId', 'facultyId', 'userId'])
    if (typeof out[k] === 'string' && Types.ObjectId.isValid(out[k] as string)) out[k] = new Types.ObjectId(out[k] as string);
  return out;
};

/**
 * Publications counted once per paper: claims sharing a canonical record are one publication.
 * Use for department and institution totals; per-faculty counts stay per claim.
 */
export async function countUniquePublications(filter: Record<string, unknown>): Promise<number> {
  const r = await Publication.aggregate([{ $match: castIds(filter) }, { $group: { _id: { $ifNull: ['$canonicalId', '$_id'] } } }, { $count: 'n' }]);
  return r[0]?.n ?? 0;
}

/** Aggregation stages that keep one claim per paper, preferring a verified one ('VERIFIED' sorts last, so descending puts it first) */
export const ONE_PER_PAPER = [
  { $sort: { verificationStatus: -1 as const } },
  { $group: { _id: { $ifNull: ['$canonicalId', '$_id'] }, doc: { $first: '$$ROOT' } } },
  { $replaceRoot: { newRoot: '$doc' } },
];

/** One record per patent (jurisdiction + application number), preferring a verified one */
export const ONE_PER_PATENT = [
  { $sort: { verificationStatus: -1 as const } },
  { $group: { _id: { $ifNull: ['$familyKey', '$_id'] }, doc: { $first: '$$ROOT' } } },
  { $replaceRoot: { newRoot: '$doc' } },
];

/** Patents counted once per jurisdiction + application number */
export async function countUniquePatents(filter: Record<string, unknown>): Promise<number> {
  const r = await Patent.aggregate([{ $match: castIds(filter) }, { $group: { _id: { $ifNull: ['$familyKey', '$_id'] } } }, { $count: 'n' }]);
  return r[0]?.n ?? 0;
}

const QS_CUTS: Array<[string, number]> = [
  ['TOP_50', 50],
  ['TOP_100', 100],
  ['TOP_200', 200],
  ['TOP_500', 500],
  ['TOP_1000', 1000],
];

function bestPosition(rankings: Array<{ rank?: number; band?: string }> = []): number | null {
  const q = latestQs(rankings as never);
  if (!q) return null;
  if (q.rank) return q.rank;
  const m = /^(\d+)-(\d+)$/.exec(q.band ?? '');
  if (m) return Number(m[2]);
  return null;
}

class ResearchReportService {
  /**
   * Institution or department research summary. Every count is of distinct papers/patents;
   * classes overlap, so their counts are never meant to be added together.
   */
  async summary(f: { academicYear?: string; departmentId?: string; includePending?: boolean }, user: AuthenticatedUser) {
    let departmentId = f.departmentId;
    if (user.role === ROLES.HOD) departmentId = user.departmentId;
    else if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only the HOD, Dean, Principal or Administrator can see research summaries.');

    const claimMatch: Record<string, unknown> = f.includePending ? { verificationStatus: { $nin: ['REJECTED', 'DRAFT'] } } : { verificationStatus: 'VERIFIED' };
    if (f.academicYear) claimMatch.academicYear = f.academicYear;
    const claims = await Publication.find(claimMatch).select('canonicalId departmentId facultyId claimRole').lean();

    // Each paper belongs to every department with a claimant or an internal author in it
    const deptsOf = new Map<string, Set<string>>();
    for (const c of claims) {
      const k = String(c.canonicalId ?? c._id);
      if (!deptsOf.has(k)) deptsOf.set(k, new Set());
      deptsOf.get(k)!.add(String(c.departmentId));
    }
    const canonIds = [...new Set(claims.filter((c) => c.canonicalId).map((c) => String(c.canonicalId)))];
    const canon = await CanonicalPublication.find({ _id: { $in: canonIds } })
      .select('departmentIds collaborationTags partnerInstitutionIds indexing publicationType authors.kind authors.affiliations')
      .lean();
    for (const c of canon) for (const d of c.departmentIds) deptsOf.get(String(c._id))?.add(String(d));

    let papers = [...deptsOf.keys()];
    if (departmentId) papers = papers.filter((k) => deptsOf.get(k)!.has(String(departmentId)));
    const inScope = new Set(papers);
    const canonById = new Map(canon.filter((c) => inScope.has(String(c._id))).map((c) => [String(c._id), c]));

    const departments = await Department.find({}).select('name code').lean();
    const byDepartment = departments
      .map((d) => ({ departmentId: d._id, code: d.code, name: d.name, publications: papers.filter((k) => deptsOf.get(k)!.has(String(d._id))).length }))
      .filter((d) => d.publications > 0)
      .sort((a, b) => b.publications - a.publications);
    const sumOfDepartments = byDepartment.reduce((t, d) => t + d.publications, 0);

    const byCollaboration: Record<string, number> = Object.fromEntries(COLLABORATION_TAGS.map((t) => [t, 0]));
    const byIndexing: Record<string, number> = {};
    const byType: Record<string, number> = {};
    const partnerPapers = new Map<string, Set<string>>();
    for (const [id, c] of canonById) {
      for (const t of c.collaborationTags) byCollaboration[t] = (byCollaboration[t] ?? 0) + 1;
      for (const db of new Set(c.indexing.map((e) => e.database))) byIndexing[db] = (byIndexing[db] ?? 0) + 1;
      byType[c.publicationType] = (byType[c.publicationType] ?? 0) + 1;
      for (const p of c.partnerInstitutionIds) {
        const k = String(p);
        if (!partnerPapers.has(k)) partnerPapers.set(k, new Set());
        partnerPapers.get(k)!.add(id);
      }
    }

    const partners = await PartnerInstitution.find({ _id: { $in: [...partnerPapers.keys()] } }).select('name type country qsRankings').lean();
    const papersWhere = (pred: (p: (typeof partners)[number]) => boolean) => {
      const s = new Set<string>();
      for (const p of partners) if (pred(p)) for (const id of partnerPapers.get(String(p._id)) ?? []) s.add(id);
      return s.size;
    };
    const partnerTypes = [...new Set(partners.map((p) => p.type))];
    const countries = [...new Set(partners.map((p) => p.country))];
    const collaboration = {
      byPartnerType: Object.fromEntries(partnerTypes.map((t) => [t, papersWhere((p) => p.type === t)])),
      byCountry: countries.map((c) => ({ country: c, publications: papersWhere((p) => p.country === c) })).sort((a, b) => b.publications - a.publications),
      /** Cumulative: a paper with a Top 50 partner is also in the Top 100 count */
      byQsRank: Object.fromEntries(QS_CUTS.map(([k, n]) => [k, papersWhere((p) => (bestPosition(p.qsRankings) ?? Infinity) <= n)])),
      withUnrankedPartner: papersWhere((p) => bestPosition(p.qsRankings) === null),
      topPartners: partners
        .map((p) => ({ partnerId: p._id, name: p.name, type: p.type, country: p.country, publications: partnerPapers.get(String(p._id))?.size ?? 0 }))
        .sort((a, b) => b.publications - a.publications)
        .slice(0, 15),
      foreign: papersWhere((p) => p.country !== HOME_COUNTRY),
    };

    // Interdepartmental matrix: papers shared between each pair of departments
    const matrix: Array<{ a: string; b: string; publications: number }> = [];
    const codes = new Map(departments.map((d) => [String(d._id), d.code]));
    const pairs = new Map<string, number>();
    for (const k of papers) {
      const ds = [...deptsOf.get(k)!].sort();
      for (let i = 0; i < ds.length; i++)
        for (let j = i + 1; j < ds.length; j++) {
          const key = `${ds[i]}|${ds[j]}`;
          pairs.set(key, (pairs.get(key) ?? 0) + 1);
        }
    }
    for (const [key, n] of pairs) {
      const [a, b] = key.split('|');
      matrix.push({ a: codes.get(a) ?? a, b: codes.get(b) ?? b, publications: n });
    }

    // Funding classes overlap (a paper can be seed- and sponsor-funded); papers without a shared record count as not funded
    const extras = await publicationExtras([...canonById.values()] as never);
    const byFunding: Record<string, number> = { FUNDED: 0, SEED_FUNDED: 0, SPONSORED_FUNDED: 0, NOT_FUNDED: 0 };
    for (const k of papers) for (const cls of extras.get(k)?.fundingClasses ?? ['NOT_FUNDED']) byFunding[cls] = (byFunding[cls] ?? 0) + 1;

    // Patents and copyrights: one per family / registration
    const patentMatch: Record<string, unknown> = f.includePending ? { verificationStatus: { $nin: ['REJECTED', 'DRAFT'] } } : { verificationStatus: 'VERIFIED' };
    if (f.academicYear) patentMatch.academicYear = f.academicYear;
    const scopeDept = departmentId ? { 'inventorLinks.departmentId': new Types.ObjectId(departmentId) } : {};
    const patents = await Patent.find({ ...patentMatch, ...(departmentId ? { $or: [{ departmentId: new Types.ObjectId(departmentId) }, scopeDept] } : {}) })
      .select('familyKey inventorMix status')
      .lean();
    const families = new Map<string, (typeof patents)[number]>();
    for (const p of patents) families.set(p.familyKey ?? String(p._id), p);
    const patentByMix: Record<string, number> = {};
    const patentByStatus: Record<string, number> = {};
    for (const p of families.values()) {
      patentByMix[p.inventorMix ?? 'UNKNOWN'] = (patentByMix[p.inventorMix ?? 'UNKNOWN'] ?? 0) + 1;
      patentByStatus[p.status] = (patentByStatus[p.status] ?? 0) + 1;
    }
    const copyrights = await Copyright.find({ ...patentMatch, ...(departmentId ? { departmentId: new Types.ObjectId(departmentId) } : {}) })
      .select('registrationKey contributorMix registrationStatus')
      .lean();
    const works = new Map<string, (typeof copyrights)[number]>();
    for (const c of copyrights) works.set(c.registrationKey ?? String(c._id), c);
    const copyrightByMix: Record<string, number> = {};
    for (const c of works.values()) copyrightByMix[c.contributorMix ?? 'UNKNOWN'] = (copyrightByMix[c.contributorMix ?? 'UNKNOWN'] ?? 0) + 1;

    return {
      scope: { academicYear: f.academicYear ?? null, departmentId: departmentId ?? null, basis: f.includePending ? 'SUBMITTED_OR_VERIFIED' : 'VERIFIED' },
      publications: {
        unique: papers.length,
        profileEntries: claims.filter((c) => departmentId ? String(c.departmentId) === String(departmentId) : true).length,
        byDepartment,
        sumOfDepartmentCounts: sumOfDepartments,
        /** Papers in this view that more than one department has */
        sharedAcrossDepartments: papers.filter((k) => deptsOf.get(k)!.size > 1).length,
        departmentPairs: matrix.sort((x, y) => y.publications - x.publications),
        byCollaboration,
        byFunding,
        byIndexing,
        byType,
        collaboration,
      },
      patents: { unique: families.size, profileEntries: patents.length, byInventorMix: patentByMix, byStatus: patentByStatus },
      copyrights: { unique: works.size, profileEntries: copyrights.length, byContributorMix: copyrightByMix },
      notes: [
        'Each paper, patent or copyright is counted once, however many faculty recorded it.',
        'A paper shared by two departments appears in both department counts, so department counts add up to more than the total.',
        'Collaboration classes and indexing databases overlap: one paper can be both international and faculty–student, or both SCIE and Scopus. Do not add them up.',
      ],
    };
  }
}

export const researchReportService = new ResearchReportService();
