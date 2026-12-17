/**
 * Reads faculty members' records for one or more academic years and turns them into the neutral
 * SourceRecord shape the appraisal engine scores (and the accreditation and tracker reports count). Every rule reads its numbers from here, so the
 * marks always trace back to linked, verifiable records.
 *
 * Verified: the record has passed institutional verification. Pending: submitted and waiting
 * for it (counted in the provisional score only). Drafts, returned and rejected records never count.
 * PhD supervision and student projects have no verification step: supervision records count as
 * kept; a student project counts once completed (in progress: pending).
 */
import { Types } from 'mongoose';
import type { IRule, Metric } from '../models/AppraisalPolicy.js';
import type { SourceRecord } from './appraisal-engine.js';
import { Publication } from '../models/Publication.js';
import { CanonicalPublication } from '../models/CanonicalPublication.js';
import { CitationProfile } from '../models/CitationProfile.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { Project } from '../models/Project.js';
import { Consultancy } from '../models/Consultancy.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { FacultyCommittee } from '../models/FacultyCommittee.js';
import { InstitutionalContribution } from '../models/InstitutionalContribution.js';
import { FacultyCourse } from '../models/FacultyCourse.js';
import { FacultyAchievement } from '../models/FacultyAchievement.js';
import { PhdScholar } from '../models/PhdScholar.js';
import { StudentProject } from '../models/StudentProject.js';
import { Prototype } from '../models/Prototype.js';
import { StudentFeedback, type IStudentFeedback } from '../models/StudentFeedback.js';
import { FUNDED_STATUSES } from './funding-lifecycle.js';
import { ResearchLink } from '../models/ResearchLink.js';
import { PartnerInstitution } from '../models/PartnerInstitution.js';
import { ActivityForm, ActivityEntry } from '../models/ActivityForm.js';
import { qsTier } from './partner-institution.service.js';
import { combineFeedback, studentFeedbackService } from './student-feedback.service.js';
import { academicYearRange } from '../utils/academicYear.js';

const PENDING = ['SUBMITTED', 'UNDER_REVIEW'];
const COUNTED = ['VERIFIED', ...PENDING];

/** One faculty member, one academic year: what the appraisal engine scores */
export interface MetricContext {
  facultyId: Types.ObjectId;
  academicYear: string;
}

/** Many faculty members over many academic years: what reports count */
export interface BulkContext {
  facultyIds: Types.ObjectId[];
  academicYears: string[];
}

/** A record as seen by one faculty member in one academic year */
export interface ScopedRecord extends SourceRecord {
  facultyId: string;
  academicYear: string;
  /** Identifies the underlying work, so a paper several faculty recorded counts once */
  key: string;
  evidence: string[];
}

/** The part of a rule (or report item) that decides which records are read */
export type MetricSpec = Pick<IRule, 'metric'> & { filter?: IRule['filter'] };

type Loader = (ctx: BulkContext, spec: MetricSpec) => Promise<ScopedRecord[]>;
const id = (v: unknown) => String(v);
/** Mongoose's strict filter types do not follow these shared-shape queries */
const q = (o: Record<string, unknown>) => o as never;
const links = (...xs: unknown[]): string[] => {
  const out = new Set<string>();
  for (const x of xs.flat(2)) if (typeof x === 'string' && x.trim()) out.add(x.trim());
  return [...out];
};
const inIds = (ctx: BulkContext) => ({ $in: ctx.facultyIds });
const inYears = (ctx: BulkContext) => ({ $in: ctx.academicYears });

type PubExtras = Record<'fundingClasses' | 'partnerTypes' | 'qsBands' | 'partnerCountries' | 'partnerIds', string[]>;
const NO_EXTRAS: PubExtras = { fundingClasses: ['NOT_FUNDED'], partnerTypes: [], qsBands: [], partnerCountries: [], partnerIds: [] };
const BAND_CUTS: Array<[string, number]> = [['TOP_50', 50], ['TOP_100', 100], ['TOP_200', 200], ['TOP_500', 500], ['TOP_1000', 1000]];
const TIER_LIMIT: Record<string, number> = { TOP_50: 50, TOP_100: 100, TOP_200: 200, TOP_500: 500, TOP_1000: 1000 };

