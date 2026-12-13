import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { ResearchLink, LINK_OUTCOME_KINDS, LINK_SOURCE_KINDS, type LinkKind, type LinkOutcomeKind, type LinkSourceKind } from '../models/ResearchLink.js';
import { Project } from '../models/Project.js';
import { Consultancy } from '../models/Consultancy.js';
import { Prototype } from '../models/Prototype.js';
import { StudentProject } from '../models/StudentProject.js';
import { CanonicalPublication } from '../models/CanonicalPublication.js';
import { Publication } from '../models/Publication.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { FacultyAchievement } from '../models/FacultyAchievement.js';
import { Faculty } from '../models/Faculty.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import type { AuthenticatedUser } from '../types/index.js';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const KIND_LABELS: Record<LinkKind, string> = {
  PROJECT: 'Research project / grant',
  CONSULTANCY: 'Consultancy',
  PROTOTYPE: 'Prototype',
  STUDENT_PROJECT: 'Student project',
  PUBLICATION: 'Publication',
  PATENT: 'Patent',
  COPYRIGHT: 'Copyright',
  ACHIEVEMENT: 'Award / recognition',
};

export const linkInput = z.object({
  sourceKind: z.enum(LINK_SOURCE_KINDS),
  sourceId: objectId,
  outcomeKind: z.enum(LINK_OUTCOME_KINDS),
  outcomeId: objectId,
  note: z.string().trim().max(300).optional(),
});

/** What we need to know about any linked record: who it belongs to, its title and whether it is verified */
interface Resolved {
  kind: LinkKind;
  id: string;
  title: string;
  subtitle?: string;
  /** Users who own, author, invent, guide or lead it */
  userIds: string[];
  /** Faculty profiles who own, author, invent, guide or lead it */
  facultyIds: string[];
  departmentIds: string[];
  verified: boolean;
  status?: string;
  /** Key that identifies the same real-world output recorded twice (patent family, copyright registration) */
  uniqueKey: string;
  path: string;
}

const s = (v: unknown) => (v == null ? '' : String(v));
const isFunded = (status?: string) => ['SANCTIONED', 'ONGOING', 'COMPLETED'].includes(status ?? '');

