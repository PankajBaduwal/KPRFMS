import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import ExcelJS from 'exceljs';
import { CustomField, CustomFieldValues, SavedReport, CUSTOM_RECORD_TYPES, CUSTOM_FIELD_TYPES, REPORT_GROUPINGS, REPORT_VISIBILITY, type CustomRecordType, type ICustomField } from '../models/Governance.js';
import { Publication } from '../models/Publication.js';
import { Project } from '../models/Project.js';
import { AcademicActivity } from '../models/AcademicActivity.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { Consultancy } from '../models/Consultancy.js';
import { Prototype } from '../models/Prototype.js';
import { OrganisedEvent } from '../models/OrganisedEvent.js';
import { StudentProject } from '../models/StudentProject.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { delegationService, hodDepartmentId } from './delegation.service.js';
import { itemSpecInput, specProblems, loadFor, yearsBefore, AGGREGATE_LABELS, type ItemSpec, type FacultyLite } from './report-items.js';
import { resolveScope, facultyIn } from './report-scope.js';
import { recordAudit } from '../audit/auditLogger.js';
import { AppError } from '../utils/AppError.js';
import { isValidAcademicYear } from '../utils/academicYear.js';
import { getInstitutionProfile } from '../utils/institution.js';

/**
 * Custom fields and saved reports without code changes (addendum 5.1, A12; an optional module for
 * the Enterprise tier). A custom field belongs to a record type; its values sit beside the record
 * with the same access rules as the record, and every change is kept in the value's history.
 * Saved reports reuse the counting rules of the accreditation reports (shared work counted once).
 */

type Actor = { id: string; name?: string; role: string; departmentId?: string };
const DESIGNERS = ['ADMIN', 'PRINCIPAL', 'DEAN'];
const REPORTERS = ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'];
const SENIOR = ['ADMIN', 'PRINCIPAL', 'DEAN'];
const LOCKED = ['VERIFIED', 'APPROVED', 'COMPLETED'];

const RECORDS: Record<CustomRecordType, { model: any; owner: string; status: string; label: string }> = {
  PUBLICATION: { model: Publication, owner: 'facultyId', status: 'verificationStatus', label: 'Publications' },
  PROJECT: { model: Project, owner: 'facultyId', status: 'verificationStatus', label: 'Funded projects' },
  ACADEMIC_ACTIVITY: { model: AcademicActivity, owner: 'facultyId', status: 'status', label: 'Conferences, FDPs and talks' },
  PATENT: { model: Patent, owner: 'facultyId', status: 'verificationStatus', label: 'Patents' },
  COPYRIGHT: { model: Copyright, owner: 'facultyId', status: 'verificationStatus', label: 'Copyrights' },
  CONSULTANCY: { model: Consultancy, owner: 'facultyId', status: 'verificationStatus', label: 'Consultancy' },
  PROTOTYPE: { model: Prototype, owner: 'facultyId', status: 'verificationStatus', label: 'Prototypes' },
  ORGANISED_EVENT: { model: OrganisedEvent, owner: 'facultyId', status: 'verificationStatus', label: 'Organised events' },
  STUDENT_PROJECT: { model: StudentProject, owner: 'guideFacultyId', status: 'status', label: 'Student projects' },
};

export const RECORD_TYPE_LABELS = Object.fromEntries(Object.entries(RECORDS).map(([k, v]) => [k, v.label])) as Record<CustomRecordType, string>;

export const fieldInput = z
  .object({
    recordType: z.enum(CUSTOM_RECORD_TYPES),
    label: z.string().trim().min(2).max(120),
    key: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use lower-case letters, digits and underscores, starting with a letter')
      .optional(),
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    required: z.boolean().default(false),
    help: z.string().trim().max(300).optional(),
    active: z.boolean().default(true),
    order: z.number().int().min(0).max(999).default(0),
  })
  .refine((f) => !['SELECT', 'MULTI_SELECT'].includes(f.type) || f.options.length >= 2, { message: 'A choice field needs at least two options', path: ['options'] });

export const valuesInput = z.object({ values: z.record(z.string(), z.unknown()) });

