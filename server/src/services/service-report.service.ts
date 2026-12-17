import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import ExcelJS from 'exceljs';
import { ServiceRecord, APPOINTMENT_KINDS, ENDED_STATUSES, PROMOTION_KINDS, type IServiceRecord } from '../models/ServiceRecord.js';
import { InstitutionalContribution, InstitutionalUnit, CONTRIBUTION_CATEGORIES, CONTRIBUTION_CATEGORY_KEYS, type ContributionCategory, type IInstitutionalContribution, type IInstitutionalUnit } from '../models/InstitutionalContribution.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { SystemMasterItem, MASTER_CATEGORIES } from '../models/SystemMasterItem.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { academicYearRange, computeAcademicYearForDate, isValidAcademicYear } from '../utils/academicYear.js';
import { getInstitutionProfile, formatInInstitutionTime, logoDataUri } from '../utils/institution.js';
import { recordAudit } from '../audit/auditLogger.js';
import type { AuthenticatedUser } from '../types/index.js';
import { resolveScope } from './report-scope.js';
import { human, kindLabel } from './service-record.service.js';

/**
 * Reports on appointments, classification and institutional contributions. Every row is read from
 * the records when the report is opened; nothing is estimated. Leaders see their reporting scope
 * (role permissions), and everyone can open the same reports about themselves.
 */
export const SERVICE_REPORTS = {
  strength: 'Faculty strength by department',
  classification: 'Faculty by classification',
  appointments: 'Appointments and renewals',
  joining: 'Appointments awaiting a joining report',
  promotions: 'Promotions, designation changes and transfers',
  service: 'All approved service records',
  contributions: 'Institutional contributions',
  labs: 'Laboratory responsibilities',
  centres: 'Centres',
} as const;
export type ServiceReportKey = keyof typeof SERVICE_REPORTS;
/** Figures about a department as a whole say nothing about one person */
const PERSONAL: ServiceReportKey[] = ['appointments', 'joining', 'promotions', 'service', 'contributions', 'labs', 'centres'];

const day = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date');
export const serviceReportQuery = z.object({
  scope: z.enum(['mine', 'team']).default('team'),
  academicYear: z.string().refine(isValidAcademicYear, 'Choose an academic year such as 2025-2026').optional(),
  calendarYear: z.coerce.number().int().min(1950).max(2100).optional(),
  from: day.optional(),
  to: day.optional(),
  departmentId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  designation: z.string().max(100).optional(),
  classification: z.string().max(40).optional(),
  status: z.string().max(40).optional(),
  category: z.enum(CONTRIBUTION_CATEGORY_KEYS as [ContributionCategory, ...ContributionCategory[]]).optional(),
});
type Query = z.infer<typeof serviceReportQuery>;
export const reportFormat = z.enum(['json', 'csv', 'xlsx', 'pdf']).default('json');

export interface ServiceReport {
  key: ServiceReportKey;
  title: string;
  scopeName: string;
  period: string;
  columns: Array<{ key: string; label: string; number?: boolean }>;
  rows: Array<Record<string, string | number>>;
  totals?: Record<string, string | number>;
  note?: string;
  generatedAt: string;
}