/**
 * Funding and partner details of each shared publication record, worked out when read so they
 * follow the grant's current status: funded only through a verified link to a funded project.
 */
export async function publicationExtras(canon: Array<{ _id: unknown; partnerInstitutionIds?: unknown[]; authors?: Array<{ kind: string; affiliations?: Array<{ country?: string }> }> }>) {
  const out = new Map<string, PubExtras>();
  if (!canon.length) return out;
  const links = await ResearchLink.find(q({ sourceKind: 'PROJECT', outcomeKind: 'PUBLICATION', outcomeId: { $in: canon.map((c) => c._id) } }))
    .select('sourceId outcomeId')
    .lean();
  const projects = links.length
    ? await Project.find(q({ _id: { $in: links.map((l) => l.sourceId) }, verificationStatus: 'VERIFIED', status: { $in: FUNDED_STATUSES } }))
        .select('grantCategory')
        .lean()
    : [];
  const funded = new Map(projects.map((p) => [id(p._id), p.grantCategory]));
  const partnerIds = [...new Set(canon.flatMap((c) => (c.partnerInstitutionIds ?? []).map(id)))];
  const partners = partnerIds.length ? await PartnerInstitution.find(q({ _id: { $in: partnerIds } })).select('type country qsRankings').lean() : [];
  const byId = new Map(partners.map((p) => [id(p._id), p]));
  for (const c of canon) {
    const cats = links.filter((l) => id(l.outcomeId) === id(c._id) && funded.has(id(l.sourceId))).map((l) => funded.get(id(l.sourceId)));
    const fundingClasses = cats.length ? ['FUNDED', ...(cats.includes('SEED') ? ['SEED_FUNDED'] : []), ...(cats.some((x) => x !== 'SEED') ? ['SPONSORED_FUNDED'] : [])] : ['NOT_FUNDED'];
    const ps = (c.partnerInstitutionIds ?? []).map((x) => byId.get(id(x))).filter(Boolean) as typeof partners;
    const bands = new Set<string>();
    for (const p of ps) {
      const tier = qsTier(p.qsRankings ?? []);
      if (tier === 'UNRANKED' || tier === 'RANKED') bands.add('UNRANKED');
      else for (const [band, cut] of BAND_CUTS) if (TIER_LIMIT[tier] <= cut) bands.add(band);
    }
    const countries = new Set<string>([...ps.map((p) => p.country), ...(c.authors ?? []).filter((a) => a.kind === 'EXTERNAL').flatMap((a) => (a.affiliations ?? []).map((f) => f.country))].filter(Boolean) as string[]);
    out.set(id(c._id), { fundingClasses, partnerTypes: [...new Set(ps.map((p) => p.type))], qsBands: [...bands], partnerCountries: [...countries], partnerIds: ps.map((p) => id(p._id)) });
  }
  return out;
}