async function resolve(kind: LinkKind, id: string): Promise<Resolved | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  switch (kind) {
    case 'PROJECT': {
      const p = await Project.findById(id).select('title fundingAgency grantCategory status verificationStatus userId facultyId coInvestigators departmentId').lean();
      if (!p) return null;
      return {
        kind,
        id,
        title: p.title,
        subtitle: `${p.grantCategory === 'SEED' ? 'Seed grant' : 'Sponsored'} · ${p.fundingAgency} · ${s(p.status).toLowerCase()}`,
        userIds: [s(p.userId)],
        facultyIds: [s(p.facultyId), ...(p.coInvestigators ?? []).map((c) => s(c.facultyId)).filter(Boolean)],
        departmentIds: [s(p.departmentId)],
        verified: p.verificationStatus === 'VERIFIED' && isFunded(p.status),
        status: p.status,
        uniqueKey: `PROJECT:${id}`,
        path: '/portal/projects',
      };
    }
    case 'CONSULTANCY': {
      const c = await Consultancy.findById(id).select('projectTitle organization status verificationStatus userId facultyId departmentId').lean();
      if (!c) return null;
      return { kind, id, title: c.projectTitle, subtitle: `${c.organization} · ${s(c.status).toLowerCase()}`, userIds: [s(c.userId)], facultyIds: [s(c.facultyId)], departmentIds: [s(c.departmentId)], verified: c.verificationStatus === 'VERIFIED', status: c.status, uniqueKey: `CONSULTANCY:${id}`, path: '/portal/ipr-consultancy?tab=CONSULTANCY' };
    }
    case 'PROTOTYPE': {
      const p = await Prototype.findById(id).select('title stage verificationStatus userId facultyId team departmentId').lean();
      if (!p) return null;
      return {
        kind,
        id,
        title: p.title,
        subtitle: `Prototype · ${s(p.stage).replace(/_/g, ' ').toLowerCase()}`,
        userIds: [s(p.userId)],
        facultyIds: [s(p.facultyId), ...(p.team ?? []).map((m) => s(m.facultyId)).filter(Boolean)],
        departmentIds: [s(p.departmentId)],
        verified: p.verificationStatus === 'VERIFIED',
        status: p.stage,
        uniqueKey: `PROTOTYPE:${id}`,
        path: '/portal/prototypes',
      };
    }
    case 'STUDENT_PROJECT': {
      const p = await StudentProject.findById(id).select('projectTitle projectType batch status guideUserId guideFacultyId coGuideFacultyId departmentId').lean();
      if (!p) return null;
      return {
        kind,
        id,
        title: p.projectTitle,
        subtitle: `Student project · ${p.projectType} · ${p.batch}`,
        userIds: [s(p.guideUserId)],
        facultyIds: [s(p.guideFacultyId), s(p.coGuideFacultyId)].filter(Boolean),
        departmentIds: [s(p.departmentId)],
        verified: ['APPROVED', 'ONGOING', 'COMPLETED'].includes(p.status),
        status: p.status,
        uniqueKey: `STUDENT_PROJECT:${id}`,
        path: '/portal/student-projects',
      };
    }
    case 'PUBLICATION': {
      const c = await CanonicalPublication.findById(id).select('title venue year departmentIds status mergedInto').lean();
      if (!c) return null;
      if (c.status === 'MERGED' && c.mergedInto) return resolve(kind, String(c.mergedInto));
      const claims = await Publication.find({ canonicalId: c._id }).select('userId facultyId verificationStatus').lean();
      return {
        kind,
        id: String(c._id),
        title: c.title,
        subtitle: `${c.venue} · ${c.year}`,
        userIds: claims.map((x) => s(x.userId)),
        facultyIds: claims.map((x) => s(x.facultyId)),
        departmentIds: (c.departmentIds ?? []).map(s),
        verified: claims.some((x) => x.verificationStatus === 'VERIFIED'),
        uniqueKey: `PUBLICATION:${c._id}`,
        path: '/portal/publications',
      };
    }
    case 'PATENT': {
      const p = await Patent.findById(id).select('title applicationNumber jurisdiction status verificationStatus userId facultyId inventorLinks departmentId familyKey').lean();
      if (!p) return null;
      return {
        kind,
        id,
        title: p.title,
        subtitle: `${p.jurisdiction} ${p.applicationNumber} · ${s(p.status).toLowerCase()}`,
        userIds: [s(p.userId)],
        facultyIds: [s(p.facultyId), ...(p.inventorLinks ?? []).map((m) => s(m.facultyId)).filter(Boolean)],
        departmentIds: [s(p.departmentId)],
        verified: p.verificationStatus === 'VERIFIED',
        status: p.status,
        uniqueKey: `PATENT:${p.familyKey ?? id}`,
        path: '/portal/ipr-consultancy?tab=PATENTS',
      };
    }
    case 'COPYRIGHT': {
      const c = await Copyright.findById(id).select('title registrationNumber verificationStatus userId facultyId contributorLinks departmentId registrationKey').lean();
      if (!c) return null;
      return {
        kind,
        id,
        title: c.title,
        subtitle: `Copyright ${c.registrationNumber}`,
        userIds: [s(c.userId)],
        facultyIds: [s(c.facultyId), ...(c.contributorLinks ?? []).map((m) => s(m.facultyId)).filter(Boolean)],
        departmentIds: [s(c.departmentId)],
        verified: c.verificationStatus === 'VERIFIED',
        uniqueKey: `COPYRIGHT:${c.registrationKey ?? id}`,
        path: '/portal/ipr-consultancy?tab=COPYRIGHTS',
      };
    }
    case 'ACHIEVEMENT': {
      const a = await FacultyAchievement.findById(id).select('title body category date status userId facultyId departmentId').lean();
      if (!a) return null;
      return {
        kind,
        id,
        title: a.title,
        subtitle: `${s(a.category).replace(/_/g, ' ').toLowerCase()} · ${a.body}`,
        userIds: [s(a.userId)],
        facultyIds: [s(a.facultyId)],
        departmentIds: [s(a.departmentId)],
        verified: a.status === 'VERIFIED',
        status: a.status,
        uniqueKey: `ACHIEVEMENT:${id}`,
        path: '/portal/achievements',
      };
    }
  }
  return null;
}

