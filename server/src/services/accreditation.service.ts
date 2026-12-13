/**
 * Accreditation templates (NBA, NIRF, ABET, NAAC and others) and the faculty-related reports made
 * from them: per item and year, verified and provisional figures, the records behind every
 * number with their evidence, and alerts for missing data, records awaiting verification and
 * verified records without evidence, each with its owner and due date.
 *
 * These are faculty-related inputs only. They are not official scores and not a complete
 * self-assessment report: programme and institutional inputs come from elsewhere.
 */
import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { AccreditationTemplate, FRAMEWORKS, ITEM_OWNERS, STARTER_TEMPLATES, type ITemplateEvent } from '../models/AccreditationTemplate.js';
import { METRICS, METRIC_MEASURES } from '../models/AppraisalPolicy.js';
import { Department } from '../models/Department.js';
import { Program } from '../models/Program.js';
import { User } from '../models/User.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { isValidAcademicYear } from '../utils/academicYear.js';
import { AGGREGATES, AGGREGATE_LABELS, METRIC_AGGREGATES, itemSpecInput, specProblems, loadFor, yearsBefore, type DrillRecord } from './report-items.js';
import { FILTER_OPTIONS, METRIC_FILTERS } from './appraisal-policy.service.js';
import { resolveScope, facultyIn, reportableDepartments, INSTITUTION_WIDE, type ReportScope } from './report-scope.js';
import { delegationService } from './delegation.service.js';
import type { AuthenticatedUser } from '../types/index.js';

type Actor = AuthenticatedUser;
const EDITORS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];

export const ACCREDITATION_DISCLAIMER =
  'Faculty-related inputs compiled from verified institutional records. This is not an official score, ranking or accreditation outcome, and it does not cover the programme and institutional inputs a full self-assessment report needs.';

const key = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, ''))
  .pipe(z.string().min(2, 'Keys need at least two letters or digits').max(60));
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const day = z.coerce.date().optional().nullable();

export const templateInput = z.object({
  framework: z.enum(FRAMEWORKS),
  name: z.string().trim().min(3).max(160),
  edition: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).optional(),
  changeSummary: z.string().trim().max(500).optional(),
  programmeIds: z.array(objectId).max(50).default([]),
  dueDate: day,
  items: z
    .array(
      z.object({
        key,
        code: z.string().trim().min(1).max(40),
        label: z.string().trim().min(2).max(200),
        guidance: z.string().trim().max(1000).optional(),
        ...itemSpecInput,
        years: z.number().int().min(1).max(6).default(1),
        required: z.boolean().default(true),
        owner: z.object({ kind: z.enum(ITEM_OWNERS), name: z.string().trim().max(120).optional() }).default({ kind: 'HOD' }),
        dueDate: day,
      })
    )
    .max(80),
});
export type TemplateInput = z.infer<typeof templateInput>;

export const reportQuery = z.object({
  academicYear: z.string().refine(isValidAcademicYear, 'Choose an academic year such as 2025-2026'),
  departmentId: objectId.optional(),
  programmeId: objectId.optional(),
});

function checkTemplate(t: TemplateInput) {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const it of t.items) {
    if (seen.has(it.key)) problems.push(`Item key "${it.key}" is used twice.`);
    seen.add(it.key);
    problems.push(...specProblems(it, `Item ${it.code} "${it.label}"`));
    if (it.owner.kind === 'NAMED' && !it.owner.name) problems.push(`Item ${it.code}: name the person who owns it.`);
  }
  if (problems.length) throw new AppError(problems.slice(0, 15).join(' '), 400, 'TEMPLATE_INVALID');
}

const clean = (t: TemplateInput) => ({
  ...t,
  dueDate: t.dueDate ?? undefined,
  programmeIds: t.programmeIds.map((p) => new Types.ObjectId(p)),
  items: t.items.map((i) => ({ ...i, dueDate: i.dueDate ?? undefined, filter: Object.fromEntries(Object.entries(i.filter ?? {}).filter(([, v]) => v != null && !(Array.isArray(v) && v.length === 0))) })),
});


