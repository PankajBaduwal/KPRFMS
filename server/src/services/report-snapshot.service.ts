/**
 * Approved report snapshots (period and accreditation reports).
 *
 *   generate  a draft from live records (HOD for their department; Dean, Principal, administrator
 *             for any; a named coordinator for accreditation reports in their departments)
 *   refresh   re-reads live records into the draft
 *   approve   Dean or Principal, not the person who generated the draft; the data is then frozen
 *   correct   starts a new draft version with a reason; approving it supersedes the old version,
 *             which stays readable and unchanged
 *   verify    recomputes the hash of the stored data and compares it with the one taken at generation
 */
import crypto from 'crypto';
import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { ReportSnapshot, type IReportSnapshot, type ISnapshotEvent, type SnapshotKind } from '../models/ReportSnapshot.js';
import { ReportingPeriod } from '../models/ReportingPeriod.js';
import { AccreditationTemplate } from '../models/AccreditationTemplate.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { isValidAcademicYear } from '../utils/academicYear.js';
import { resolveScope, facultyIn, reportableDepartments, INSTITUTION_WIDE } from './report-scope.js';
import { buildPeriodReport } from './period-report.service.js';
import { accreditationService, type AccreditationReport } from './accreditation.service.js';
import type { AuthenticatedUser } from '../types/index.js';

type Actor = AuthenticatedUser;
const APPROVERS: string[] = [ROLES.DEAN, ROLES.PRINCIPAL];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

export const generateInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('PERIOD'), periodId: objectId, departmentId: objectId.optional() }),
  z.object({
    kind: z.literal('ACCREDITATION'),
    templateId: objectId,
    academicYear: z.string().refine(isValidAcademicYear, 'Choose an academic year such as 2025-2026'),
    departmentId: objectId.optional(),
    programmeId: objectId.optional(),
  }),
]);
export type GenerateInput = z.infer<typeof generateInput>;

/** Plain JSON data, as it will read back from the database (no undefined, no Date objects) */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as Record<string, unknown>;

/** Stable JSON (sorted keys) so the hash depends only on the content */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v instanceof Date ? v.toISOString() : v ?? null);
}
export const hashOf = (data: unknown) => crypto.createHash('sha256').update(stable(data)).digest('hex');

type SnapshotDoc = IReportSnapshot & { _id: Types.ObjectId };

class ReportSnapshotService {
  private event(user: Actor, action: ISnapshotEvent['action'], comment?: string): ISnapshotEvent {
    return { at: new Date(), by: new Types.ObjectId(user.id), byName: user.name, role: user.role, action, comment };
  }

  /** Builds the content and identity of a snapshot from live records */
  private async build(input: GenerateInput, user: Actor) {
    if (input.kind === 'PERIOD') {
      const scope = await resolveScope(user, { departmentId: input.departmentId }, 'GENERAL');
      const period = await ReportingPeriod.findById(input.periodId).lean();
      if (!period) throw AppError.notFound('Reporting period not found.');
      const faculty = await facultyIn(scope);
      const report = await buildPeriodReport(faculty, period.startDate, period.endDate);
      const data = plain({ period: { id: String(period._id), name: period.name, type: period.type, startDate: report.from, endDate: report.to, academicYear: period.academicYear }, scope: { departmentId: scope.departmentId, departmentName: scope.departmentName }, ...report });
      return {
        kind: 'PERIOD' as SnapshotKind,
        title: `${period.name}: activity report, ${scope.departmentName}`,
        lineageKey: `PERIOD|${period._id}|${scope.departmentId ?? 'ALL'}`,
        fields: { periodId: period._id, periodName: period.name, startDate: period.startDate, endDate: period.endDate, academicYear: period.academicYear, departmentId: scope.departmentId ? new Types.ObjectId(scope.departmentId) : undefined, scopeName: scope.departmentName },
        data,
      };
    }
    const report = await accreditationService.report(input.templateId, { academicYear: input.academicYear, departmentId: input.departmentId, programmeId: input.programmeId }, user);
    if (report.template.status === 'DRAFT') throw AppError.badRequest('A draft template cannot be snapshotted; put it in use first.');
    const tpl = await AccreditationTemplate.findById(input.templateId).select('lineageId').lean();
    const s = report.scope;
    return {
      kind: 'ACCREDITATION' as SnapshotKind,
      title: `${report.template.name} (${report.template.edition}), ${s.departmentName}${s.programmeName ? ` · ${s.programmeName}` : ''}, ${s.academicYear}`,
      lineageKey: `ACCREDITATION|${tpl!.lineageId}|${s.academicYear}|${s.departmentId ?? 'ALL'}|${s.programmeId ?? 'ALL'}`,
      fields: { templateId: new Types.ObjectId(input.templateId), templateVersion: report.template.version, academicYear: s.academicYear, departmentId: s.departmentId ? new Types.ObjectId(s.departmentId) : undefined, programmeId: s.programmeId ? new Types.ObjectId(s.programmeId) : undefined, scopeName: `${s.departmentName}${s.programmeName ? ` · ${s.programmeName}` : ''}` },
      data: plain(report),
    };
  }