async function myFacultyId(user: AuthenticatedUser) {
  const f = await Faculty.findOne({ userId: user.id }).select('_id').lean();
  return f ? String(f._id) : null;
}

/** Owner, author, inventor, guide or team member */
function isRelated(r: Resolved, user: AuthenticatedUser, facultyId: string | null) {
  return r.userIds.includes(user.id) || (!!facultyId && r.facultyIds.includes(facultyId));
}
/** HOD of one of its departments, or institutional leadership */
function isReviewer(r: Resolved, user: AuthenticatedUser) {
  return LEADERS.includes(user.role) || (user.role === ROLES.HOD && !!user.departmentId && r.departmentIds.includes(user.departmentId));
}

const brief = (r: Resolved) => ({ kind: r.kind, kindLabel: KIND_LABELS[r.kind], id: r.id, title: r.title, subtitle: r.subtitle, verified: r.verified, status: r.status, path: r.path });

class ResearchLinkService {
  /** Link an outcome to the project (or prototype, consultancy, student project) it came from */
  async link(input: z.infer<typeof linkInput>, user: AuthenticatedUser, req?: Request) {
    if (input.sourceKind === input.outcomeKind && input.sourceId === input.outcomeId) throw AppError.badRequest('A record cannot be linked to itself.');
    const [src, out] = await Promise.all([resolve(input.sourceKind, input.sourceId), resolve(input.outcomeKind, input.outcomeId)]);
    if (!src) throw AppError.notFound(`${KIND_LABELS[input.sourceKind]} not found.`);
    if (!out) throw AppError.notFound(`${KIND_LABELS[input.outcomeKind]} not found.`);
    const me = await myFacultyId(user);
    if (!isRelated(src, user, me) && !isReviewer(src, user)) throw AppError.forbidden(`Only the people on this ${KIND_LABELS[src.kind].toLowerCase()} or a reviewer can link outcomes to it.`);
    // Nobody may claim someone else's unrelated work as their grant's outcome
    if (!isRelated(out, user, me) && !isReviewer(out, user))
      throw AppError.forbidden(`You can link only outcomes you are part of (as author, inventor, guide or team member). Ask a colleague on it, or a reviewer.`);
    const oid = (v: string) => new Types.ObjectId(v);
    const reverse = await ResearchLink.exists({ sourceKind: input.outcomeKind as LinkSourceKind, sourceId: oid(input.outcomeId), outcomeKind: input.sourceKind as LinkOutcomeKind, outcomeId: oid(input.sourceId) });
    if (reverse) throw AppError.badRequest('These two are already linked the other way round.');
    const exists = await ResearchLink.exists({ sourceKind: src.kind as LinkSourceKind, sourceId: oid(src.id), outcomeKind: out.kind as LinkOutcomeKind, outcomeId: oid(out.id) });
    if (exists) throw new AppError('This outcome is already linked.', 409, 'ALREADY_LINKED');
    const link = await ResearchLink.create({
      sourceKind: src.kind as LinkSourceKind,
      sourceId: new Types.ObjectId(src.id),
      outcomeKind: out.kind as LinkOutcomeKind,
      outcomeId: new Types.ObjectId(out.id),
      note: input.note,
      createdBy: new Types.ObjectId(user.id),
      createdByName: user.name,
    });
    await recordAudit({
      userId: user.id,
      action: 'RESEARCH_OUTCOME_LINKED',
      module: 'RESEARCH',
      resource: 'ResearchLink',
      resourceId: String(link._id),
      details: { source: `${src.kind}:${src.id}`, outcome: `${out.kind}:${out.id}`, sourceTitle: src.title, outcomeTitle: out.title },
      req,
    });
    return { _id: link._id, source: brief(src), outcome: brief(out), note: link.note };
  }

