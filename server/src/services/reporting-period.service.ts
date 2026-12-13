import { Types } from 'mongoose';
import type { Request } from 'express';
import {
  ReportingPeriod,
  PERIOD_SCHEMES,
  PERIOD_TYPES,
  type IReportingPeriod,
  type PeriodScheme,
  type PeriodType,
} from '../models/ReportingPeriod.js';
import { AcademicYear } from '../models/AcademicYear.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { isValidAcademicYear } from '../utils/academicYear.js';

/** Academic years start on 1 June when the academic-year master has no start date. */
const DEFAULT_ACADEMIC_START_MONTH = 5;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-07-01" → Date at UTC midnight. */
export function parseDay(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw AppError.badRequest(`"${value}" is not a date in the form YYYY-MM-DD.`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCMonth() !== Number(m[2]) - 1) throw AppError.badRequest(`"${value}" is not a real date.`);
  return d;
}

export function formatDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const addMonths = (d: Date, n: number) => utc(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate());
const dayBefore = (d: Date) => new Date(d.getTime() - 24 * 60 * 60 * 1000);
const todayUtc = () => {
  const n = new Date();
  return utc(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
};

interface PlannedPeriod {
  name: string;
  type: PeriodType;
  scheme: PeriodScheme;
  academicYear?: string;
  startDate: Date;
  endDate: Date;
}

/** Consecutive blocks of `months` months from `start`, `count` times. */
function blocks(start: Date, months: number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const s = addMonths(start, i * months);
    return { start: s, end: dayBefore(addMonths(start, (i + 1) * months)) };
  });
}

function shortAy(ay: string) {
  return `${ay.slice(0, 4)}-${ay.slice(7, 9)}`;
}

