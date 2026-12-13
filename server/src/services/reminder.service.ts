import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import { ReminderRule, ReminderLog, AutomationState, REMINDER_KINDS, ESCALATION_ROLES, type ReminderKind, type IReminderRule } from '../models/Governance.js';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { Project } from '../models/Project.js';
import { Delegation, DELEGATION_CAPABILITIES, DELEGATION_STATUS } from '../models/Delegation.js';
import { ReportingPeriod } from '../models/ReportingPeriod.js';
import { ReportSnapshot } from '../models/ReportSnapshot.js';
import { AccreditationTemplate } from '../models/AccreditationTemplate.js';
import { DepartmentTarget } from '../models/DepartmentTarget.js';
import { PENDING_SOURCES } from './performance-tracker.service.js';
import { loadFor, type ItemSpec } from './report-items.js';
import { facultyIn } from './report-scope.js';
import { notificationService } from './notification.service.js';
import { recordAudit } from '../audit/auditLogger.js';
import { AppError } from '../utils/AppError.js';
import { academicYearRange, computeAcademicYearForDate } from '../utils/academicYear.js';

/**
 * Automatic reminders with escalation (addendum 5.2): pending approvals, drafts never submitted,
 * grant reports, targets behind schedule, and report deadlines. Each rule is set by the institution;
 * a reminder repeats only as often as its rule says, and escalates to senior roles when still open.
 * Reminders are ordinary notifications, so each person's own email preferences apply.
 */

type Actor = { id: string; name?: string; role: string };
const EDITORS = ['ADMIN', 'PRINCIPAL', 'DEAN'];
const DAY = 86_400_000;

export const REMINDER_INFO: Record<ReminderKind, { label: string; who: string; uses: Array<'leadDays' | 'afterDays'>; defaults: Partial<IReminderRule> }> = {
  PENDING_APPROVALS: { label: 'Records waiting for verification', who: 'The HoD and any delegated verifiers of the department; escalates to the roles chosen.', uses: ['afterDays'], defaults: { afterDays: 7, repeatEveryDays: 7, escalateAfterDays: 14, escalateTo: ['DEAN'] } },
  UNSUBMITTED_DRAFTS: { label: 'Drafts never submitted', who: 'The faculty member; escalates to their HoD.', uses: ['afterDays'], defaults: { afterDays: 14, repeatEveryDays: 14, escalateAfterDays: 30, escalateTo: ['HOD'] } },
  GRANT_REPORTS: { label: 'Grant reports and certificates due', who: 'The principal investigator; escalates to the HoD and roles chosen once overdue.', uses: ['leadDays'], defaults: { leadDays: 14, repeatEveryDays: 7, escalateAfterDays: 7, escalateTo: ['HOD'] } },
  TARGETS: { label: 'Targets behind schedule', who: 'The HoD (department targets) or the Dean and Principal (institution-wide); escalates to the roles chosen.', uses: [], defaults: { repeatEveryDays: 30, escalateAfterDays: 60, escalateTo: ['DEAN'] } },
  DEADLINES: { label: 'Period reports and accreditation data due', who: 'HoDs and accreditation coordinators; escalates to the roles chosen once overdue.', uses: ['leadDays'], defaults: { leadDays: 10, repeatEveryDays: 5, escalateAfterDays: 3, escalateTo: ['DEAN', 'PRINCIPAL'] } },
};

export const ruleInput = z.object({
  enabled: z.boolean(),
  leadDays: z.number().int().min(0).max(120).optional(),
  afterDays: z.number().int().min(0).max(365).optional(),
  repeatEveryDays: z.number().int().min(0).max(365).optional(),
  escalateAfterDays: z.number().int().min(0).max(365).optional(),
  escalateTo: z.array(z.enum(ESCALATION_ROLES)).max(3).optional(),
});

/** A reminder that would be (or was) sent */
export interface PlannedReminder {
  kind: ReminderKind;
  level: 0 | 1;
  subject: string;
  recipientId: string;
  recipientName: string;
  title: string;
  message: string;
  actionUrl: string;
}