export interface ItemAlert {
  kind: 'NO_DATA' | 'AWAITING_VERIFICATION' | 'NO_EVIDENCE';
  itemKey: string;
  code: string;
  label: string;
  year?: string;
  message: string;
  owner: string;
  dueDate?: string;
  overdue: boolean;
  count: number;
  /** Faculty whose records need attention */
  faculty: string[];
}

class AccreditationService {
  private event(user: Actor, action: ITemplateEvent['action'], comment?: string): ITemplateEvent {
    return { at: new Date(), by: new Types.ObjectId(user.id), byName: user.name, role: user.role, action, comment };
  }

  private mustEdit(user: Actor) {
    if (!EDITORS.includes(user.role)) throw AppError.forbidden('Only the Principal, Dean or administrator can change accreditation templates.');
  }

  /** Templates are visible to whoever may prepare these reports */
  private async mustSee(user: Actor) {
    const d = await reportableDepartments(user, 'ACCREDITATION');
    if (d && d.length === 0) throw AppError.forbidden('Only the Principal, Dean, administrator, HODs and named accreditation coordinators can see accreditation templates.');
  }

  private async load(id: string) {
    const t = await AccreditationTemplate.findById(id);
    if (!t) throw AppError.notFound('Accreditation template not found.');
    return t;
  }

  options() {
    return {
      frameworks: FRAMEWORKS,
      owners: ITEM_OWNERS,
      metrics: METRICS,
      measures: METRIC_MEASURES,
      aggregates: AGGREGATES,
      aggregateLabels: AGGREGATE_LABELS,
      metricAggregates: METRIC_AGGREGATES,
      filters: FILTER_OPTIONS,
      metricFilters: METRIC_FILTERS,
      starters: STARTER_TEMPLATES.map((s) => ({ key: s.key, framework: s.framework, name: s.name, edition: s.edition, description: s.description, items: s.items.length })),
      disclaimer: ACCREDITATION_DISCLAIMER,
    };
  }

  async list(user: Actor) {
    await this.mustSee(user);
    const q = EDITORS.includes(user.role) ? {} : { status: { $in: ['ACTIVE', 'RETIRED'] } };
    const rows = await AccreditationTemplate.find(q as never).select('-items.filter -history').sort({ framework: 1, name: 1, version: -1 }).lean();
    return rows.map((r) => ({ ...r, itemCount: r.items.length, items: undefined }));
  }

  async get(id: string, user: Actor) {
    await this.mustSee(user);
    const t = await AccreditationTemplate.findById(id).lean();
    if (!t || (!EDITORS.includes(user.role) && t.status === 'DRAFT')) throw AppError.notFound('Accreditation template not found.');
    const versions = await AccreditationTemplate.find({ lineageId: t.lineageId }).select('version status edition activatedAt createdAt').sort({ version: -1 }).lean();
    const programmes = t.programmeIds.length ? await Program.find({ _id: { $in: t.programmeIds } }).select('name code').lean() : [];
    const canEdit = EDITORS.includes(user.role);
    const openDraft = versions.some((v) => v.status === 'DRAFT');
    return {
      ...t,
      programmes,
      versions,
      access: {
        canEdit: canEdit && t.status === 'DRAFT',
        canActivate: canEdit && t.status === 'DRAFT' && t.items.length > 0,
        canRetire: canEdit && t.status === 'ACTIVE',
        canRevise: canEdit && t.status !== 'DRAFT' && !openDraft,
        canDelete: canEdit && t.status === 'DRAFT',
      },
    };
  }

  async create(input: TemplateInput, user: Actor, req?: Request) {
    this.mustEdit(user);
    checkTemplate(input);
    const lineageId = new Types.ObjectId();
    const t = await AccreditationTemplate.create({ ...clean(input), lineageId, version: 1, status: 'DRAFT', createdBy: new Types.ObjectId(user.id), history: [this.event(user, 'CREATED')] });
    await recordAudit({ userId: user.id, action: 'ACCREDITATION_TEMPLATE_CREATED', module: 'REPORTS', resource: 'AccreditationTemplate', resourceId: t._id, details: { framework: t.framework, name: t.name }, req });
    return t;
  }