export const reportInput = z.object({
  name: z.string().trim().min(3).max(150),
  description: z.string().trim().max(1000).optional(),
  groupBy: z.enum(REPORT_GROUPINGS),
  years: z.number().int().min(1).max(6),
  visibility: z.enum(REPORT_VISIBILITY),
  columns: z
    .array(z.object({ label: z.string().trim().min(1).max(120), ...itemSpecInput }))
    .min(1)
    .max(20),
});

export const runQuery = z.object({
  academicYear: z.string().refine(isValidAcademicYear, 'Choose an academic year'),
  departmentId: z.string().regex(/^[a-f0-9]{24}$/).optional(),
});

const keyOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40) || 'field';

/** Checks and normalises one value against its field; returns an error message or the clean value */
export function cleanValue(f: Pick<ICustomField, 'label' | 'type' | 'options'>, v: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return { ok: true, value: undefined };
  switch (f.type) {
    case 'TEXT':
    case 'LONG_TEXT': {
      const s = String(v).trim();
      const max = f.type === 'TEXT' ? 300 : 5000;
      return s.length > max ? { ok: false, error: `${f.label}: at most ${max} characters` } : { ok: true, value: s };
    }
    case 'NUMBER': {
      const n = Number(v);
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: `${f.label}: enter a number` };
    }
    case 'DATE': {
      const s = String(v);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? { ok: true, value: s } : { ok: false, error: `${f.label}: enter a date` };
    }
    case 'YES_NO':
      return typeof v === 'boolean' ? { ok: true, value: v } : { ok: false, error: `${f.label}: choose yes or no` };
    case 'SELECT':
      return f.options.includes(String(v)) ? { ok: true, value: String(v) } : { ok: false, error: `${f.label}: choose one of the options` };
    case 'MULTI_SELECT':
      return Array.isArray(v) && v.every((x) => f.options.includes(String(x))) ? { ok: true, value: [...new Set(v.map(String))] } : { ok: false, error: `${f.label}: choose from the options` };
    case 'LINK': {
      const s = String(v).trim();
      return /^https?:\/\/\S{3,500}$/i.test(s) ? { ok: true, value: s } : { ok: false, error: `${f.label}: enter a web link starting with http(s)://` };
    }
  }
}

class CustomBuilderService {
  private assertDesigner(user: Actor) {
    if (!DESIGNERS.includes(user.role)) throw AppError.forbidden('Only the Principal, Dean or an administrator can design custom fields.');
  }

  // ───────── field definitions ─────────

  async listFields(recordType?: string) {
    const q = recordType ? { recordType } : {};
    return CustomField.find(q as never).sort({ recordType: 1, order: 1, label: 1 }).lean();
  }

  async createField(input: z.infer<typeof fieldInput>, user: Actor, req?: Request) {
    this.assertDesigner(user);
    const key = input.key ?? keyOf(input.label);
    if (await CustomField.exists({ recordType: input.recordType, key })) throw new AppError(`There is already a field "${key}" on ${RECORD_TYPE_LABELS[input.recordType]}.`, 409, 'FIELD_EXISTS');
    const doc = await CustomField.create({ ...input, key, options: ['SELECT', 'MULTI_SELECT'].includes(input.type) ? input.options : [], createdByName: user.name ?? 'Administrator' });
    await recordAudit({ userId: user.id, action: 'CUSTOM_FIELD_CREATED', module: 'CUSTOM_BUILDER', resource: 'CustomField', resourceId: String(doc._id), newState: doc.toObject(), req } as any);
    return doc.toObject();
  }