interface Candidate {
  subject: string;
  /** People reminded first */
  to: string[];
  /** Departments whose HoDs are added on escalation */
  departmentIds: string[];
  /** True once it has been open long enough to escalate */
  escalate: boolean;
  title: string;
  message: string;
  actionUrl: string;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

class ReminderService {
  private assertEditor(user: Actor) {
    if (!EDITORS.includes(user.role)) throw AppError.forbidden('Only the Principal, Dean or an administrator can manage reminders.');
  }

  /** The rules with defaults filled in for kinds never configured */
  async rules() {
    const rows = await ReminderRule.find().lean();
    return REMINDER_KINDS.map((kind) => {
      const r = rows.find((x) => x.kind === kind);
      const d = REMINDER_INFO[kind].defaults;
      return {
        kind,
        label: REMINDER_INFO[kind].label,
        who: REMINDER_INFO[kind].who,
        uses: REMINDER_INFO[kind].uses,
        enabled: r?.enabled ?? false,
        leadDays: r?.leadDays ?? d.leadDays ?? 7,
        afterDays: r?.afterDays ?? d.afterDays ?? 7,
        repeatEveryDays: r?.repeatEveryDays ?? d.repeatEveryDays ?? 7,
        escalateAfterDays: r?.escalateAfterDays ?? d.escalateAfterDays ?? 14,
        escalateTo: r?.escalateTo ?? d.escalateTo ?? ['DEAN'],
        updatedByName: r?.updatedByName,
        updatedAt: r?.updatedAt,
      };
    });
  }

  async updateRule(kind: string, input: z.infer<typeof ruleInput>, user: Actor, req?: Request) {
    this.assertEditor(user);
    if (!(REMINDER_KINDS as readonly string[]).includes(kind)) throw AppError.notFound('Unknown reminder.');
    const current = (await this.rules()).find((r) => r.kind === kind)!;
    const next = { ...current, ...input };
    await ReminderRule.updateOne(
      { kind } as never,
      { $set: { enabled: next.enabled, leadDays: next.leadDays, afterDays: next.afterDays, repeatEveryDays: next.repeatEveryDays, escalateAfterDays: next.escalateAfterDays, escalateTo: next.escalateTo, updatedBy: new Types.ObjectId(user.id), updatedByName: user.name } },
      { upsert: true }
    );
    await recordAudit({ userId: user.id, action: 'REMINDER_RULE_UPDATED', module: 'GOVERNANCE', resource: 'ReminderRule', details: { kind }, previousState: current, newState: next, req } as any);
    return (await this.rules()).find((r) => r.kind === kind)!;
  }

  // ───────── people ─────────

  private async usersWithRole(roles: string[], departmentId?: string) {
    const q: Record<string, unknown> = { role: { $in: roles }, status: 'ACTIVE' };
    if (departmentId) q.departmentId = new Types.ObjectId(departmentId);
    return (await User.find(q as never).select('_id').lean()).map((u) => String(u._id));
  }

  private async delegatesFor(departmentId: string, capability: string) {
    const now = new Date();
    const rows = await Delegation.find({ capability, status: DELEGATION_STATUS.ACTIVE, startsAt: { $lte: now }, endsAt: { $gte: now }, departmentIds: new Types.ObjectId(departmentId) } as never)
      .select('delegateUserId')
      .lean();
    return rows.map((r) => String(r.delegateUserId));
  }

  private async escalationRecipients(rule: { escalateTo: string[] }, departmentIds: string[]) {
    const out = new Set<string>();
    const senior = rule.escalateTo.filter((r) => r !== 'HOD');
    if (senior.length) for (const id of await this.usersWithRole(senior)) out.add(id);
    if (rule.escalateTo.includes('HOD')) for (const d of departmentIds) for (const id of await this.usersWithRole(['HOD'], d)) out.add(id);
    return [...out];
  }