  async unlink(linkId: string, user: AuthenticatedUser, req?: Request) {
    const link = await ResearchLink.findById(linkId);
    if (!link) throw AppError.notFound('Link not found.');
    const src = await resolve(link.sourceKind, String(link.sourceId));
    const me = await myFacultyId(user);
    const mine = String(link.createdBy) === user.id;
    if (!mine && !(src && (isRelated(src, user, me) || isReviewer(src, user)))) throw AppError.forbidden('You cannot remove this link.');
    await link.deleteOne();
    await recordAudit({
      userId: user.id,
      action: 'RESEARCH_OUTCOME_UNLINKED',
      module: 'RESEARCH',
      resource: 'ResearchLink',
      resourceId: linkId,
      details: { source: `${link.sourceKind}:${link.sourceId}`, outcome: `${link.outcomeKind}:${link.outcomeId}` },
      req,
    });
  }

  /**
   * Everything linked to a record: its outcomes (for a project, consultancy, prototype or student
   * project) and what it came from ("funded by" a grant, "built in" a student project).
   */
  async forRecord(kind: LinkKind, id: string, user: AuthenticatedUser) {
    const self = await resolve(kind, id);
    if (!self) throw AppError.notFound(`${KIND_LABELS[kind]} not found.`);
    const me = await myFacultyId(user);
    const related = isRelated(self, user, me);
    const canSee = related || isReviewer(self, user) || self.verified;
    if (!canSee) throw AppError.forbidden('You cannot view the links of this record.');
    const canEdit = (LINK_SOURCE_KINDS as readonly string[]).includes(kind) && (related || isReviewer(self, user));

    const [outLinks, inLinks] = await Promise.all([
      ResearchLink.find({ sourceKind: kind as LinkSourceKind, sourceId: new Types.ObjectId(self.id) }).sort({ createdAt: 1 }).lean(),
      ResearchLink.find({ outcomeKind: kind as LinkOutcomeKind, outcomeId: new Types.ObjectId(self.id) }).sort({ createdAt: 1 }).lean(),
    ]);
    const outcomes = (
      await Promise.all(outLinks.map(async (l) => ({ l, r: await resolve(l.outcomeKind, String(l.outcomeId)) })))
    )
      .filter((x) => x.r)
      .map(({ l, r }) => ({ linkId: l._id, note: l.note, linkedBy: l.createdByName, linkedAt: l.createdAt, ...brief(r!), uniqueKey: r!.uniqueKey }));
    const sources = (await Promise.all(inLinks.map(async (l) => ({ l, r: await resolve(l.sourceKind, String(l.sourceId)) }))))
      .filter((x) => x.r)
      .map(({ l, r }) => ({ linkId: l._id, note: l.note, linkedBy: l.createdByName, linkedAt: l.createdAt, ...brief(r!) }));

    return { record: brief(self), canEdit, outcomes: outcomes.map(({ uniqueKey: _k, ...o }) => o), sources, summary: this.summarise(outcomes) };
  }

  /** Counts per kind; the same patent or copyright recorded by two inventors is one outcome */
  private summarise(outcomes: Array<{ kind: LinkKind; uniqueKey: string; verified: boolean }>) {
    const byKind: Record<string, { total: number; verified: number }> = {};
    const seen = new Set<string>();
    for (const o of outcomes) {
      if (seen.has(o.uniqueKey)) continue;
      seen.add(o.uniqueKey);
      byKind[o.kind] ??= { total: 0, verified: 0 };
      byKind[o.kind].total++;
      if (o.verified) byKind[o.kind].verified++;
    }
    return { byKind, total: seen.size };
  }