  async updateField(id: string, input: z.infer<typeof fieldInput>, user: Actor, req?: Request) {
    this.assertDesigner(user);
    const doc = Types.ObjectId.isValid(id) ? await CustomField.findById(id) : null;
    if (!doc) throw AppError.notFound('Field not found.');
    // The record type, key and kind of value are fixed once created, so stored values keep their meaning
    if (input.recordType !== doc.recordType || (input.key && input.key !== doc.key) || input.type !== doc.type) {
      throw new AppError('The record type, key and type of a field cannot change. Retire it and add a new one instead.', 409, 'FIELD_LOCKED');
    }
    const removed = doc.options.filter((o) => !input.options.includes(o));
    if (removed.length && (await CustomFieldValues.exists({ recordType: doc.recordType, [`values.${doc.key}`]: { $in: removed } } as never))) {
      throw new AppError(`Options already used in records cannot be removed: ${removed.join(', ')}.`, 409, 'OPTION_IN_USE');
    }
    const before = doc.toObject();
    doc.set({ label: input.label, options: input.options, required: input.required, help: input.help, active: input.active, order: input.order, updatedByName: user.name });
    await doc.save();
    await recordAudit({ userId: user.id, action: 'CUSTOM_FIELD_UPDATED', module: 'CUSTOM_BUILDER', resource: 'CustomField', resourceId: id, previousState: before, newState: doc.toObject(), req } as any);
    return doc.toObject();
  }

  async removeField(id: string, user: Actor, req?: Request) {
    this.assertDesigner(user);
    const doc = Types.ObjectId.isValid(id) ? await CustomField.findById(id) : null;
    if (!doc) throw AppError.notFound('Field not found.');
    if (await CustomFieldValues.exists({ recordType: doc.recordType, [`values.${doc.key}`]: { $exists: true } } as never)) {
      throw new AppError('Records already hold values for this field. Retire it (switch it off) instead of deleting it.', 409, 'FIELD_IN_USE');
    }
    await doc.deleteOne();
    await recordAudit({ userId: user.id, action: 'CUSTOM_FIELD_DELETED', module: 'CUSTOM_BUILDER', resource: 'CustomField', resourceId: id, previousState: doc.toObject(), req } as any);
    return { deleted: true };
  }

  // ───────── values on a record ─────────

  /** Who may see and change a record's custom values: the same people as the record itself */
  private async access(recordType: string, recordId: string, user: Actor) {
    if (!(CUSTOM_RECORD_TYPES as readonly string[]).includes(recordType)) throw AppError.notFound('Unknown record type.');
    if (!Types.ObjectId.isValid(recordId)) throw AppError.notFound('Record not found.');
    const def = RECORDS[recordType as CustomRecordType];
    const rec = await def.model.findById(recordId).select(`${def.owner} departmentId ${def.status}`).lean();
    if (!rec) throw AppError.notFound('Record not found.');
    const status = String(rec[def.status] ?? '');
    const locked = LOCKED.includes(status);
    const ownerFaculty = rec[def.owner] ? await Faculty.findById(rec[def.owner]).select('userId').lean() : null;
    const isOwner = Boolean(ownerFaculty?.userId && String(ownerFaculty.userId) === user.id);
    let canView = isOwner || SENIOR.includes(user.role);
    let isReviewer = false;
    if (!canView && user.role === 'HOD') {
      const d = await hodDepartmentId(user.id);
      canView = isReviewer = Boolean(d && rec.departmentId && String(d) === String(rec.departmentId));
    }
    if (!canView && user.role === 'FACULTY') {
      try {
        await delegationService.assertDelegateMayVerify(user.id, recordType, recordId);
        canView = isReviewer = true;
      } catch {
        canView = false;
      }
    }
    // Hidden records look the same as missing ones
    if (!canView) throw AppError.notFound('Record not found.');
    const canEdit = SENIOR.includes(user.role) || (!locked && (isOwner || isReviewer));
    return { status, locked, canEdit, isOwner };
  }

  async values(recordType: string, recordId: string, user: Actor) {
    const acc = await this.access(recordType, recordId, user);
    const [fields, doc] = await Promise.all([
      CustomField.find({ recordType, active: true } as never).sort({ order: 1, label: 1 }).lean(),
      CustomFieldValues.findOne({ recordType, recordId: new Types.ObjectId(recordId) } as never).lean(),
    ]);
    const values = (doc?.values ?? {}) as Record<string, unknown>;
    const missingRequired = fields.filter((f) => f.required && (values[f.key] === undefined || values[f.key] === null || values[f.key] === '')).map((f) => f.label);
    return {
      fields,
      values,
      missingRequired,
      canEdit: acc.canEdit,
      locked: acc.locked,
      history: (doc?.history ?? []).slice(-20).reverse(),
      updatedAt: doc?.updatedAt,
      updatedByName: doc?.updatedByName,
    };
  }