  // ───────── what is open ─────────

  private async pendingApprovals(rule: ReturnType<ReminderService['ruleShape']>, now: Date): Promise<Candidate[]> {
    const cutoff = new Date(now.getTime() - rule.afterDays * DAY);
    const escalateCutoff = new Date(now.getTime() - (rule.afterDays + rule.escalateAfterDays) * DAY);
    const facDept = new Map((await Faculty.find().select('departmentId').lean()).map((f) => [String(f._id), String(f.departmentId ?? '')]));
    const perDept = new Map<string, { count: number; oldest: Date; types: Set<string> }>();
    for (const s of PENDING_SOURCES) {
      const rows = await s.model.find({ [s.status]: { $in: ['SUBMITTED', 'UNDER_REVIEW'] }, updatedAt: { $lt: cutoff } }).select(`${s.faculty} updatedAt`).lean();
      for (const r of rows as any[]) {
        const d = facDept.get(String(r[s.faculty]));
        if (!d) continue;
        const e = perDept.get(d) ?? { count: 0, oldest: new Date(r.updatedAt), types: new Set<string>() };
        e.count++;
        e.types.add(s.type);
        if (new Date(r.updatedAt) < e.oldest) e.oldest = new Date(r.updatedAt);
        perDept.set(d, e);
      }
    }
    const depts = new Map((await Department.find({ _id: { $in: [...perDept.keys()].map((d) => new Types.ObjectId(d)) } }).select('code name').lean()).map((d) => [String(d._id), d]));
    const out: Candidate[] = [];
    for (const [d, e] of perDept) {
      const to = [...new Set([...(await this.usersWithRole(['HOD'], d)), ...(await this.delegatesFor(d, DELEGATION_CAPABILITIES.VERIFY_RECORDS))])];
      const dept = depts.get(d);
      out.push({
        subject: `dept:${d}`,
        to,
        departmentIds: [d],
        escalate: rule.escalateAfterDays > 0 && e.oldest < escalateCutoff,
        title: `${e.count} record${e.count === 1 ? '' : 's'} waiting for verification${dept ? ` in ${dept.code}` : ''}`,
        message: `${[...e.types].join(', ')} submitted more than ${rule.afterDays} days ago are still waiting; the oldest since ${day(e.oldest)}.`,
        actionUrl: '/portal/approvals?status=PENDING&sort=oldest',
      });
    }
    return out;
  }

  private async unsubmittedDrafts(rule: ReturnType<ReminderService['ruleShape']>, now: Date): Promise<Candidate[]> {
    const cutoff = new Date(now.getTime() - rule.afterDays * DAY);
    const escalateCutoff = new Date(now.getTime() - (rule.afterDays + rule.escalateAfterDays) * DAY);
    const perFaculty = new Map<string, { count: number; oldest: Date; types: Set<string> }>();
    for (const s of PENDING_SOURCES) {
      const rows = await s.model.find({ [s.status]: 'DRAFT', createdAt: { $lt: cutoff } }).select(`${s.faculty} createdAt`).lean();
      for (const r of rows as any[]) {
        const f = String(r[s.faculty] ?? '');
        if (!f) continue;
        const e = perFaculty.get(f) ?? { count: 0, oldest: new Date(r.createdAt), types: new Set<string>() };
        e.count++;
        e.types.add(s.type);
        if (new Date(r.createdAt) < e.oldest) e.oldest = new Date(r.createdAt);
        perFaculty.set(f, e);
      }
    }
    const faculty = await Faculty.find({ _id: { $in: [...perFaculty.keys()].map((f) => new Types.ObjectId(f)) } }).select('userId departmentId name').lean();
    return faculty
      .filter((f) => f.userId)
      .map((f) => {
        const e = perFaculty.get(String(f._id))!;
        return {
          subject: `faculty:${f._id}`,
          to: [String(f.userId)],
          departmentIds: f.departmentId ? [String(f.departmentId)] : [],
          escalate: rule.escalateAfterDays > 0 && e.oldest < escalateCutoff,
          title: `${e.count} draft${e.count === 1 ? '' : 's'} not yet submitted${rule.escalateAfterDays > 0 && e.oldest < escalateCutoff ? ` by ${f.name}` : ''}`,
          message: `${[...e.types].join(', ')} saved as drafts more than ${rule.afterDays} days ago have not been submitted for verification, so they do not count yet.`,
          actionUrl: '/portal/dossier',
        };
      });
  }