  /** A new draft copied from one of the starter mappings */
  async fromStarter(starterKey: string, user: Actor, req?: Request) {
    this.mustEdit(user);
    const s = STARTER_TEMPLATES.find((x) => x.key === starterKey);
    if (!s) throw AppError.notFound('No such starter template.');
    const input = templateInput.parse({
      framework: s.framework,
      name: s.name,
      edition: s.edition,
      description: s.description,
      items: s.items.map((i) => ({ ...i, filter: i.filter ?? {}, owner: i.owner ?? { kind: 'HOD' }, required: i.required ?? true })),
    });
    const t = await this.create(input, user, req);
    t.starterKey = s.key;
    await t.save();
    return t;
  }

  async update(id: string, input: TemplateInput, user: Actor, req?: Request) {
    this.mustEdit(user);
    const t = await this.load(id);
    if (t.status !== 'DRAFT') throw new AppError('An active or retired template cannot be changed. Start a new version instead.', 409, 'TEMPLATE_LOCKED');
    checkTemplate(input);
    const before = { name: t.name, edition: t.edition, items: t.items.length };
    t.set(clean(input));
    t.history.push(this.event(user, 'EDITED'));
    await t.save();
    await recordAudit({ userId: user.id, action: 'ACCREDITATION_TEMPLATE_EDITED', module: 'REPORTS', resource: 'AccreditationTemplate', resourceId: t._id, previousState: before, newState: { name: t.name, edition: t.edition, items: t.items.length }, req });
    return t;
  }

  /** Puts a draft in use; the version it replaces is retired but kept */
  async activate(id: string, comment: string | undefined, user: Actor, req?: Request) {
    this.mustEdit(user);
    const t = await this.load(id);
    if (t.status !== 'DRAFT') throw new AppError('Only a draft can be put in use.', 409, 'TEMPLATE_STATE');
    if (!t.items.length) throw AppError.badRequest('Add at least one item first.');
    const prior = await AccreditationTemplate.find({ lineageId: t.lineageId, status: 'ACTIVE' });
    for (const p of prior) {
      p.status = 'RETIRED';
      p.history.push(this.event(user, 'RETIRED', `Replaced by version ${t.version}`));
      await p.save();
    }
    t.status = 'ACTIVE';
    t.activatedBy = new Types.ObjectId(user.id);
    t.activatedAt = new Date();
    t.history.push(this.event(user, 'ACTIVATED', comment));
    await t.save();
    await recordAudit({ userId: user.id, action: 'ACCREDITATION_TEMPLATE_ACTIVATED', module: 'REPORTS', resource: 'AccreditationTemplate', resourceId: t._id, details: { version: t.version, retired: prior.map((p) => p.version) }, req });
    return t;
  }

  async retire(id: string, comment: string | undefined, user: Actor, req?: Request) {
    this.mustEdit(user);
    const t = await this.load(id);
    if (t.status !== 'ACTIVE') throw new AppError('Only a template in use can be retired.', 409, 'TEMPLATE_STATE');
    t.status = 'RETIRED';
    t.history.push(this.event(user, 'RETIRED', comment));
    await t.save();
    await recordAudit({ userId: user.id, action: 'ACCREDITATION_TEMPLATE_RETIRED', module: 'REPORTS', resource: 'AccreditationTemplate', resourceId: t._id, req });
    return t;
  }