  /** May this user see snapshots of this kind for this department? */
  private async canSee(user: Actor, snap: Pick<IReportSnapshot, 'kind' | 'departmentId'>) {
    const allowed = await reportableDepartments(user, snap.kind === 'ACCREDITATION' ? 'ACCREDITATION' : 'GENERAL');
    if (allowed === null) return true;
    return !!snap.departmentId && allowed.includes(String(snap.departmentId));
  }

  private async load(id: string, user: Actor) {
    const s = await ReportSnapshot.findById(id);
    if (!s || !(await this.canSee(user, s))) throw AppError.notFound('Report snapshot not found.');
    return s;
  }

  async generate(input: GenerateInput, user: Actor, req?: Request) {
    const b = await this.build(input, user);
    const open = await ReportSnapshot.findOne({ lineageKey: b.lineageKey, status: 'DRAFT' }).select('_id version').lean();
    if (open) throw new AppError(`A draft of this report (version ${open.version}) is already open; refresh it instead.`, 409, 'SNAPSHOT_DRAFT_OPEN');
    if (await ReportSnapshot.exists({ lineageKey: b.lineageKey, status: 'APPROVED' })) {
      throw new AppError('This report has already been approved. To change it, start a corrected version and say why.', 409, 'SNAPSHOT_APPROVED');
    }
    const top = await ReportSnapshot.findOne({ lineageKey: b.lineageKey }).sort({ version: -1 }).select('version').lean();
    const snap = await ReportSnapshot.create({
      kind: b.kind,
      title: b.title,
      lineageKey: b.lineageKey,
      version: (top?.version ?? 0) + 1,
      status: 'DRAFT',
      ...b.fields,
      data: b.data,
      dataHash: hashOf(b.data),
      generatedAt: new Date(),
      generatedBy: new Types.ObjectId(user.id),
      generatedByName: user.name,
      history: [this.event(user, 'GENERATED')],
    });
    await recordAudit({ userId: user.id, action: 'REPORT_SNAPSHOT_GENERATED', module: 'REPORTS', resource: 'ReportSnapshot', resourceId: snap._id, details: { kind: snap.kind, title: snap.title, version: snap.version }, req });
    return this.view(snap, user);
  }

  /** Re-reads live records into a draft */
  async refresh(id: string, user: Actor, req?: Request) {
    const snap = await this.load(id, user);
    if (snap.status !== 'DRAFT') throw new AppError('Only a draft can be refreshed; an approved snapshot never changes.', 409, 'SNAPSHOT_LOCKED');
    const b = await this.build(this.inputOf(snap), user);
    snap.set({ ...b.fields, title: b.title, data: b.data, dataHash: hashOf(b.data), generatedAt: new Date(), generatedBy: new Types.ObjectId(user.id), generatedByName: user.name });
    snap.markModified('data');
    snap.history.push(this.event(user, 'REFRESHED'));
    await snap.save();
    await recordAudit({ userId: user.id, action: 'REPORT_SNAPSHOT_REFRESHED', module: 'REPORTS', resource: 'ReportSnapshot', resourceId: snap._id, req });
    return this.view(snap, user);
  }