const q = (o: Record<string, unknown>) => o as never;
const iso = (d?: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const col = (key: string, label: string, number = false) => ({ key, label, number });
/** A cell that starts like a formula is written as text, so opening the file cannot run it */
const safe = (v: string | number) => (typeof v === 'number' ? v : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

function period(o: Query): { range?: { $gte: Date; $lte: Date }; label: string } {
  if (o.from || o.to) return { range: { $gte: new Date(o.from ?? '1950-01-01'), $lte: new Date(+new Date(o.to ?? '2100-12-31') + 86_399_999) }, label: `${o.from ?? 'the beginning'} to ${o.to ?? 'today'}` };
  if (o.academicYear) {
    const { start, end } = academicYearRange(o.academicYear);
    return { range: { $gte: start, $lte: end }, label: `Academic year ${o.academicYear}` };
  }
  if (o.calendarYear) return { range: { $gte: new Date(Date.UTC(o.calendarYear, 0, 1)), $lte: new Date(Date.UTC(o.calendarYear + 1, 0, 1) - 1) }, label: `Calendar year ${o.calendarYear}` };
  return { label: 'All dates' };
}

class ServiceReportService {
  /** Whom the report covers: the person themselves, or the part of the institution they report on */
  private async people(user: AuthenticatedUser, o: Query) {
    const own = o.scope === 'mine';
    const scope = own ? null : await resolveScope(user, { departmentId: o.departmentId }, 'GENERAL');
    const rows = await Faculty.find(q({ ...(own ? { userId: new Types.ObjectId(user.id) } : scope!.departmentId ? { departmentId: new Types.ObjectId(scope!.departmentId) } : {}), ...(o.designation ? { designation: o.designation } : {}), ...(o.classification ? { facultyCategory: o.classification === 'NONE' ? null : o.classification } : {}) }))
      .select('name employeeId designation departmentId facultyCategory employment.status employment.contractEnd employment.serviceManaged')
      .sort({ name: 1 })
      .lean();
    return { rows, name: own ? (user.name ?? 'My records') : scope!.departmentName, departmentId: scope?.departmentId, whole: !own && !scope!.departmentId && !o.designation && !o.classification };
  }

  private async names() {
    const [departments, classes] = await Promise.all([Department.find({}).select('code name').sort({ code: 1 }).lean(), SystemMasterItem.find({ category: MASTER_CATEGORIES.FACULTY_CATEGORY }).select('code name').sort({ order: 1 }).lean()]);
    return { dept: new Map(departments.map((d) => [String(d._id), d.name])), cls: new Map(classes.map((c) => [c.code, c.name])) };
  }

  async build(key: ServiceReportKey, o: Query, user: AuthenticatedUser): Promise<ServiceReport> {
    if (o.scope === 'mine' && !PERSONAL.includes(key)) throw AppError.badRequest('This report is about a department or the institution.');
    const [people, { dept, cls }] = await Promise.all([this.people(user, o), this.names()]);
    const p = period(o);
    const ids = people.rows.map((f) => f._id);
    const by = new Map(people.rows.map((f) => [String(f._id), f]));
    const base = { key, title: SERVICE_REPORTS[key], scopeName: people.name, period: p.label, generatedAt: new Date().toISOString() };
    const who = [col('name', 'Faculty member'), col('employeeId', 'Employee ID'), col('department', 'Department')];
    const person = (id: unknown) => {
      const f = by.get(String(id));
      return { name: f?.name ?? '', employeeId: f?.employeeId ?? '', department: dept.get(String(f?.departmentId)) ?? '' };
    };

    switch (key) {
      case 'strength': {
        const here = people.rows.filter((f) => !ENDED_STATUSES.includes(f.employment?.status as never) && (!o.status || (o.status === 'NONE' ? !f.employment?.status : f.employment?.status === o.status)));
        const codes = [...new Set(here.map((f) => f.facultyCategory ?? ''))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
        const groups = new Map<string, typeof here>();
        for (const f of here) groups.set(String(f.departmentId), [...(groups.get(String(f.departmentId)) ?? []), f]);
        const line = (label: string, list: typeof here) => ({ department: label, total: list.length, ...Object.fromEntries(codes.map((c) => [`c_${c}`, list.filter((f) => (f.facultyCategory ?? '') === c).length])) });
        return {
          ...base,
          period: 'Today',
          columns: [col('department', 'Department'), ...codes.map((c) => col(`c_${c}`, c ? (cls.get(c) ?? c) : 'Not classified', true)), col('total', 'Total', true)],
          rows: [...groups].map(([d, list]) => line(dept.get(d) ?? 'No department', list)).sort((a, b) => String(a.department).localeCompare(String(b.department))),
          totals: line('Total', here),
          note: 'People who have resigned, retired, been terminated or transferred out are not counted.',
        };
      }
      case 'classification': {
        const here = people.rows.filter((f) => !ENDED_STATUSES.includes(f.employment?.status as never));
        return {
          ...base,
          period: 'Today',
          columns: [...who, col('designation', 'Designation'), col('classification', 'Classification'), col('status', 'Employment status'), col('contractEnd', 'Contract ends'), col('basis', 'Basis')],
          rows: here
            .filter((f) => !o.status || (o.status === 'NONE' ? !f.employment?.status : f.employment?.status === o.status))
            .map((f) => ({ ...person(f._id), designation: f.designation, classification: f.facultyCategory ? (cls.get(f.facultyCategory) ?? f.facultyCategory) : 'Not classified', status: f.employment?.status ? human(f.employment.status) : 'Not recorded', contractEnd: iso(f.employment?.contractEnd), basis: f.employment?.serviceManaged ? 'Approved service record' : 'Profile entry, not verified' })),
        };
      }
      case 'joining': {
        const orders = (await ServiceRecord.find(q({ facultyId: { $in: ids }, kind: 'INITIAL_APPOINTMENT', status: 'APPROVED', ...(p.range ? { effectiveDate: p.range } : {}) })).sort({ effectiveDate: 1 }).lean()) as IServiceRecord[];
        const versions = await ServiceRecord.find(q({ groupId: { $in: orders.map((r) => r.groupId ?? r._id) } })).select('groupId').lean();
        const groupOf = new Map(versions.map((v) => [String(v._id), String(v.groupId)]));
        const reports = await ServiceRecord.find(q({ kind: 'JOINING', orderId: { $in: versions.map((v) => v._id) }, status: { $in: ['APPROVED', 'SUBMITTED', 'UNDER_REVIEW', 'RETURNED_FOR_CORRECTION', 'DRAFT'] } })).select('orderId status').lean();
        const state = new Map(reports.map((r) => [groupOf.get(String(r.orderId)), r.status]));
        return {
          ...base,
          columns: [...who, col('orderNumber', 'Order'), col('effectiveDate', 'Appointment from'), col('designation', 'Designation'), col('report', 'Joining report'), col('days', 'Days since', true)],
          rows: orders
            .map((r) => ({ r, s: state.get(String(r.groupId ?? r._id)) }))
            .filter((x) => x.s !== 'APPROVED')
            .map(({ r, s }) => ({ ...person(r.facultyId), orderNumber: r.orderNumber ?? '', effectiveDate: iso(r.effectiveDate), designation: r.designation ?? '', report: !s || s === 'DRAFT' ? 'Not submitted' : human(s), days: Math.max(0, Math.floor((Date.now() - +new Date(r.effectiveDate)) / 86_400_000)) })),
        };
      }
      case 'appointments':
      case 'promotions':
      case 'service': {
        const kinds = key === 'appointments' ? APPOINTMENT_KINDS : key === 'promotions' ? PROMOTION_KINDS : null;
        const rows = (await ServiceRecord.find(q({ facultyId: { $in: ids }, status: 'APPROVED', ...(kinds ? { kind: { $in: kinds } } : {}), ...(p.range ? { effectiveDate: p.range } : {}) })).sort({ effectiveDate: -1 }).lean()) as IServiceRecord[];
        return {
          ...base,
          columns: [...who, col('kind', 'Event'), col('orderNumber', 'Order'), col('effectiveDate', 'Effective from'), col('from', 'From'), col('to', 'To'), col('classification', 'Classification'), col('files', 'Files', true), col('source', 'Source')],
          rows: rows.map((r) => ({
            ...person(r.facultyId),
            kind: r.promotionCategory ? `${kindLabel(r)} (${r.promotionCategory})` : kindLabel(r),
            orderNumber: r.orderNumber ?? r.reportNumber ?? '',
            effectiveDate: iso(r.effectiveDate),
            from: [r.previousDesignation, r.newDepartmentId ? dept.get(String(r.previousDepartmentId)) : ''].filter(Boolean).join(', '),
            to: [r.designation, r.newDepartmentId ? dept.get(String(r.newDepartmentId)) : '', r.newStatus ? human(r.newStatus) : ''].filter(Boolean).join(', '),
            classification: r.classification ? (cls.get(r.classification) ?? r.classification) : '',
            files: r.documentIds.length,
            source: r.source === 'HRMS' ? 'HRMS, accepted' : r.source === 'MIGRATION' ? 'Earlier records' : 'Order',
          })),
        };
      }
      case 'contributions': {
        // Nobody can choose a report that names records they may not open: drafts stay with their owner
        const where = { $or: [{ facultyId: { $in: ids } }, { 'participants.facultyId': { $in: ids } }], status: o.status ?? { $in: ['VERIFIED', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED'] }, ...(o.category ? { category: o.category } : {}), ...(p.range ? { startDate: p.range } : {}) };
        if (o.status === 'DRAFT') throw AppError.badRequest('Drafts are not reported.');
        const rows = (await InstitutionalContribution.find(q(where)).sort({ startDate: -1 }).lean()) as IInstitutionalContribution[];
        return {
          ...base,
          columns: [col('title', 'Contribution'), col('category', 'Kind'), col('people', 'People'), col('department', 'Department'), col('startDate', 'From'), col('endDate', 'To'), col('activities', 'Activities', true), col('unit', 'Laboratory or centre'), col('status', 'Status'), col('files', 'Files', true)],
          rows: rows.map((r) => ({
            title: r.title,
            category: CONTRIBUTION_CATEGORIES[r.category].label,
            people: [`${r.facultyName} (${human(r.role)})`, ...r.participants.map((x) => `${x.name} (${human(x.role)})`)].join(', '),
            department: dept.get(String(r.departmentId)) ?? '',
            startDate: iso(r.startDate),
            endDate: iso(r.endDate),
            activities: r.activitiesCount,
            unit: r.unitName ?? '',
            status: r.status === 'VERIFIED' ? 'Verified' : 'Awaiting verification',
            files: r.documentIds.length,
          })),
          totals: { title: `${rows.length} records (shared work counted once)`, activities: rows.reduce((t, r) => t + r.activitiesCount, 0), files: rows.reduce((t, r) => t + r.documentIds.length, 0) },
        };
      }
      case 'labs':
      case 'centres': {
        const lab = key === 'labs';
        const filter = people.whole ? {} : { $or: [...(people.departmentId ? [{ departmentId: new Types.ObjectId(people.departmentId) }] : []), { 'members.facultyId': { $in: ids } }] };
        const units = (await InstitutionalUnit.find(q({ kind: lab ? 'LAB' : 'CENTRE', status: o.status ?? { $in: ['ACTIVE', 'SUSPENDED', 'CLOSED'] }, ...filter })).sort({ name: 1 }).lean()) as IInstitutionalUnit[];
        const inRange = (a: Date, b?: Date) => !p.range || (+new Date(a) <= +p.range.$lte && (!b || +new Date(b) >= +p.range.$gte));
        return {
          ...base,
          columns: [col('unit', lab ? 'Laboratory' : 'Centre'), ...(lab ? [] : [col('type', 'Kind')]), col('department', 'Department'), col('person', 'Person'), col('role', 'Responsibility'), col('from', 'From'), col('to', 'To'), col('entries', 'Register entries', true), col('status', 'Status')],
          rows: units.flatMap((u) => {
            const shared = { unit: u.name, type: u.centreType ? human(u.centreType) : '', department: dept.get(String(u.departmentId)) ?? '', entries: u.log.filter((l) => inRange(l.date, l.date)).length, status: human(u.status) };
            const list = u.members.filter((m) => inRange(m.from, m.to) && (o.scope !== 'mine' || String(m.userId) === user.id));
            return list.length ? list.map((m) => ({ ...shared, person: m.name, role: human(m.role), from: iso(m.from), to: iso(m.to) })) : o.scope === 'mine' ? [] : [{ ...shared, person: 'Nobody assigned', role: '', from: '', to: '' }];
          }),
        };
      }
    }
  }

  async export(key: ServiceReportKey, format: 'csv' | 'xlsx' | 'pdf', o: Query, user: AuthenticatedUser, req?: Request): Promise<{ body: string | Buffer; type: string; filename?: string }> {
    const r = await this.build(key, o, user);
    await recordAudit({ userId: user.id, action: 'SERVICE_REPORT_EXPORTED', module: 'REPORTS', resource: 'ServiceReport', details: { report: key, format, scope: r.scopeName, period: r.period, rows: r.rows.length }, req } as never);
    const inst = await getInstitutionProfile();
    const all = r.totals ? [...r.rows, r.totals] : r.rows;
    const file = `${key}-${iso(new Date())}`;
    if (format === 'csv') {
      const cell = (v: unknown) => {
        const s = String(safe((v ?? '') as string | number));
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      return { body: `﻿${[r.columns.map((c) => cell(c.label)), ...all.map((row) => r.columns.map((c) => cell(row[c.key])))].map((l) => l.join(',')).join('\r\n')}\r\n`, type: 'text/csv; charset=utf-8', filename: `${file}.csv` };
    }
    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const sh = wb.addWorksheet('Report');
      for (const line of [inst.name, r.title, `${r.scopeName} · ${r.period}`, `Generated ${formatInInstitutionTime(new Date(), inst.timezone)} by ${user.name}`]) sh.addRow([line]);
      sh.getRow(2).font = { bold: true, size: 14 };
      sh.addRow([]);
      const head = sh.addRow(r.columns.map((c) => c.label));
      head.font = { bold: true };
      // ExcelJS writes strings as text cells, never as formulas
      for (const row of all) sh.addRow(r.columns.map((c) => row[c.key] ?? ''));
      r.columns.forEach((c, i) => (sh.getColumn(i + 1).width = Math.min(50, Math.max(c.label.length, ...all.slice(0, 200).map((row) => String(row[c.key] ?? '').length)) + 2)));
      sh.views = [{ state: 'frozen', ySplit: 6 }];
      return { body: Buffer.from(await wb.xlsx.writeBuffer()), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `${file}.xlsx` };
    }
    const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    const accent = /^#[0-9a-fA-F]{6}$/.test(inst.accentColor ?? '') ? inst.accentColor! : '#1e3a8a';
    const uri = await logoDataUri().catch(() => null);
    const logo = uri && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(uri) ? `<img src="${uri}" alt="">` : '';
    const tr = (row: Record<string, string | number>, tag = 'td') => `<tr>${r.columns.map((c) => `<${tag}${c.number ? ' class="n"' : ''}>${esc(row[c.key])}</${tag}>`).join('')}</tr>`;
    return {
      type: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${esc(r.title)} - ${esc(inst.name)}</title><style>
@page{size:A4 landscape;margin:14mm 12mm}body{font:11px 'Segoe UI',Roboto,Arial,sans-serif;color:#1e293b;margin:0;padding:20px}
header{border-bottom:2px solid ${accent};padding-bottom:10px;margin-bottom:12px}header img{height:34px;vertical-align:middle;margin-right:10px}
.inst{font-size:17px;font-weight:700;color:${accent}}h1{font-size:15px;margin:8px 0 2px}p{margin:2px 0}
table{width:100%;border-collapse:collapse}thead{display:table-header-group}th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f1f5f9}
tr{page-break-inside:avoid}.n{text-align:right}tfoot td{font-weight:700}button{float:right;padding:6px 12px}@media print{button{display:none}body{padding:0}}
</style></head><body><header><button onclick="print()">Print or save as PDF</button>${logo}<span class="inst">${esc(inst.name)}</span><h1>${esc(r.title)}</h1><p>${esc(r.scopeName)} · ${esc(r.period)}</p><p>Generated ${esc(formatInInstitutionTime(new Date(), inst.timezone))} by ${esc(user.name)}</p></header>
${r.note ? `<p>${esc(r.note)}</p>` : ''}<table><thead><tr>${r.columns.map((c) => `<th${c.number ? ' class="n"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${r.rows.length ? r.rows.map((x) => tr(x)).join('') : `<tr><td colspan="${r.columns.length}">No records.</td></tr>`}</tbody>${r.totals ? `<tfoot>${tr(r.totals)}</tfoot>` : ''}</table></body></html>`,
    };
  }

  /** Counts for the overview: people by status and classification, and what needs attention */
  async overview(user: AuthenticatedUser, departmentId?: string) {
    const academicYear = computeAcademicYearForDate();
    const people = await this.people(user, { scope: 'team', departmentId });
    const { cls } = await this.names();
    const here = people.rows.filter((f) => !ENDED_STATUSES.includes(f.employment?.status as never));
    const tally = (list: string[]) => [...list.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>())].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    const ids = people.rows.map((f) => f._id);
    const soon = new Date(Date.now() + 90 * 86_400_000);
    const inScope = people.departmentId ? { departmentId: new Types.ObjectId(people.departmentId) } : {};
    const [joining, promotions, contributions, units] = await Promise.all([
      this.build('joining', { scope: 'team', departmentId }, user),
      ServiceRecord.countDocuments(q({ facultyId: { $in: ids }, status: 'APPROVED', kind: 'PROMOTION', effectiveDate: { $gte: academicYearRange(academicYear).start } })),
      InstitutionalContribution.aggregate([{ $match: { ...inScope, academicYear, status: { $in: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'VERIFIED'] } } }, { $group: { _id: { c: '$category', v: { $eq: ['$status', 'VERIFIED'] } }, n: { $sum: 1 } } }]),
      InstitutionalUnit.aggregate([{ $match: { ...inScope, status: { $in: ['ACTIVE', 'PROPOSED', 'SUSPENDED'] } } }, { $group: { _id: { k: '$kind', s: '$status' }, n: { $sum: 1 } } }]),
    ]);
    const n = (c: string, v: boolean) => (contributions.find((x) => x._id.c === c && x._id.v === v)?.n as number | undefined) ?? 0;
    const unit = (k: string, s: string) => (units.find((x) => x._id.k === k && x._id.s === s)?.n as number | undefined) ?? 0;
    return {
      scopeName: people.name,
      academicYear,
      strength: here.length,
      withoutRecord: here.filter((f) => !f.employment?.serviceManaged).length,
      byStatus: tally(here.map((f) => (f.employment?.status ? human(f.employment.status) : 'Not recorded'))),
      byClassification: tally(here.map((f) => (f.facultyCategory ? (cls.get(f.facultyCategory) ?? f.facultyCategory) : 'Not classified'))),
      awaitingJoining: joining.rows.length,
      contractsEnding: here.filter((f) => f.employment?.contractEnd && +new Date(f.employment.contractEnd) <= +soon).map((f) => ({ name: f.name, employeeId: f.employeeId, contractEnd: iso(f.employment.contractEnd) })).sort((a, b) => a.contractEnd.localeCompare(b.contractEnd)),
      promotionsThisYear: promotions,
      contributions: CONTRIBUTION_CATEGORY_KEYS.map((c) => ({ key: c, name: CONTRIBUTION_CATEGORIES[c].label, verified: n(c, true), waiting: n(c, false) })),
      units: { labs: unit('LAB', 'ACTIVE'), centres: unit('CENTRE', 'ACTIVE'), proposals: unit('CENTRE', 'PROPOSED'), suspended: unit('LAB', 'SUSPENDED') + unit('CENTRE', 'SUSPENDED') },
    };
  }

  available(user: AuthenticatedUser) {
    return (Object.keys(SERVICE_REPORTS) as ServiceReportKey[]).filter((k) => user.role !== ROLES.FACULTY || PERSONAL.includes(k)).map((key) => ({ key, title: SERVICE_REPORTS[key] }));
  }
}

export const serviceReportService = new ServiceReportService();