  private async grantReports(rule: ReturnType<ReminderService['ruleShape']>, now: Date): Promise<Candidate[]> {
    const horizon = new Date(now.getTime() + rule.leadDays * DAY);
    const projects = await Project.find({ milestones: { $elemMatch: { completedOn: { $exists: false }, dueDate: { $lte: horizon } } } } as never)
      .select('title facultyId departmentId milestones')
      .lean();
    const owners = new Map((await Faculty.find({ _id: { $in: projects.map((p) => p.facultyId) } }).select('userId').lean()).map((f) => [String(f._id), f.userId ? String(f.userId) : '']));
    const out: Candidate[] = [];
    for (const p of projects) {
      const pi = owners.get(String(p.facultyId));
      for (const m of p.milestones ?? []) {
        if (m.completedOn || new Date(m.dueDate) > horizon) continue;
        const due = new Date(m.dueDate);
        const overdueDays = Math.floor((now.getTime() - due.getTime()) / DAY);
        const kind = String(m.kind).toLowerCase().replace(/_/g, ' ');
        out.push({
          subject: `milestone:${p._id}:${m._id}`,
          to: pi ? [pi] : [],
          departmentIds: p.departmentId ? [String(p.departmentId)] : [],
          escalate: rule.escalateAfterDays > 0 && overdueDays >= rule.escalateAfterDays,
          title: overdueDays > 0 ? `Overdue: ${m.title}` : `Due ${day(due)}: ${m.title}`,
          message: `The ${kind} "${m.title}" for the grant "${p.title}" ${overdueDays > 0 ? `was due on ${day(due)} (${overdueDays} day${overdueDays === 1 ? '' : 's'} ago)` : `is due on ${day(due)}`}. Mark it complete with its evidence once done.`,
          actionUrl: `/portal/projects?open=${p._id}`,
        });
      }
    }
    return out;
  }