function monthLabel(d: Date) {
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

async function academicYearStart(ay: string): Promise<Date> {
  const master = await AcademicYear.findOne({ name: ay }).select('startDate').lean();
  if (master?.startDate) {
    const s = new Date(master.startDate);
    return utc(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
  }
  return utc(Number(ay.slice(0, 4)), DEFAULT_ACADEMIC_START_MONTH, 1);
}

export async function planPeriods(input: {
  scheme: PeriodScheme;
  academicYear?: string;
  year?: number;
  types: PeriodType[];
}): Promise<PlannedPeriod[]> {
  const out: PlannedPeriod[] = [];
  const want = (t: PeriodType) => input.types.includes(t);

  if (input.scheme === PERIOD_SCHEMES.ACADEMIC) {
    const ay = input.academicYear;
    if (!ay || !isValidAcademicYear(ay)) throw AppError.badRequest('Choose an academic year such as 2026-2027.');
    const start = await academicYearStart(ay);
    const label = shortAy(ay);
    const base = { scheme: PERIOD_SCHEMES.ACADEMIC, academicYear: ay } as const;
    if (want('MONTH')) blocks(start, 1, 12).forEach((b) => out.push({ ...base, type: 'MONTH', name: monthLabel(b.start), startDate: b.start, endDate: b.end }));
    if (want('QUARTER')) blocks(start, 3, 4).forEach((b, i) => out.push({ ...base, type: 'QUARTER', name: `Q${i + 1} AY ${label}`, startDate: b.start, endDate: b.end }));
    if (want('HALF_YEAR')) blocks(start, 6, 2).forEach((b, i) => out.push({ ...base, type: 'HALF_YEAR', name: `H${i + 1} AY ${label}`, startDate: b.start, endDate: b.end }));
    if (want('ACADEMIC_YEAR')) blocks(start, 12, 1).forEach((b) => out.push({ ...base, type: 'ACADEMIC_YEAR', name: `AY ${label}`, startDate: b.start, endDate: b.end }));
  } else {
    const year = input.year;
    if (!year || year < 2000 || year > 2100) throw AppError.badRequest('Choose a calendar year such as 2026.');
    const start = utc(year, 0, 1);
    const base = { scheme: PERIOD_SCHEMES.CALENDAR } as const;
    if (want('MONTH')) blocks(start, 1, 12).forEach((b) => out.push({ ...base, type: 'MONTH', name: monthLabel(b.start), startDate: b.start, endDate: b.end }));
    if (want('QUARTER')) blocks(start, 3, 4).forEach((b, i) => out.push({ ...base, type: 'QUARTER', name: `Q${i + 1} ${year}`, startDate: b.start, endDate: b.end }));
    if (want('HALF_YEAR')) blocks(start, 6, 2).forEach((b, i) => out.push({ ...base, type: 'HALF_YEAR', name: `H${i + 1} ${year}`, startDate: b.start, endDate: b.end }));
    if (want('CALENDAR_YEAR')) out.push({ ...base, type: 'CALENDAR_YEAR', name: `CY ${year}`, startDate: start, endDate: utc(year, 11, 31) });
  }
  return out;
}

/** Another period of the same type and scheme that shares at least one day. CUSTOM periods may overlap. */
async function findOverlap(p: { type: PeriodType; scheme?: PeriodScheme; startDate: Date; endDate: Date }, excludeId?: Types.ObjectId) {
  if (p.type === PERIOD_TYPES.CUSTOM) return null;
  return ReportingPeriod.findOne({
    type: p.type,
    ...(p.scheme ? { scheme: p.scheme } : {}),
    startDate: { $lte: p.endDate },
    endDate: { $gte: p.startDate },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  }).lean();
}

function serialize(p: IReportingPeriod | Record<string, any>) {
  const o = typeof (p as any).toJSON === 'function' ? (p as any).toJSON() : p;
  return {
    ...o,
    startDate: formatDay(new Date(o.startDate)),
    endDate: formatDay(new Date(o.endDate)),
    reportDueDate: o.reportDueDate ? formatDay(new Date(o.reportDueDate)) : null,
  };
}

export const reportingPeriodService = {
  async list(filters: { type?: PeriodType; academicYear?: string; year?: number; status?: 'OPEN' | 'CLOSED' }) {
    const q: Record<string, unknown> = {};
    if (filters.type) q.type = filters.type;
    if (filters.academicYear) q.academicYear = filters.academicYear;
    if (filters.status) q.status = filters.status;
    if (filters.year) Object.assign(q, { startDate: { $lte: utc(filters.year, 11, 31) }, endDate: { $gte: utc(filters.year, 0, 1) } });
    const rows = await ReportingPeriod.find(q).sort({ startDate: 1, type: 1 }).limit(1000).lean();
    return rows.map(serialize);
  },

  /** Periods that contain today (optionally of one type). */
  async current(type?: PeriodType) {
    const t = todayUtc();
    const rows = await ReportingPeriod.find({ ...(type ? { type } : {}), startDate: { $lte: t }, endDate: { $gte: t } })
      .sort({ type: 1, startDate: 1 })
      .lean();
    return rows.map(serialize);
  },

  /** Creates the standard periods for a year; ones that already exist are left as they are. */
  async generate(
    input: { scheme: PeriodScheme; academicYear?: string; year?: number; types: PeriodType[]; reportDueDays?: number },
    actorId: string,
    req?: Request
  ) {
    const planned = await planPeriods(input);
    let created = 0;
    let skipped = 0;
    const conflicts: string[] = [];
    for (const p of planned) {
      const same = await ReportingPeriod.findOne({ type: p.type, startDate: p.startDate, endDate: p.endDate }).select('_id').lean();
      if (same) {
        skipped++;
        continue;
      }
      const overlap = await findOverlap(p);
      if (overlap) {
        conflicts.push(`${p.name} overlaps ${overlap.name}`);
        continue;
      }
      await ReportingPeriod.create({
        ...p,
        reportDueDate: input.reportDueDays ? new Date(p.endDate.getTime() + input.reportDueDays * 24 * 60 * 60 * 1000) : undefined,
        createdBy: new Types.ObjectId(actorId),
      });
      created++;
    }
    await recordAudit({ action: 'REPORTING_PERIODS_GENERATED', module: 'SETTINGS', resource: 'ReportingPeriod', req, details: { ...input, created, skipped, conflicts } });
    return { created, skipped, conflicts };
  },

  async create(
    input: { name: string; type: PeriodType; scheme?: PeriodScheme; academicYear?: string; startDate: string; endDate: string; reportDueDate?: string | null; note?: string },
    actorId: string,
    req?: Request
  ) {
    const startDate = parseDay(input.startDate);
    const endDate = parseDay(input.endDate);
    if (endDate < startDate) throw AppError.badRequest('The end date must be on or after the start date.');
    if (input.type !== PERIOD_TYPES.CUSTOM && !input.scheme) throw AppError.badRequest('Say whether this period follows the academic or the calendar year.');
    const doc = { ...input, startDate, endDate, reportDueDate: input.reportDueDate ? parseDay(input.reportDueDate) : undefined };
    const overlap = await findOverlap(doc);
    if (overlap) throw AppError.conflict(`This period overlaps "${overlap.name}" (${formatDay(overlap.startDate)} to ${formatDay(overlap.endDate)}).`);
    const exists = await ReportingPeriod.findOne({ type: input.type, startDate, endDate }).select('name').lean();
    if (exists) throw AppError.conflict(`"${exists.name}" already covers exactly these dates.`);
    const period = await ReportingPeriod.create({ ...doc, createdBy: new Types.ObjectId(actorId) });
    await recordAudit({ action: 'REPORTING_PERIOD_CREATED', module: 'SETTINGS', resource: 'ReportingPeriod', resourceId: period._id, req, newState: serialize(period) });
    return serialize(period);
  },

  async update(
    id: string,
    input: { name?: string; startDate?: string; endDate?: string; reportDueDate?: string | null; note?: string },
    req?: Request
  ) {
    const period = await this.find(id);
    if (period.status === 'CLOSED') throw AppError.badRequest('Reopen this period before changing it.');
    const before = serialize(period);
    if (input.name !== undefined) period.name = input.name;
    if (input.startDate) period.startDate = parseDay(input.startDate);
    if (input.endDate) period.endDate = parseDay(input.endDate);
    if (input.reportDueDate !== undefined) period.reportDueDate = input.reportDueDate ? parseDay(input.reportDueDate) : undefined;
    if (input.note !== undefined) period.note = input.note;
    if (period.endDate < period.startDate) throw AppError.badRequest('The end date must be on or after the start date.');
    const overlap = await findOverlap(period, period._id);
    if (overlap) throw AppError.conflict(`This period would overlap "${overlap.name}".`);
    await period.save();
    await recordAudit({ action: 'REPORTING_PERIOD_UPDATED', module: 'SETTINGS', resource: 'ReportingPeriod', resourceId: period._id, req, previousState: before, newState: serialize(period) });
    return serialize(period);
  },

  async setStatus(id: string, status: 'OPEN' | 'CLOSED', actorId: string, req?: Request) {
    const period = await this.find(id);
    period.status = status;
    period.closedAt = status === 'CLOSED' ? new Date() : undefined;
    period.closedBy = status === 'CLOSED' ? new Types.ObjectId(actorId) : undefined;
    await period.save();
    await recordAudit({ action: status === 'CLOSED' ? 'REPORTING_PERIOD_CLOSED' : 'REPORTING_PERIOD_REOPENED', module: 'SETTINGS', resource: 'ReportingPeriod', resourceId: period._id, req });
    return serialize(period);
  },

  async remove(id: string, req?: Request) {
    const period = await this.find(id);
    if (period.status === 'CLOSED') throw AppError.badRequest('A closed period cannot be deleted.');
    await period.deleteOne();
    await recordAudit({ action: 'REPORTING_PERIOD_DELETED', module: 'SETTINGS', resource: 'ReportingPeriod', resourceId: period._id, req, previousState: serialize(period) });
  },

  async find(id: string) {
    if (!Types.ObjectId.isValid(id)) throw AppError.badRequest('Invalid period id.');
    const period = await ReportingPeriod.findById(id);
    if (!period) throw AppError.notFound('Reporting period not found.');
    return period;
  },
};