const LOADERS: Record<Metric, Loader> = {
  async PUBLICATIONS(ctx) {
    const rows = await Publication.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), claimRole: { $ne: 'SUPERVISOR' }, verificationStatus: { $in: COUNTED } }))
      .select('facultyId academicYear title publicationType indexing quartile authorPosition verificationStatus publicationDate canonicalId doi url pdfUrl')
      .lean();
    const canon = await CanonicalPublication.find(q({ _id: { $in: rows.map((r) => r.canonicalId).filter(Boolean) } }))
      .select('collaborationTags partnerInstitutionIds authors.kind authors.affiliations.country')
      .lean();
    const tags = new Map(canon.map((c) => [id(c._id), c.collaborationTags ?? []]));
    const extra = await publicationExtras(canon);
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `PUBLICATION:${id(r.canonicalId ?? r._id)}`,
      evidence: links(r.pdfUrl, r.url, r.doi ? `https://doi.org/${r.doi}` : undefined),
      type: 'PUBLICATION',
      id: id(r._id),
      title: r.title,
      date: r.publicationDate,
      verified: r.verificationStatus === 'VERIFIED',
      status: r.verificationStatus,
      role: r.authorPosition,
      attrs: {
        publicationType: r.publicationType,
        indexing: r.indexing,
        quartile: r.quartile,
        collaborationTags: r.canonicalId ? tags.get(id(r.canonicalId)) ?? [] : [],
        ...(extra.get(id(r.canonicalId)) ?? NO_EXTRAS),
      },
    }));
  },

  async CITATIONS(ctx, spec) {
    return citationFigure(ctx, spec, 'citations');
  },
  async H_INDEX(ctx, spec) {
    return citationFigure(ctx, spec, 'hIndex');
  },

  async PATENTS(ctx) {
    const rows = await Patent.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), claimRole: { $ne: 'SUPERVISOR' }, verificationStatus: { $in: COUNTED } }))
      .select('facultyId academicYear title status verificationStatus filingDate familyKey documentUrl')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `PATENT:${r.familyKey ?? id(r._id)}`,
      evidence: links(r.documentUrl),
      type: 'PATENT',
      id: id(r._id),
      title: r.title,
      date: r.filingDate,
      verified: r.verificationStatus === 'VERIFIED',
      status: r.verificationStatus,
      attrs: { patentStatus: r.status },
    }));
  },

  async COPYRIGHTS(ctx) {
    const rows = await Copyright.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), claimRole: { $ne: 'SUPERVISOR' }, verificationStatus: { $in: COUNTED } }))
      .select('facultyId academicYear title registrationStatus verificationStatus registrationDate registrationKey documentUrl')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `COPYRIGHT:${r.registrationKey ?? id(r._id)}`,
      evidence: links(r.documentUrl),
      type: 'COPYRIGHT',
      id: id(r._id),
      title: r.title,
      date: r.registrationDate,
      verified: r.verificationStatus === 'VERIFIED',
      status: r.verificationStatus,
      attrs: { registrationStatus: r.registrationStatus },
    }));
  },

  async PROJECTS(ctx, spec) {
    const statuses = spec.filter?.fundingStatuses?.length ? spec.filter.fundingStatuses : FUNDED_STATUSES;
    const rows = await Project.find(q({
      academicYear: inYears(ctx),
      status: { $in: statuses },
      verificationStatus: { $in: COUNTED },
      $or: [{ facultyId: inIds(ctx) }, { 'coInvestigators.facultyId': inIds(ctx) }],
    }))
      .select('academicYear title facultyId coInvestigators.facultyId grantCategory fundingType status verificationStatus sanctionedAmount startDate documents.fileUrl instalments.evidenceUrl')
      .lean();
    const wanted = new Set(ctx.facultyIds.map(id));
    const out: ScopedRecord[] = [];
    for (const r of rows) {
      const people = [{ f: id(r.facultyId), role: 'PI' }, ...(r.coInvestigators ?? []).filter((c) => c.facultyId).map((c) => ({ f: id(c.facultyId), role: 'CO_PI' }))];
      const seen = new Set<string>();
      for (const { f, role: projectRole } of people) {
        if (!wanted.has(f) || seen.has(f)) continue;
        seen.add(f);
        out.push({
          facultyId: f,
          academicYear: r.academicYear,
          key: `PROJECT:${id(r._id)}`,
          evidence: links((r.documents ?? []).map((d) => d.fileUrl), (r.instalments ?? []).map((i) => i.evidenceUrl)),
          type: 'PROJECT',
          id: id(r._id),
          title: r.title,
          date: r.startDate,
          verified: r.verificationStatus === 'VERIFIED',
          status: r.verificationStatus,
          role: projectRole,
          amount: r.sanctionedAmount ?? 0,
          attrs: { grantCategory: r.grantCategory, projectRole, fundingStatus: r.status, fundingType: r.fundingType },
        });
      }
    }
    return out;
  },

  async CONSULTANCY(ctx) {
    const rows = await Consultancy.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), verificationStatus: { $in: COUNTED } }))
      .select('facultyId academicYear projectTitle status verificationStatus receivedAmount startDate agreementUrl receipts.evidenceUrl')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `CONSULTANCY:${id(r._id)}`,
      evidence: links(r.agreementUrl, (r.receipts ?? []).map((x) => x.evidenceUrl)),
      type: 'CONSULTANCY',
      id: id(r._id),
      title: r.projectTitle,
      date: r.startDate,
      verified: r.verificationStatus === 'VERIFIED',
      status: r.verificationStatus,
      amount: r.receivedAmount ?? 0,
      attrs: {},
    }));
  },

  async ACTIVITIES(ctx) {
    const rows = await AcademicActivity.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), status: { $in: COUNTED } }))
      .select('facultyId academicYear title activityType participationRole level hours status startDate date eventId certificateUrl reportUrl')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: r.eventId ? `EVENT:${id(r.eventId)}` : `ACTIVITY:${id(r._id)}`,
      evidence: links(r.certificateUrl, r.reportUrl),
      type: 'ACTIVITY',
      id: id(r._id),
      title: r.title,
      date: r.startDate ?? r.date,
      verified: r.status === 'VERIFIED',
      status: r.status,
      role: r.participationRole,
      hours: r.hours ?? 0,
      attrs: { activityType: r.activityType, participationRole: r.participationRole ?? 'ATTENDED', level: r.level },
    }));
  },

  async COMMITTEES(ctx) {
    const rows = await FacultyCommittee.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), status: { $in: COUNTED } }))
      .select('facultyId academicYear title committeeType level role status startDate reports.url meetings.minutesUrl')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `COMMITTEE:${id(r._id)}`,
      evidence: links((r.reports ?? []).map((x) => x.url), (r.meetings ?? []).map((m) => m.minutesUrl)),
      type: 'COMMITTEE',
      id: id(r._id),
      title: r.title,
      date: r.startDate,
      verified: r.status === 'VERIFIED',
      status: r.status,
      role: r.role,
      attrs: { committeeRole: r.role, level: r.level, committeeType: r.committeeType },
    }));
  },

  async COURSES(ctx) {
    const rows = await FacultyCourse.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), status: { $in: COUNTED } }))
      .select('facultyId academicYear title kind durationHours status completionDate credentialUrl')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `COURSE:${id(r._id)}`,
      evidence: links(r.credentialUrl),
      type: 'COURSE',
      id: id(r._id),
      title: r.title,
      date: r.completionDate,
      verified: r.status === 'VERIFIED',
      status: r.status,
      hours: r.durationHours ?? 0,
      attrs: { kind: r.kind },
    }));
  },

  async ACHIEVEMENTS(ctx) {
    const rows = await FacultyAchievement.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), status: { $in: COUNTED } }))
      .select('facultyId academicYear title category level status date')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `ACHIEVEMENT:${id(r._id)}`,
      evidence: [],
      type: 'ACHIEVEMENT',
      id: id(r._id),
      title: r.title,
      date: r.date,
      verified: r.status === 'VERIFIED',
      status: r.status,
      attrs: { category: r.category, level: r.level },
    }));
  },

  async PHD_SUPERVISION(ctx) {
    const ranges = ctx.academicYears.map((y) => ({ y, ...academicYearRange(y) }));
    const latestEnd = new Date(Math.max(...ranges.map((r) => +r.end)));
    const rows = await PhdScholar.find(q({ $or: [{ supervisorFacultyId: inIds(ctx) }, { coSupervisorFacultyId: inIds(ctx) }], registrationDate: { $lte: latestEnd } }))
      .select('scholarName title stage thesisStatus actualCompletion registrationDate supervisorFacultyId coSupervisorFacultyId documents.url')
      .lean();
    const wanted = new Set(ctx.facultyIds.map(id));
    const out: ScopedRecord[] = [];
    for (const r of rows) {
      const done = r.actualCompletion ? new Date(r.actualCompletion) : undefined;
      const people = [
        { f: id(r.supervisorFacultyId), role: 'SUPERVISOR' },
        ...(r.coSupervisorFacultyId ? [{ f: id(r.coSupervisorFacultyId), role: 'CO_SUPERVISOR' }] : []),
      ].filter((p) => wanted.has(p.f));
      for (const { y, start, end } of ranges) {
        if (r.registrationDate && new Date(r.registrationDate) > end) continue;
        const awardedNow = r.thesisStatus === 'AWARDED' && done && done >= start && done <= end;
        const active = !done || done >= start;
        if (!awardedNow && !active) continue;
        for (const { f, role } of people) {
          out.push({
            facultyId: f,
            academicYear: y,
            key: `PHD:${id(r._id)}`,
            evidence: links((r.documents ?? []).map((d) => d.url)),
            type: 'PHD_SCHOLAR',
            id: id(r._id),
            title: `${r.scholarName}: ${r.title}`,
            date: awardedNow ? done : r.registrationDate,
            verified: true,
            status: awardedNow ? 'AWARDED' : r.stage,
            role,
            attrs: { phdStatus: awardedNow ? ['ACTIVE', 'AWARDED'] : ['ACTIVE'] },
          });
        }
      }
    }
    return out;
  },

  async STUDENT_PROJECTS(ctx) {
    const rows = await StudentProject.find(q({ guideFacultyId: inIds(ctx), academicYear: inYears(ctx), status: { $ne: 'PROPOSED' } }))
      .select('guideFacultyId academicYear projectTitle status projectType startDate reportUrl evidenceUrls')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.guideFacultyId),
      academicYear: r.academicYear,
      key: `STUDENT_PROJECT:${id(r._id)}`,
      evidence: links(r.reportUrl, r.evidenceUrls ?? []),
      type: 'STUDENT_PROJECT',
      id: id(r._id),
      title: r.projectTitle,
      date: r.startDate,
      verified: r.status === 'COMPLETED',
      status: r.status,
      attrs: { projectType: r.projectType },
    }));
  },

  async PROTOTYPES(ctx) {
    const rows = await Prototype.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), verificationStatus: { $in: ['VERIFIED', 'SUBMITTED'] } }))
      .select('facultyId academicYear title stage verificationStatus startDate documents.url')
      .lean();
    return rows.map((r) => ({
      facultyId: id(r.facultyId),
      academicYear: r.academicYear,
      key: `PROTOTYPE:${id(r._id)}`,
      evidence: links((r.documents ?? []).map((d) => d.url)),
      type: 'PROTOTYPE',
      id: id(r._id),
      title: r.title,
      date: r.startDate,
      verified: r.verificationStatus === 'VERIFIED',
      status: r.verificationStatus,
      attrs: { stage: r.stage },
    }));
  },

  async CUSTOM_ACTIVITIES(ctx, spec) {
    const wanted = spec.filter?.activityForms?.filter((x) => Types.ObjectId.isValid(x));
    const rows = await ActivityEntry.find(
      q({ facultyId: inIds(ctx), academicYear: inYears(ctx), status: { $in: COUNTED }, ...(wanted?.length ? { formId: { $in: wanted.map((x) => new Types.ObjectId(x)) } } : {}) })
    )
      .select('facultyId academicYear formId formName title date status values')
      .lean();
    const forms = new Map(
      (await ActivityForm.find(q({ _id: { $in: [...new Set(rows.map((r) => id(r.formId)))] } })).select('amountFieldKey hoursFieldKey').lean()).map((f) => [id(f._id), f])
    );
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    return rows.map((r) => {
      const f = forms.get(id(r.formId));
      const values = (r.values ?? {}) as Record<string, unknown>;
      return {
        facultyId: id(r.facultyId),
        academicYear: r.academicYear,
        key: `CUSTOM_ACTIVITY:${id(r._id)}`,
        evidence: [],
        type: 'CUSTOM_ACTIVITY',
        id: id(r._id),
        title: `${r.formName}: ${r.title}`,
        date: r.date,
        verified: r.status === 'VERIFIED',
        status: r.status,
        amount: f?.amountFieldKey ? num(values[f.amountFieldKey]) : 0,
        hours: f?.hoursFieldKey ? num(values[f.hoursFieldKey]) : 0,
        attrs: { activityForm: id(r.formId) },
      };
    });
  },

  /** One record per person on it. The key is shared, so a department figure counts the work once */
  async CONTRIBUTIONS(ctx) {
    const rows = await InstitutionalContribution.find(
      q({ $or: [{ facultyId: inIds(ctx) }, { 'participants.facultyId': inIds(ctx) }], academicYear: inYears(ctx), status: { $in: [...COUNTED, 'APPROVED'] } })
    )
      .select('facultyId academicYear title category role participants startDate status committeeId')
      .lean();
    const wanted = new Set(ctx.facultyIds.map(id));
    return rows.flatMap((r) =>
      [{ facultyId: r.facultyId, role: r.role }, ...r.participants]
        .filter((p) => wanted.has(id(p.facultyId)))
        .map((p) => ({
          facultyId: id(p.facultyId),
          academicYear: r.academicYear,
          key: `CONTRIBUTION:${id(r._id)}`,
          // The committee record is the owner's; a colleague on the same work has no committee record here
          partOf: r.committeeId && id(p.facultyId) === id(r.facultyId) ? `COMMITTEE:${id(r.committeeId)}` : undefined,
          evidence: [],
          type: 'CONTRIBUTION',
          id: id(r._id),
          title: r.title,
          date: r.startDate,
          verified: r.status === 'VERIFIED',
          status: r.status,
          role: p.role,
          attrs: { contributionCategory: r.category, contributionRole: p.role },
        }))
    );
  },

  async STUDENT_FEEDBACK(ctx, spec) {
    const policy = await studentFeedbackService.getPolicy();
    const comps = spec.filter?.feedbackComponents;
    const rows = (await StudentFeedback.find(q({ facultyId: inIds(ctx), academicYear: inYears(ctx), status: { $in: ['APPROVED', 'PENDING_APPROVAL'] } })).lean()) as IStudentFeedback[];
    const groups = new Map<string, IStudentFeedback[]>();
    for (const r of rows) {
      const k = `${id(r.facultyId)}|${r.academicYear}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    const out: ScopedRecord[] = [];
    for (const [k, list] of groups) {
      const [facultyId, academicYear] = k.split('|');
      const usable = list.filter((r) => r.responseCount >= policy.minResponses && (!comps?.length || comps.includes(r.component)));
      const approved = usable.filter((r) => r.status === 'APPROVED');
      const base = { facultyId, academicYear, key: `FEEDBACK:${facultyId}:${academicYear}`, evidence: [] as string[], type: 'STUDENT_FEEDBACK', attrs: {} };
      const v = combineFeedback(approved, policy).verifiedPercent;
      if (v != null) out.push({ ...base, id: `${academicYear}:verified`, title: `Verified feedback average, ${academicYear} (${approved.length} score${approved.length === 1 ? '' : 's'})`, verified: true, status: 'APPROVED', value: v });
      if (usable.length > approved.length) {
        const p = combineFeedback(usable, policy).verifiedPercent;
        if (p != null) out.push({ ...base, id: `${academicYear}:provisional`, title: `Including ${usable.length - approved.length} score(s) awaiting approval`, verified: false, status: 'PENDING_APPROVAL', value: p });
      }
    }
    return out;
  },
};

/** Citation count or h-index from one database's profile, as of the end of each year */
async function citationFigure(ctx: BulkContext, spec: MetricSpec, field: 'citations' | 'hIndex'): Promise<ScopedRecord[]> {
  const source = spec.filter?.citationSource || 'SCOPUS';
  const profiles = await CitationProfile.find(q({ facultyId: inIds(ctx), source })).lean();
  const label = field === 'citations' ? 'citations' : 'h-index';
  const out: ScopedRecord[] = [];
  for (const profile of profiles) {
    for (const academicYear of ctx.academicYears) {
      const { end } = academicYearRange(academicYear);
      const upTo = (profile.snapshots ?? []).filter((s) => new Date(s.asOf) <= end).sort((a, b) => +new Date(b.asOf) - +new Date(a.asOf));
      const ver = upTo.find((s) => s.verification === 'VERIFIED');
      const newest = upTo.find((s) => s.verification !== 'REJECTED');
      const base = { facultyId: id(profile.facultyId), academicYear, key: `CITATIONS:${id(profile.facultyId)}:${source}:${field}`, type: 'CITATION_SNAPSHOT', attrs: {} };
      if (ver) out.push({ ...base, evidence: links(ver.evidenceUrl), id: id(ver._id), title: `${source} ${label} as of ${new Date(ver.asOf).toISOString().slice(0, 10)}`, date: ver.asOf, verified: true, status: 'VERIFIED', value: ver[field] });
      if (newest && newest !== ver && newest.verification === 'PENDING') {
        out.push({ ...base, evidence: links(newest.evidenceUrl), id: id(newest._id), title: `${source} ${label} as of ${new Date(newest.asOf).toISOString().slice(0, 10)}`, date: newest.asOf, verified: false, status: 'PENDING', value: newest[field] });
      }
    }
  }
  return out;
}

/** Records one metric needs, for many faculty and years */
export async function loadMetric(spec: MetricSpec, ctx: BulkContext): Promise<ScopedRecord[]> {
  if (!ctx.facultyIds.length || !ctx.academicYears.length) return [];
  return LOADERS[spec.metric](ctx, spec);
}

/**
 * Loads the records each rule (or report item) needs, once per metric (and citation source,
 * funding status or feedback filter), and returns a lookup by rule.
 */
export async function loadMetrics(specs: MetricSpec[], ctx: BulkContext) {
  const cache = new Map<string, ScopedRecord[]>();
  for (const spec of specs) {
    const k = cacheKey(spec);
    if (!cache.has(k)) cache.set(k, await loadMetric(spec, ctx));
  }
  return (spec: MetricSpec) => cache.get(cacheKey(spec)) ?? [];
}

/** One faculty member, one year: the lookup the appraisal engine scores from */
export async function loadSources(rules: IRule[], ctx: MetricContext) {
  const lookup = await loadMetrics(rules, { facultyIds: [ctx.facultyId], academicYears: [ctx.academicYear] });
  return (rule: IRule): SourceRecord[] => lookup(rule);
}

function cacheKey(spec: MetricSpec) {
  const f = spec.filter ?? {};
  switch (spec.metric) {
    case 'CITATIONS':
    case 'H_INDEX':
      return `${spec.metric}:${f.citationSource || 'SCOPUS'}`;
    case 'PROJECTS':
      return `${spec.metric}:${(f.fundingStatuses ?? []).join(',')}`;
    case 'STUDENT_FEEDBACK':
      return `${spec.metric}:${(f.feedbackComponents ?? []).join(',')}`;
    default:
      return spec.metric;
  }
}