  /**
   * Required extra fields must be filled before a record goes for verification. Checked when the
   * faculty member submits; does nothing while the module is off or the type has no required fields.
   */
  async assertRequiredFilled(recordType: CustomRecordType, recordId: string) {
    const { enabledModules } = await getInstitutionProfile();
    if (!enabledModules.includes('customBuilder')) return;
    const required = await CustomField.find({ recordType, active: true, required: true } as never).sort({ order: 1, label: 1 }).lean();
    if (!required.length || !Types.ObjectId.isValid(recordId)) return;
    const doc = await CustomFieldValues.findOne({ recordType, recordId: new Types.ObjectId(recordId) } as never).lean();
    const values = (doc?.values ?? {}) as Record<string, unknown>;
    const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    const missing = required.filter((f) => empty(values[f.key])).map((f) => f.label);
    if (missing.length) {
      throw AppError.badRequest(`Fill in the extra details before submitting: ${missing.join(', ')}.`, [{ field: 'customFields', message: missing.join(', ') }] as never);
    }
  }

  async saveValues(recordType: string, recordId: string, input: z.infer<typeof valuesInput>, user: Actor, req?: Request) {
    const acc = await this.access(recordType, recordId, user);
    if (!acc.canEdit) throw AppError.forbidden(acc.locked ? 'This record is verified: only the Principal, Dean or an administrator can change its extra details now.' : 'You cannot change this record.');
    const fields = await CustomField.find({ recordType, active: true } as never).lean();
    const byKey = new Map(fields.map((f) => [f.key, f]));
    const unknown = Object.keys(input.values).filter((k) => !byKey.has(k));
    if (unknown.length) throw AppError.badRequest(`Unknown field${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`);
    const existing = await CustomFieldValues.findOne({ recordType, recordId: new Types.ObjectId(recordId) } as never);
    const next: Record<string, unknown> = { ...((existing?.values as Record<string, unknown>) ?? {}) };
    const errors: string[] = [];
    for (const [k, raw] of Object.entries(input.values)) {
      const r = cleanValue(byKey.get(k)! as ICustomField, raw);
      if (!r.ok) errors.push(r.error);
      else if (r.value === undefined) delete next[k];
      else next[k] = r.value;
    }
    for (const f of fields) if (f.required && next[f.key] === undefined) errors.push(`${f.label} is required`);
    if (errors.length) throw new AppError(errors.join('; '), 400, 'VALIDATION_ERROR');
    const prev = (existing?.values as Record<string, unknown>) ?? {};
    const changes = [...new Set([...Object.keys(prev), ...Object.keys(next)])]
      .filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]))
      .map((k) => ({ key: k, from: prev[k] ?? null, to: next[k] ?? null }));
    if (!changes.length) return this.values(recordType, recordId, user);
    const entry = { at: new Date(), byName: user.name ?? user.id, role: user.role, changes };
    await CustomFieldValues.updateOne(
      { recordType, recordId: new Types.ObjectId(recordId) } as never,
      { $set: { values: next, updatedByName: user.name }, $push: { history: { $each: [entry], $slice: -200 } } } as never,
      { upsert: true }
    );
    await recordAudit({ userId: user.id, action: acc.locked ? 'CUSTOM_VALUES_CHANGED_AFTER_VERIFICATION' : 'CUSTOM_VALUES_SAVED', module: 'CUSTOM_BUILDER', resource: recordType, resourceId: recordId, previousState: prev, newState: next, req } as any);
    return this.values(recordType, recordId, user);
  }

  // ───────── saved reports ─────────

  private assertReporter(user: Actor) {
    if (!REPORTERS.includes(user.role)) throw AppError.forbidden('Custom reports are for HoDs, the Dean, the Principal and administrators.');
  }

  private visibleFilter(user: Actor) {
    return { $or: [{ ownerId: new Types.ObjectId(user.id) }, { visibility: 'LEADERSHIP' }] };
  }

  private check(input: z.infer<typeof reportInput>) {
    const problems = input.columns.flatMap((c, i) => specProblems(c as ItemSpec, `Column ${i + 1} (${c.label})`));
    if (problems.length) throw new AppError(problems.join('; '), 400, 'VALIDATION_ERROR');
  }

  async listReports(user: Actor) {
    this.assertReporter(user);
    return SavedReport.find(this.visibleFilter(user) as never).sort({ updatedAt: -1 }).lean();
  }

  private async own(id: string, user: Actor) {
    const doc = Types.ObjectId.isValid(id) ? await SavedReport.findById(id) : null;
    if (!doc) throw AppError.notFound('Report not found.');
    const visible = String(doc.ownerId) === user.id || doc.visibility === 'LEADERSHIP';
    if (!visible) throw AppError.notFound('Report not found.');
    return doc;
  }

  async createReport(input: z.infer<typeof reportInput>, user: Actor, req?: Request) {
    this.assertReporter(user);
    this.check(input);
    const doc = await SavedReport.create({ ...input, columns: input.columns.map((c, i) => ({ ...c, key: `c${i + 1}` })), ownerId: new Types.ObjectId(user.id), ownerName: user.name ?? 'User' });
    await recordAudit({ userId: user.id, action: 'SAVED_REPORT_CREATED', module: 'CUSTOM_BUILDER', resource: 'SavedReport', resourceId: String(doc._id), req } as any);
    return doc.toObject();
  }

  async updateReport(id: string, input: z.infer<typeof reportInput>, user: Actor, req?: Request) {
    this.assertReporter(user);
    const doc = await this.own(id, user);
    if (String(doc.ownerId) !== user.id) throw AppError.forbidden('Only the person who made this report can change it.');
    this.check(input);
    doc.set({ ...input, columns: input.columns.map((c, i) => ({ ...c, key: `c${i + 1}` })) });
    await doc.save();
    await recordAudit({ userId: user.id, action: 'SAVED_REPORT_UPDATED', module: 'CUSTOM_BUILDER', resource: 'SavedReport', resourceId: id, req } as any);
    return doc.toObject();
  }

  async removeReport(id: string, user: Actor, req?: Request) {
    this.assertReporter(user);
    const doc = await this.own(id, user);
    if (String(doc.ownerId) !== user.id && user.role !== 'ADMIN') throw AppError.forbidden('Only the person who made this report can delete it.');
    await doc.deleteOne();
    await recordAudit({ userId: user.id, action: 'SAVED_REPORT_DELETED', module: 'CUSTOM_BUILDER', resource: 'SavedReport', resourceId: id, req } as any);
    return { deleted: true };
  }

  /** Runs a saved report within the runner's own reporting scope (a HoD sees only their department) */
  async runReport(id: string, q: z.infer<typeof runQuery>, user: Actor) {
    this.assertReporter(user);
    const rep = await this.own(id, user);
    const scope = await resolveScope(user as never, { departmentId: q.departmentId }, 'GENERAL');
    const faculty = await facultyIn(scope);
    const years = Array.from({ length: rep.years }, (_, i) => yearsBefore(q.academicYear, i)).reverse();
    const columns = rep.columns as Array<ItemSpec & { key: string; label: string }>;
    const data = await loadFor(columns, faculty, years);

    const groups = new Map<string, { label: string; ids: Set<string> }>();
    const deptNames = new Map((await Department.find().select('name code').lean()).map((d) => [String(d._id), `${d.name} (${d.code})`]));
    for (const f of faculty) {
      const k = rep.groupBy === 'DEPARTMENT' ? String(f.departmentId ?? '') : rep.groupBy === 'DESIGNATION' ? (f.designation ?? '') : rep.groupBy === 'FACULTY' ? String(f._id) : 'all';
      const label =
        rep.groupBy === 'DEPARTMENT' ? (deptNames.get(k) ?? 'No department') : rep.groupBy === 'DESIGNATION' ? k || 'No designation' : rep.groupBy === 'FACULTY' ? `${f.name}${f.employeeId ? ` (${f.employeeId})` : ''}` : scope.departmentName;
      const g = groups.get(k) ?? { label, ids: new Set<string>() };
      g.ids.add(String(f._id));
      groups.set(k, g);
    }
    const cell = (c: ItemSpec, ids?: Set<string>) => {
      const f = data.figure(c, undefined, ids);
      return { verified: f.verified, provisional: f.provisional, pending: f.pending, records: f.records };
    };
    const rows = [...groups.values()]
      .sort((x, y) => x.label.localeCompare(y.label))
      .map((g) => ({ label: g.label, faculty: g.ids.size, cells: columns.map((c) => cell(c, g.ids)) }));
    const total = { label: `Total: ${scope.departmentName}`, faculty: faculty.length, cells: columns.map((c) => cell(c)) };
    return {
      report: { _id: rep._id, name: rep.name, description: rep.description, groupBy: rep.groupBy, ownerName: rep.ownerName },
      scope: { departmentId: scope.departmentId, departmentName: scope.departmentName, academicYear: q.academicYear, years },
      columns: columns.map((c) => ({ key: c.key, label: c.label, metric: c.metric, aggregate: c.aggregate, aggregateLabel: AGGREGATE_LABELS[c.aggregate] })),
      rows: rep.groupBy === 'NONE' ? [] : rows,
      total,
      notes: [
        'Verified figures count verified records only; in brackets, with records awaiting verification.',
        'Shared work is counted once in each row and once in the total, so rows can add up to more than the total.',
        'Appraisal marks are never part of custom reports.',
      ],
      generatedAt: new Date().toISOString(),
      generatedBy: user.name,
    };
  }

  async exportReport(id: string, q: z.infer<typeof runQuery>, format: 'csv' | 'xlsx', user: Actor, req?: Request) {
    const r = await this.runReport(id, q, user);
    const header = ['Group', 'Faculty', ...r.columns.flatMap((c) => [`${c.label} (verified)`, `${c.label} (with pending)`])];
    const lines = [...r.rows, r.total].map((row) => [row.label, row.faculty, ...row.cells.flatMap((c) => [c.verified, c.provisional])]);
    const safe = (v: unknown) => {
      const s = String(v ?? '');
      return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    };
    const base = `${r.report.name.replace(/[^\w-]+/g, '-').slice(0, 60)}-${q.academicYear}`;
    await recordAudit({ userId: user.id, action: 'SAVED_REPORT_EXPORTED', module: 'CUSTOM_BUILDER', resource: 'SavedReport', resourceId: id, details: { format, academicYear: q.academicYear, scope: r.scope.departmentName }, req } as any);
    if (format === 'csv') {
      const csv = [header, ...lines, [], ...r.notes.map((n) => [n])].map((row) => row.map((v) => `"${safe(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
      return { body: Buffer.from('﻿' + csv, 'utf8'), type: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Report');
    ws.addRow([r.report.name]).font = { bold: true, size: 13 };
    ws.addRow([`${r.scope.departmentName}, ${r.scope.years.join(', ')}`]);
    ws.addRow([]);
    ws.addRow(header).font = { bold: true };
    for (const l of lines) ws.addRow(l.map((v) => (typeof v === 'number' ? v : safe(v))));
    ws.addRow([]);
    for (const n of r.notes) ws.addRow([n]);
    ws.columns.forEach((c, i) => (c.width = i === 0 ? 40 : 18));
    return { body: Buffer.from(await wb.xlsx.writeBuffer()), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `${base}.xlsx` };
  }

  async options() {
    return { recordTypes: CUSTOM_RECORD_TYPES, recordTypeLabels: RECORD_TYPE_LABELS, fieldTypes: CUSTOM_FIELD_TYPES, groupings: REPORT_GROUPINGS };
  }
}

export const customBuilderService = new CustomBuilderService();
export type { FacultyLite };