  /** Records the user could link: their own (or, for reviewers, their department's), matching the search */
  async candidates(kind: LinkOutcomeKind | LinkSourceKind, q: string, user: AuthenticatedUser) {
    const me = await myFacultyId(user);
    const rx = q.trim() ? new RegExp(escapeRx(q.trim()), 'i') : null;
    const leader = LEADERS.includes(user.role);
    const dept = user.role === ROLES.HOD && user.departmentId ? new Types.ObjectId(user.departmentId) : null;
    const uid = new Types.ObjectId(user.id);
    const fid = me ? new Types.ObjectId(me) : null;
    const scope = (own: Record<string, unknown>[], deptField = 'departmentId') => (leader ? {} : { $or: [...own, ...(dept ? [{ [deptField]: dept }] : [])] });
    const limit = 20;
    let rows: Array<{ _id: unknown }> = [];
    switch (kind) {
      case 'PUBLICATION': {
        const mineIds = fid ? await Publication.distinct('canonicalId', { facultyId: fid }) : [];
        const filter: Record<string, unknown> = { status: 'ACTIVE', ...(leader ? {} : { $or: [{ _id: { $in: mineIds } }, ...(dept ? [{ departmentIds: dept }] : [])] }) };
        if (rx) filter.title = rx;
        rows = await CanonicalPublication.find(filter).select('_id').sort({ year: -1 }).limit(limit).lean();
        break;
      }
      case 'PROJECT':
        rows = await Project.find({ ...(rx ? { title: rx } : {}), ...scope([{ userId: uid }, ...(fid ? [{ 'coInvestigators.facultyId': fid }] : [])]) }).select('_id').sort({ createdAt: -1 }).limit(limit).lean();
        break;
      case 'CONSULTANCY':
        rows = await Consultancy.find({ ...(rx ? { projectTitle: rx } : {}), ...scope([{ userId: uid }]) }).select('_id').sort({ createdAt: -1 }).limit(limit).lean();
        break;
      case 'PROTOTYPE':
        rows = await Prototype.find({ ...(rx ? { title: rx } : {}), ...scope([{ userId: uid }, ...(fid ? [{ 'team.facultyId': fid }] : [])]) }).select('_id').sort({ createdAt: -1 }).limit(limit).lean();
        break;
      case 'STUDENT_PROJECT':
        rows = await StudentProject.find({ ...(rx ? { projectTitle: rx } : {}), ...scope([{ guideUserId: uid }, ...(fid ? [{ coGuideFacultyId: fid }] : [])]) }).select('_id').sort({ createdAt: -1 }).limit(limit).lean();
        break;
      case 'PATENT':
        rows = await Patent.find({ ...(rx ? { title: rx } : {}), ...scope([{ userId: uid }, ...(fid ? [{ 'inventorLinks.facultyId': fid }] : [])]) }).select('_id').sort({ createdAt: -1 }).limit(limit).lean();
        break;
      case 'COPYRIGHT':
        rows = await Copyright.find({ ...(rx ? { title: rx } : {}), ...scope([{ userId: uid }, ...(fid ? [{ 'contributorLinks.facultyId': fid }] : [])]) }).select('_id').sort({ createdAt: -1 }).limit(limit).lean();
        break;
      case 'ACHIEVEMENT':
        rows = await FacultyAchievement.find({ ...(rx ? { title: rx } : {}), ...scope([{ userId: uid }]) }).select('_id').sort({ date: -1 }).limit(limit).lean();
        break;
    }
    const resolved = await Promise.all(rows.map((r) => resolve(kind, String(r._id))));
    return resolved.filter(Boolean).map((r) => brief(r!));
  }

  /** Outcome counts for many sources at once (grant lists and the funding summary) */
  async outcomeCounts(sourceKind: LinkSourceKind, sourceIds: Types.ObjectId[]) {
    if (sourceIds.length === 0) return new Map<string, number>();
    const rows = await ResearchLink.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { sourceKind, sourceId: { $in: sourceIds } } },
      { $group: { _id: '$sourceId', n: { $sum: 1 } } },
    ]);
    return new Map(rows.map((r) => [String(r._id), r.n]));
  }

  /** When a record is deleted, its links go too */
  async removeFor(kind: LinkKind, id: unknown) {
    const oid = new Types.ObjectId(String(id));
    await ResearchLink.deleteMany({ $or: [{ sourceKind: kind as LinkSourceKind, sourceId: oid }, { outcomeKind: kind as LinkOutcomeKind, outcomeId: oid }] });
  }

  /** When two shared publication records are merged, links move to the one that is kept */
  async moveOutcome(kind: LinkOutcomeKind, fromId: unknown, toId: unknown) {
    const links = await ResearchLink.find({ outcomeKind: kind, outcomeId: new Types.ObjectId(String(fromId)) });
    for (const l of links) {
      const dup = await ResearchLink.exists({ sourceKind: l.sourceKind, sourceId: l.sourceId, outcomeKind: kind, outcomeId: new Types.ObjectId(String(toId)) });
      if (dup) await l.deleteOne();
      else {
        l.outcomeId = new Types.ObjectId(String(toId));
        await l.save();
      }
    }
  }
}

export const researchLinkService = new ResearchLinkService();