  private inputOf(snap: SnapshotDoc | IReportSnapshot): GenerateInput {
    if (snap.kind === 'PERIOD') return { kind: 'PERIOD', periodId: String(snap.periodId), departmentId: snap.departmentId ? String(snap.departmentId) : undefined };
    return { kind: 'ACCREDITATION', templateId: String(snap.templateId), academicYear: snap.academicYear!, departmentId: snap.departmentId ? String(snap.departmentId) : undefined, programmeId: snap.programmeId ? String(snap.programmeId) : undefined };
  }

  async approve(id: string, comment: string | undefined, user: Actor, req?: Request) {
    if (!APPROVERS.includes(user.role)) throw AppError.forbidden('Only the Dean or the Principal can approve a report snapshot.');
    const snap = await this.load(id, user);
    if (snap.status !== 'DRAFT') throw new AppError('Only a draft can be approved.', 409, 'SNAPSHOT_STATE');
    if (String(snap.generatedBy) === user.id) throw AppError.forbidden('Someone other than the person who prepared this snapshot must approve it.');
    if (hashOf(snap.data) !== snap.dataHash) throw new AppError('The draft does not match its hash; refresh it before approving.', 409, 'SNAPSHOT_HASH');
    const prior = await ReportSnapshot.find({ lineageKey: snap.lineageKey, status: 'APPROVED' });
    snap.status = 'APPROVED';
    snap.approvedAt = new Date();
    snap.approvedBy = new Types.ObjectId(user.id);
    snap.approvedByName = user.name;
    snap.history.push(this.event(user, 'APPROVED', comment));
    await snap.save();
    for (const p of prior) {
      p.status = 'SUPERSEDED';
      p.supersededAt = new Date();
      p.supersededById = snap._id;
      p.history.push(this.event(user, 'SUPERSEDED', `Replaced by version ${snap.version}${snap.correctionReason ? `: ${snap.correctionReason}` : ''}`));
      await p.save();
    }
    await recordAudit({ userId: user.id, action: 'REPORT_SNAPSHOT_APPROVED', module: 'REPORTS', resource: 'ReportSnapshot', resourceId: snap._id, details: { title: snap.title, version: snap.version, dataHash: snap.dataHash, superseded: prior.map((p) => p.version) }, req });
    return this.view(snap, user);
  }

  /** A corrected version of an approved snapshot: a new draft, the approved one untouched */
  async correct(id: string, reason: string, user: Actor, req?: Request) {
    if (!reason || reason.trim().length < 10) throw AppError.badRequest('Say what is being corrected, in at least 10 characters.');
    const snap = await this.load(id, user);
    if (snap.status !== 'APPROVED') throw new AppError('Only the approved version can be corrected.', 409, 'SNAPSHOT_STATE');
    if (await ReportSnapshot.exists({ lineageKey: snap.lineageKey, status: 'DRAFT' })) throw new AppError('A corrected version is already being prepared.', 409, 'SNAPSHOT_DRAFT_OPEN');
    const b = await this.build(this.inputOf(snap), user);
    const top = await ReportSnapshot.findOne({ lineageKey: snap.lineageKey }).sort({ version: -1 }).select('version').lean();
    const next = await ReportSnapshot.create({
      kind: b.kind,
      title: b.title,
      lineageKey: snap.lineageKey,
      version: (top?.version ?? snap.version) + 1,
      status: 'DRAFT',
      ...b.fields,
      data: b.data,
      dataHash: hashOf(b.data),
      generatedAt: new Date(),
      generatedBy: new Types.ObjectId(user.id),
      generatedByName: user.name,
      correctionReason: reason.trim(),
      previousId: snap._id,
      history: [this.event(user, 'CORRECTION_STARTED', reason.trim())],
    });
    await recordAudit({ userId: user.id, action: 'REPORT_SNAPSHOT_CORRECTION_STARTED', module: 'REPORTS', resource: 'ReportSnapshot', resourceId: next._id, details: { from: snap.version, to: next.version }, reason: reason.trim(), req });
    return this.view(next, user);
  }

