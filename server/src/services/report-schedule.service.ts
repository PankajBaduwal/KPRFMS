import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import { ReportSchedule, SCHEDULE_PERIOD_TYPES, SCHEDULE_SCOPES } from '../models/Governance.js';
import { ReportingPeriod } from '../models/ReportingPeriod.js';
import { ReportSnapshot } from '../models/ReportSnapshot.js';
import { Department } from '../models/Department.js';
import { User } from '../models/User.js';
import { ROLES } from '../permissions/roles.js';
import { recordAudit } from '../audit/auditLogger.js';
import { AppError } from '../utils/AppError.js';
import { reportSnapshotService } from './report-snapshot.service.js';
import { rolePermissionService } from './role-permission.service.js';
import { notificationService } from './notification.service.js';
import type { AuthenticatedUser } from '../types/index.js';

/**
 * Scheduled report preparation (addendum 5.1): once a reporting period has ended (plus the days the
 * institution allows for late entries), a draft period report is prepared from live records for the
 * institution and, if chosen, each department, and the people who approve it are told. Nothing is
 * approved automatically: a draft still needs a Dean or the Principal, who may refresh it first.
 * A period that already has a draft or an approved version is left alone.
 */

type Actor = { id: string; name?: string; role: string };
const EDITORS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const DAY = 86_400_000;
/** Periods that ended longer ago than this are not prepared (no surprise backlog when switched on) */
const LOOKBACK_DAYS = 120;
const SCHEDULER_NAME = 'Scheduled preparation';

export const scheduleInput = z.object({
  enabled: z.boolean(),
  periodTypes: z.array(z.enum(SCHEDULE_PERIOD_TYPES)).min(1, 'Choose at least one kind of period').max(SCHEDULE_PERIOD_TYPES.length),
  scope: z.enum(SCHEDULE_SCOPES),
  daysAfterEnd: z.number().int().min(0).max(90),
});

export interface PlannedDraft {
  periodId: string;
  periodName: string;
  scope: string;
  departmentId?: string;
}

class ReportScheduleService {
  async get() {
    const s = await ReportSchedule.findOne({ key: 'default' }).lean();
    return s ?? { key: 'default', enabled: false, periodTypes: ['QUARTER'], scope: 'EACH_DEPARTMENT', daysAfterEnd: 7 };
  }

  async update(input: z.infer<typeof scheduleInput>, user: Actor, req?: Request) {
    if (!EDITORS.includes(user.role)) throw AppError.forbidden('Only the Principal, Dean or an administrator can schedule report preparation.');
    const before = await this.get();
    const doc = await ReportSchedule.findOneAndUpdate({ key: 'default' }, { $set: { ...input, updatedByName: user.name } }, { upsert: true, returnDocument: 'after' }).lean();
    await recordAudit({ userId: user.id, action: 'REPORT_SCHEDULE_UPDATED', module: 'REPORTS', resource: 'ReportSchedule', previousState: before, newState: doc, req } as never);
    return doc;
  }

  /**
   * The account the drafts are prepared under: an administrator if the institution lets
   * administrators see every department, otherwise the Principal. It is never the approver's own
   * work, so a Dean or the Principal can still approve.
   */
  private async preparer(): Promise<AuthenticatedUser | null> {
    const grants = await rolePermissionService.grants();
    const roles = [ROLES.ADMIN, ROLES.PRINCIPAL].filter((r) => grants.REPORTS_ALL_DEPARTMENTS.includes(r));
    for (const role of roles) {
      const u = await User.findOne({ role, status: 'ACTIVE' }).select('email employeeId name role departmentId status').sort({ createdAt: 1 }).lean();
      if (u) return { id: String(u._id), email: u.email, employeeId: (u as any).employeeId ?? '', name: SCHEDULER_NAME, role: u.role as never, status: u.status as never };
    }
    return null;
  }

  /** What is due now: ended periods of the chosen kinds that have no draft or approved report yet */
  async due(now = new Date()): Promise<PlannedDraft[]> {
    const s = await this.get();
    const ended = new Date(now.getTime() - s.daysAfterEnd * DAY);
    const periods = await ReportingPeriod.find({
      type: { $in: s.periodTypes },
      endDate: { $lte: ended, $gte: new Date(ended.getTime() - LOOKBACK_DAYS * DAY) },
    })
      .select('name endDate')
      .sort({ endDate: 1 })
      .lean();
    if (!periods.length) return [];
    const scopes: Array<{ label: string; departmentId?: string }> = [{ label: 'Whole institution' }];
    if (s.scope === 'EACH_DEPARTMENT') {
      for (const d of await Department.find({ isActive: { $ne: false } }).select('name code').sort({ name: 1 }).lean()) scopes.push({ label: `${d.name} (${d.code})`, departmentId: String(d._id) });
    }
    const out: PlannedDraft[] = [];
    for (const p of periods) {
      for (const sc of scopes) {
        const lineageKey = `PERIOD|${p._id}|${sc.departmentId ?? 'ALL'}`;
        if (await ReportSnapshot.exists({ lineageKey, status: { $in: ['DRAFT', 'APPROVED'] } })) continue;
        out.push({ periodId: String(p._id), periodName: p.name, scope: sc.label, departmentId: sc.departmentId });
      }
    }
    return out;
  }

  /** Prepares every due draft and tells its approvers (and the department's HOD). */
  async run(opts: { now?: Date; dryRun?: boolean; user?: Actor | null; req?: Request } = {}) {
    if (opts.user && !EDITORS.includes(opts.user.role)) throw AppError.forbidden('Only the Principal, Dean or an administrator can run report preparation.');
    const s = await this.get();
    if (!opts.user && !s.enabled) return { planned: [] as PlannedDraft[], prepared: 0, failed: [] as string[] };
    const planned = await this.due(opts.now ?? new Date());
    if (opts.dryRun || !planned.length) return { planned, prepared: 0, failed: [] as string[] };
    const actor = await this.preparer();
    if (!actor) return { planned, prepared: 0, failed: ['No active administrator or Principal account to prepare reports under.'] };
    const approvers = (await User.find({ role: { $in: [ROLES.DEAN, ROLES.PRINCIPAL] }, status: 'ACTIVE' }).select('_id').lean()).map((u) => String(u._id));
    let prepared = 0;
    const failed: string[] = [];
    for (const d of planned) {
      try {
        const snap: any = await reportSnapshotService.generate({ kind: 'PERIOD', periodId: d.periodId, departmentId: d.departmentId }, actor);
        prepared++;
        const hods = d.departmentId ? (await User.find({ role: ROLES.HOD, status: 'ACTIVE', departmentId: new Types.ObjectId(d.departmentId) }).select('_id').lean()).map((u) => String(u._id)) : [];
        for (const to of new Set([...approvers, ...hods])) {
          await notificationService
            .notifySystemNotification({
              recipientId: to,
              title: `Draft report ready: ${d.periodName}`,
              message: `The ${d.periodName} activity report for ${d.scope} has been prepared from the records on file. Check it, refresh it if records changed, and approve it to lock it.`,
              actionUrl: `/portal/report-snapshots?open=${snap?._id ?? ''}`,
            })
            .catch(() => null);
        }
      } catch (e) {
        failed.push(`${d.periodName} · ${d.scope}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    await recordAudit({ userId: opts.user?.id, action: 'REPORTS_PREPARED', module: 'REPORTS', resource: 'ReportSchedule', details: { prepared, failed: failed.length, by: opts.user ? 'manual run' : 'schedule' }, req: opts.req } as never);
    return { planned, prepared, failed };
  }
}

export const reportScheduleService = new ReportScheduleService();