  /** Starts the next version as a draft copy (a new edition of the framework, or a correction) */
  async revise(id: string, user: Actor, req?: Request) {
    this.mustEdit(user);
    const t = await this.load(id);
    if (t.status === 'DRAFT') throw new AppError('This version is still a draft; edit it instead.', 409, 'TEMPLATE_STATE');
    if (await AccreditationTemplate.exists({ lineageId: t.lineageId, status: 'DRAFT' })) throw new AppError('A draft of the next version already exists.', 409, 'TEMPLATE_DRAFT_OPEN');
    const top = await AccreditationTemplate.findOne({ lineageId: t.lineageId }).sort({ version: -1 }).select('version').lean();
    const o = t.toObject();
    const next = await AccreditationTemplate.create({
      framework: o.framework,
      name: o.name,
      edition: o.edition,
      description: o.description,
      programmeIds: o.programmeIds,
      dueDate: o.dueDate,
      starterKey: o.starterKey,
      items: o.items,
      lineageId: o.lineageId,
      version: (top?.version ?? t.version) + 1,
      status: 'DRAFT',
      createdBy: new Types.ObjectId(user.id),
      history: [this.event(user, 'REVISED', `Copied from version ${t.version}`)],
    });
    await recordAudit({ userId: user.id, action: 'ACCREDITATION_TEMPLATE_REVISED', module: 'REPORTS', resource: 'AccreditationTemplate', resourceId: next._id, details: { from: t.version, to: next.version }, req });
    return next;
  }

  async remove(id: string, user: Actor, req?: Request) {
    this.mustEdit(user);
    const t = await this.load(id);
    if (t.status !== 'DRAFT') throw new AppError('Only a draft can be deleted.', 409, 'TEMPLATE_STATE');
    await t.deleteOne();
    await recordAudit({ userId: user.id, action: 'ACCREDITATION_TEMPLATE_DELETED', module: 'REPORTS', resource: 'AccreditationTemplate', resourceId: t._id, details: { name: t.name, version: t.version }, req });
    return { deleted: true };
  }

  /** Names for item owners in this scope */
  private async owners(scope: ReportScope) {
    const dept = scope.departmentId ? await Department.findById(scope.departmentId).select('hodId').lean() : null;
    const hod = dept?.hodId ? await User.findById(dept.hodId).select('name').lean() : null;
    const dean = await User.findOne({ role: ROLES.DEAN, status: 'ACTIVE' }).select('name').lean();
    const principal = await User.findOne({ role: ROLES.PRINCIPAL, status: 'ACTIVE' }).select('name').lean();
    const coordinators = await delegationService.coordinatorsFor(scope.departmentId);
    return (o: { kind: string; name?: string }) => {
      switch (o.kind) {
        case 'HOD':
          return hod ? `${hod.name} (HOD)` : 'Head of department';
        case 'DEAN':
          return dean ? `${dean.name} (Dean)` : 'Dean';
        case 'PRINCIPAL':
          return principal ? `${principal.name} (Principal)` : 'Principal';
        case 'COORDINATOR':
          return coordinators.length ? `${coordinators.join(', ')} (coordinator)` : 'Accreditation coordinator (none named)';
        default:
          return o.name || 'Not named';
      }
    };
  }