  private async targetsBehind(rule: ReturnType<ReminderService['ruleShape']>, now: Date): Promise<Candidate[]> {
    const ay = computeAcademicYearForDate(now);
    const { start, end } = academicYearRange(ay);
    const elapsed = Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / (end.getTime() - start.getTime())));
    const targets = await DepartmentTarget.find({ academicYear: ay }).lean();
    const out: Candidate[] = [];
    const byScope = new Map<string, typeof targets>();
    for (const t of targets) {
      const k = t.departmentId ? String(t.departmentId) : '';
      byScope.set(k, [...(byScope.get(k) ?? []), t]);
    }
    for (const [deptId, list] of byScope) {
      const faculty = await facultyIn({ departmentId: deptId || undefined });
      const data = await loadFor(list as unknown as ItemSpec[], faculty, [ay]);
      for (const t of list) {
        const f = data.figure(t as unknown as ItemSpec);
        const expected = t.target * elapsed;
        // Behind when the verified figure is under 80% of where it should be by now
        if (f.verified >= t.target || f.verified >= expected * 0.8 || elapsed < 0.1) continue;
        const first = await ReminderLog.findOne({ subject: `target:${t._id}`, level: 0 }).select('firstSentAt').lean();
        out.push({
          subject: `target:${t._id}`,
          to: deptId ? await this.usersWithRole(['HOD'], deptId) : await this.usersWithRole(['DEAN', 'PRINCIPAL']),
          departmentIds: deptId ? [deptId] : [],
          escalate: Boolean(first && rule.escalateAfterDays > 0 && now.getTime() - new Date(first.firstSentAt).getTime() >= rule.escalateAfterDays * DAY),
          title: `Target behind schedule: ${t.label}`,
          message: `${f.verified} verified of ${t.target} for ${ay} (${Math.round(elapsed * 100)}% of the year has passed; about ${Math.round(expected)} would be on track).${f.pending ? ` ${f.pending} more are awaiting verification.` : ''}`,
          actionUrl: `/portal/performance-tracker`,
        });
      }
    }
    return out;
  }

  private async deadlines(rule: ReturnType<ReminderService['ruleShape']>, now: Date): Promise<Candidate[]> {
    const horizon = new Date(now.getTime() + rule.leadDays * DAY);
    const out: Candidate[] = [];
    const depts = await Department.find().select('code').lean();
    const periods = await ReportingPeriod.find({ reportDueDate: { $ne: null, $lte: horizon, $gte: new Date(now.getTime() - 120 * DAY) } } as never).select('name reportDueDate').lean();
    for (const p of periods) {
      const due = new Date(p.reportDueDate!);
      const overdueDays = Math.floor((now.getTime() - due.getTime()) / DAY);
      // An approved institution-wide snapshot covers everyone
      if (await ReportSnapshot.exists({ kind: 'PERIOD', periodId: p._id, status: 'APPROVED', departmentId: { $exists: false } } as never)) continue;
      for (const d of depts) {
        if (await ReportSnapshot.exists({ kind: 'PERIOD', periodId: p._id, status: 'APPROVED', departmentId: d._id } as never)) continue;
        out.push({
          subject: `period:${p._id}:${d._id}`,
          to: await this.usersWithRole(['HOD'], String(d._id)),
          departmentIds: [String(d._id)],
          escalate: rule.escalateAfterDays > 0 && overdueDays >= rule.escalateAfterDays,
          title: overdueDays > 0 ? `Overdue: ${p.name} report for ${d.code}` : `${p.name} report for ${d.code} due ${day(due)}`,
          message: `The ${p.name} report has no approved snapshot yet. Prepare it under Approved Snapshots; the Dean or Principal approves it.`,
          actionUrl: '/portal/report-snapshots',
        });
      }
    }
    const templates = await AccreditationTemplate.find({ status: 'ACTIVE', dueDate: { $ne: null, $lte: horizon } } as never).select('name dueDate').lean();
    for (const t of templates) {
      const due = new Date(t.dueDate as Date);
      const overdueDays = Math.floor((now.getTime() - due.getTime()) / DAY);
      if (overdueDays > 120) continue;
      for (const d of depts) {
        const coord = await this.delegatesFor(String(d._id), DELEGATION_CAPABILITIES.ACCREDITATION_REPORTS);
        out.push({
          subject: `accreditation:${t._id}:${d._id}`,
          to: [...new Set([...(await this.usersWithRole(['HOD'], String(d._id))), ...coord])],
          departmentIds: [String(d._id)],
          escalate: rule.escalateAfterDays > 0 && overdueDays >= rule.escalateAfterDays,
          title: overdueDays > 0 ? `Overdue: data for ${t.name}` : `Data for ${t.name} due ${day(due)}`,
          message: `Check the missing-data and verification alerts for ${d.code} in the accreditation report and close them by the due date.`,
          actionUrl: `/portal/accreditation?id=${t._id}`,
        });
      }
    }
    return out;
  }

  private ruleShape(r: Awaited<ReturnType<ReminderService['rules']>>[number]) {
    return r;
  }

  /** Works out every reminder due now; sends them unless it is a dry run */
  async run(opts: { dryRun: boolean; now?: Date; user?: Actor | null; req?: Request } = { dryRun: true }) {
    if (opts.user) this.assertEditor(opts.user);
    const now = opts.now ?? new Date();
    const rules = (await this.rules()).filter((r) => r.enabled);
    const planned: PlannedReminder[] = [];
    const skippedRecent: number[] = [0];
    const nameOf = new Map<string, string>();
    const name = async (id: string) => {
      if (!nameOf.has(id)) nameOf.set(id, (await User.findById(id).select('name').lean())?.name ?? '');
      return nameOf.get(id)!;
    };
    for (const rule of rules) {
      const r = this.ruleShape(rule);
      const cands =
        rule.kind === 'PENDING_APPROVALS'
          ? await this.pendingApprovals(r, now)
          : rule.kind === 'UNSUBMITTED_DRAFTS'
            ? await this.unsubmittedDrafts(r, now)
            : rule.kind === 'GRANT_REPORTS'
              ? await this.grantReports(r, now)
              : rule.kind === 'TARGETS'
                ? await this.targetsBehind(r, now)
                : await this.deadlines(r, now);
      for (const c of cands) {
        const levels: Array<{ level: 0 | 1; ids: string[] }> = [{ level: 0, ids: c.to }];
        if (c.escalate) levels.push({ level: 1, ids: (await this.escalationRecipients(r, c.departmentIds)).filter((id) => !c.to.includes(id)) });
        for (const { level, ids } of levels) {
          for (const id of ids) {
            const key = `${rule.kind}|${c.subject}|${id}|${level}`;
            const log = await ReminderLog.findOne({ key }).select('lastSentAt').lean();
            if (log && (rule.repeatEveryDays === 0 || now.getTime() - new Date(log.lastSentAt).getTime() < rule.repeatEveryDays * DAY - 3_600_000)) {
              skippedRecent[0]++;
              continue;
            }
            planned.push({
              kind: rule.kind,
              level,
              subject: c.subject,
              recipientId: id,
              recipientName: await name(id),
              title: level === 1 ? `Escalated: ${c.title}` : c.title,
              message: level === 1 ? `${c.message} This is still open past the escalation point, so it has been raised with you.` : c.message,
              actionUrl: c.actionUrl,
            });
          }
        }
      }
    }

    let sent = 0;
    if (!opts.dryRun) {
      for (const p of planned) {
        const created = await notificationService.createNotification({ recipientId: p.recipientId, title: p.title, message: p.message, type: 'REMINDER', actionUrl: p.actionUrl, relatedEntityType: p.kind, relatedEntityId: p.subject } as never);
        const key = `${p.kind}|${p.subject}|${p.recipientId}|${p.level}`;
        await ReminderLog.updateOne(
          { key },
          { $set: { lastSentAt: now, title: p.title, recipientName: p.recipientName }, $setOnInsert: { kind: p.kind, subject: p.subject, recipientId: new Types.ObjectId(p.recipientId), level: p.level, firstSentAt: now }, $inc: { count: 1 } },
          { upsert: true }
        );
        if (created) sent++;
      }
      const summary = `${planned.length} reminder${planned.length === 1 ? '' : 's'} due (${planned.filter((p) => p.level === 1).length} escalated), ${sent} delivered; ${skippedRecent[0]} not repeated yet`;
      await AutomationState.updateOne({ key: 'reminders' }, { $set: { lastRunAt: now, lastSummary: summary, lastError: undefined } }, { upsert: true });
      await recordAudit({ userId: opts.user?.id, action: 'REMINDERS_SENT', module: 'GOVERNANCE', resource: 'ReminderRule', details: { planned: planned.length, sent, escalated: planned.filter((p) => p.level === 1).length, scheduled: !opts.user }, req: opts.req } as any);
    }
    return { dryRun: opts.dryRun, rules: rules.map((r) => r.kind), planned, sent, notRepeatedYet: skippedRecent[0] };
  }

  async recent(limit = 100) {
    const [log, state] = await Promise.all([ReminderLog.find().sort({ lastSentAt: -1 }).limit(Math.min(limit, 300)).lean(), AutomationState.findOne({ key: 'reminders' }).lean()]);
    return { lastRunAt: state?.lastRunAt, lastSummary: state?.lastSummary, log };
  }
}

export const reminderService = new ReminderService();