  async remove(id: string, user: Actor, req?: Request) {
    const snap = await this.load(id, user);
    if (snap.status !== 'DRAFT') throw new AppError('Only a draft can be deleted; approved snapshots are kept.', 409, 'SNAPSHOT_LOCKED');
    if (String(snap.generatedBy) !== user.id && !INSTITUTION_WIDE.includes(user.role)) throw AppError.forbidden('Only the person who prepared this draft can delete it.');
    await snap.deleteOne();
    await recordAudit({ userId: user.id, action: 'REPORT_SNAPSHOT_DELETED', module: 'REPORTS', resource: 'ReportSnapshot', resourceId: snap._id, details: { title: snap.title, version: snap.version }, req });
    return { deleted: true };
  }

  async list(user: Actor, f: { kind?: string; periodId?: string; status?: string; departmentId?: string }) {
    const general = await reportableDepartments(user, 'GENERAL');
    const accreditation = await reportableDepartments(user, 'ACCREDITATION');
    if (general?.length === 0 && accreditation?.length === 0) throw AppError.forbidden('You cannot see report snapshots.');
    const q: Record<string, unknown> = {};
    if (f.kind) q.kind = f.kind;
    if (f.status) q.status = f.status;
    if (f.periodId && Types.ObjectId.isValid(f.periodId)) q.periodId = new Types.ObjectId(f.periodId);
    if (f.departmentId && Types.ObjectId.isValid(f.departmentId)) q.departmentId = new Types.ObjectId(f.departmentId);
    const rows = await ReportSnapshot.find(q as never).select('-data').sort({ updatedAt: -1 }).limit(300).lean();
    const out = [];
    for (const r of rows) if (await this.canSee(user, r)) out.push(r);
    return out;
  }

  async get(id: string, user: Actor) {
    return this.view(await this.load(id, user), user);
  }

  private async view(snap: SnapshotDoc | (IReportSnapshot & { toObject?: () => unknown }), user: Actor) {
    const o = (typeof (snap as { toObject?: unknown }).toObject === 'function' ? (snap as { toObject: () => IReportSnapshot }).toObject() : snap) as IReportSnapshot;
    const versions = await ReportSnapshot.find({ lineageKey: o.lineageKey }).select('version status generatedAt approvedAt approvedByName correctionReason dataHash').sort({ version: -1 }).lean();
    const openDraft = versions.some((v) => v.status === 'DRAFT');
    return {
      ...o,
      versions,
      access: {
        canRefresh: o.status === 'DRAFT',
        canApprove: o.status === 'DRAFT' && APPROVERS.includes(user.role) && String(o.generatedBy) !== user.id,
        canCorrect: o.status === 'APPROVED' && !openDraft,
        canDelete: o.status === 'DRAFT' && (String(o.generatedBy) === user.id || INSTITUTION_WIDE.includes(user.role)),
      },
    };
  }

  /** Recomputes the hash of the stored data */
  async verify(id: string, user: Actor) {
    const snap = await this.load(id, user);
    const now = hashOf(snap.data);
    return { id: String(snap._id), status: snap.status, storedHash: snap.dataHash, computedHash: now, intact: now === snap.dataHash, approvedAt: snap.approvedAt };
  }

  /** The frozen accreditation report inside a snapshot, for export */
  async accreditationData(id: string, user: Actor) {
    const snap = await this.load(id, user);
    if (snap.kind !== 'ACCREDITATION') throw AppError.badRequest('This snapshot is not an accreditation report.');
    return { snap, report: snap.data as unknown as AccreditationReport };
  }
}

export const reportSnapshotService = new ReportSnapshotService();
