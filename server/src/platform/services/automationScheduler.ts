import { Institution } from '../models/Institution.js';
import { resolveActiveTenant } from '../../tenancy/registry.js';
import { runInTenant } from '../../tenancy/context.js';
import { AutomationState, ReminderRule, DataPolicy } from '../../models/Governance.js';
import { reminderService } from '../../services/reminder.service.js';
import { governanceService } from '../../services/governance.service.js';
import { integrationService } from '../../services/integration.service.js';
import { reportScheduleService } from '../../services/report-schedule.service.js';
import { ReportSchedule } from '../../models/Governance.js';
import { serviceRecordService } from '../../services/service-record.service.js';
import { erpSyncService } from '../../services/erp-sync.service.js';
import { logger } from '../../utils/logger.js';

/**
 * Daily automation for every active institution (addendum 5.2): reminders with escalation, the
 * retention purge when the institution switched it on, draft period reports when scheduled, and
 * licensed citation syncs that are due.
 * AUTOMATION_EVERY_HOURS (default 24; 0 switches it off) sets how often each institution runs.
 * Nothing is written to an institution that has switched none of these on.
 */
const FIRST_RUN_DELAY_MS = 3 * 60_000;
const CHECK_EVERY_MS = 60 * 60_000;

export function automationIntervalHours(): number {
  const v = Number(process.env.AUTOMATION_EVERY_HOURS ?? 24);
  return Number.isFinite(v) && v >= 0 ? v : 24;
}

let running = false;

async function due(key: string, hours: number, now: Date) {
  const s = await AutomationState.findOne({ key: `auto:${key}` }).lean();
  return !s?.lastRunAt || now.getTime() - new Date(s.lastRunAt).getTime() >= hours * 3_600_000 - 60_000;
}
const mark = (key: string, now: Date, summary: string, error?: string) =>
  AutomationState.updateOne({ key: `auto:${key}` }, { $set: { lastRunAt: now, lastSummary: summary.slice(0, 2000), lastError: error?.slice(0, 1000) } }, { upsert: true });

/** Runs whatever is due in one institution (inside its tenant context) */
export async function runInstitutionAutomation(now = new Date(), hours = automationIntervalHours()) {
  const done: string[] = [];
  if (await due('reminders', hours, now)) {
    if (await ReminderRule.exists({ enabled: true })) {
      try {
        const r = await reminderService.run({ dryRun: false, now, user: null });
        await mark('reminders', now, `${r.planned.length} due, ${r.sent} sent`);
        done.push(`reminders: ${r.sent} sent`);
      } catch (e) {
        await mark('reminders', now, 'failed', e instanceof Error ? e.message : String(e));
      }
    }
  }
  if (await due('retention', hours, now)) {
    const p = await DataPolicy.findOne({ key: 'policy' }).select('autoPurge').lean();
    if (p?.autoPurge) {
      try {
        const r = await governanceService.purge({ dryRun: false, now, user: null });
        await mark('retention', now, JSON.stringify(r.counts));
        done.push('retention purge');
      } catch (e) {
        await mark('retention', now, 'failed', e instanceof Error ? e.message : String(e));
      }
    }
  }
  if (await due('reports', hours, now)) {
    if (await ReportSchedule.exists({ key: 'default', enabled: true })) {
      try {
        const r = await reportScheduleService.run({ now, user: null });
        await mark('reports', now, `${r.prepared} prepared${r.failed.length ? `, ${r.failed.length} failed` : ''}`, r.failed.join('; ') || undefined);
        if (r.prepared) done.push(`reports: ${r.prepared} drafts prepared`);
      } catch (e) {
        await mark('reports', now, 'failed', e instanceof Error ? e.message : String(e));
      }
    }
  }
  // Approved orders dated in the future take effect on their day
  const orders = await serviceRecordService.applyDue(now).catch((e) => ({ applied: 0, failed: [e instanceof Error ? e.message : String(e)] }));
  if (orders.applied || orders.failed.length) {
    await mark('orders', now, `${orders.applied} took effect`, orders.failed.join('; ') || undefined);
    done.push(`service orders: ${orders.applied} took effect${orders.failed.length ? `, ${orders.failed.length} failed` : ''}`);
  }
  // Each ERP or HRMS connection keeps its own interval
  done.push(...(await erpSyncService.runDue(now).catch((e) => [`ERP sync failed: ${e instanceof Error ? e.message : String(e)}`])));
  if (await due('sync', hours, now)) {
    const out = await integrationService.runDueSyncs(now).catch((e) => [`failed: ${e instanceof Error ? e.message : String(e)}`]);
    if (out.length) {
      await mark('sync', now, out.join('; '));
      done.push(...out);
    }
  }
  return done;
}

export async function runAutomation(now = new Date()) {
  if (running || !automationIntervalHours()) return;
  running = true;
  try {
    const institutions = await Institution.find({ status: 'ACTIVE' }).select('code').lean();
    for (const inst of institutions) {
      try {
        const ctx = await resolveActiveTenant(inst.code);
        const done = await runInTenant(ctx, () => runInstitutionAutomation(now));
        if (done.length) logger.info(`Automation for ${inst.code}: ${done.join('; ')}`);
      } catch (e) {
        logger.error(`Automation for ${inst.code} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } finally {
    running = false;
  }
}

export function startAutomationSchedule(): () => void {
  const hours = automationIntervalHours();
  if (!hours) {
    logger.info('Automatic reminders, retention and syncs are switched off (AUTOMATION_EVERY_HOURS=0).');
    return () => undefined;
  }
  logger.info(`Automatic reminders, retention and syncs every ${hours} h (first check in ${FIRST_RUN_DELAY_MS / 60_000} min).`);
  const tick = () => void runAutomation().catch((e) => logger.error(`Automation: ${e instanceof Error ? e.message : String(e)}`));
  const first = setTimeout(tick, FIRST_RUN_DELAY_MS);
  const every = setInterval(tick, CHECK_EVERY_MS);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