  /**
   * The report: figures per item and year with the records behind them, and the alerts.
   * Works on a draft too (editors trying a mapping), marked as such.
   */
  async report(id: string, query: z.infer<typeof reportQuery>, user: Actor) {
    const scope = await resolveScope(user, query, 'ACCREDITATION');
    const t = await AccreditationTemplate.findById(id).lean();
    if (!t || (t.status === 'DRAFT' && !EDITORS.includes(user.role))) throw AppError.notFound('Accreditation template not found.');
    if (t.programmeIds.length && scope.programmeId && !t.programmeIds.map(String).includes(scope.programmeId)) {
      throw AppError.badRequest('This template is not for that programme.');
    }
    const span = Math.max(1, ...t.items.map((i) => i.years ?? 1));
    const years = Array.from({ length: span }, (_, n) => yearsBefore(query.academicYear, n));
    const faculty = await facultyIn(scope);
    const data = await loadFor(t.items as never, faculty, years);
    const ownerOf = await this.owners(scope);
    const now = new Date();
    const alerts: ItemAlert[] = [];

    const items = t.items.map((it) => {
      const itemYears = years.slice(0, it.years ?? 1);
      const owner = ownerOf(it.owner ?? { kind: 'HOD' });
      const due = it.dueDate ?? t.dueDate;
      const dueDate = due ? new Date(due).toISOString().slice(0, 10) : undefined;
      const overdue = !!due && new Date(due) < now;
      const perYear = itemYears.map((y) => {
        const f = data.figure(it as never, [y]);
        return { year: y, verified: f.verified, provisional: f.provisional, pending: f.pending, withoutEvidence: f.withoutEvidence, records: f.records.length };
      });
      const all = data.figure(it as never, itemYears);
      const base = { itemKey: it.key, code: it.code, label: it.label, owner, dueDate, overdue };
      if (it.required) {
        for (const y of perYear) {
          if (y.verified === 0) alerts.push({ ...base, kind: 'NO_DATA', year: y.year, count: 0, faculty: [], message: y.provisional > 0 ? `Nothing verified yet for ${y.year}; ${y.pending} record(s) awaiting verification.` : `No records for ${y.year}.` });
        }
      }
      const names = (pred: (r: DrillRecord) => boolean) => [...new Set(all.records.filter(pred).map((r) => r.facultyName))].sort();
      if (all.pending > 0) {
        alerts.push({ ...base, owner: ownerOf({ kind: 'HOD' }), kind: 'AWAITING_VERIFICATION', count: all.pending, faculty: names((r) => !r.verified), message: `${all.pending} record(s) awaiting verification.` });
      }
      if (all.withoutEvidence > 0) {
        alerts.push({ ...base, owner: 'The faculty members named', kind: 'NO_EVIDENCE', count: all.withoutEvidence, faculty: names((r) => r.verified && r.evidence.length === 0 && r.type !== 'STUDENT_FEEDBACK' && r.type !== 'PHD_SCHOLAR'), message: `${all.withoutEvidence} verified record(s) have no evidence attached.` });
      }
      return {
        key: it.key,
        code: it.code,
        label: it.label,
        guidance: it.guidance,
        metric: it.metric,
        filter: it.filter,
        aggregate: it.aggregate,
        aggregateLabel: AGGREGATE_LABELS[it.aggregate as keyof typeof AGGREGATE_LABELS] ?? it.aggregate,
        required: it.required,
        owner,
        dueDate,
        years: perYear,
        records: all.records,
      };
    });

    return {
      template: { id: String(t._id), framework: t.framework, name: t.name, edition: t.edition, version: t.version, status: t.status },
      scope: { ...scope, academicYear: query.academicYear, years, facultyCount: faculty.length },
      items,
      alerts,
      summary: {
        items: items.length,
        noData: alerts.filter((a) => a.kind === 'NO_DATA').length,
        awaitingVerification: alerts.filter((a) => a.kind === 'AWAITING_VERIFICATION').reduce((t, a) => t + a.count, 0),
        withoutEvidence: alerts.filter((a) => a.kind === 'NO_EVIDENCE').reduce((t, a) => t + a.count, 0),
        overdue: alerts.filter((a) => a.overdue).length,
      },
      notes: [
        ACCREDITATION_DISCLAIMER,
        'A paper, patent or project that several faculty recorded is counted once where the item says "distinct"; entries are per faculty member.',
        'Faculty are those currently in the department. Programmes are reported through their department.',
        ...(t.status === 'DRAFT' ? ['This template is a draft: figures are for trying the mapping out.'] : []),
      ],
      generatedAt: new Date().toISOString(),
      generatedBy: { id: user.id, name: user.name, role: user.role, via: scope.via },
    };
  }

  /** Departments the user may report on (for the picker) */
  async departments(user: Actor) {
    const allowed = await reportableDepartments(user, 'ACCREDITATION');
    const q = allowed ? { _id: { $in: allowed.map((d) => new Types.ObjectId(d)) } } : {};
    const depts = await Department.find(q as never).select('name code').sort({ name: 1 }).lean();
    return { departments: depts, wholeInstitution: INSTITUTION_WIDE.includes(user.role) };
  }
}

export type AccreditationReport = Awaited<ReturnType<AccreditationService['report']>>;
export const accreditationService = new AccreditationService();
