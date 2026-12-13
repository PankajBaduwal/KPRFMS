import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import { ActivityForm, ActivityEntry, ACTIVITY_FORM_CATEGORIES, type IActivityForm, type IActivityFormField } from '../models/ActivityForm.js';
import { CUSTOM_FIELD_TYPES } from '../models/Governance.js';
import { Faculty } from '../models/Faculty.js';
import { User } from '../models/User.js';
import { DocumentRecord } from '../models/Document.js';
import { RECORD_WORKFLOW, type RecordWorkflowStatus, type IReviewEvent } from '../models/dossierWorkflow.js';
import { ROLES } from '../permissions/roles.js';
import { recordAudit } from '../audit/auditLogger.js';
import { AppError } from '../utils/AppError.js';
import { computeAcademicYearForDate } from '../utils/academicYear.js';
import { cleanValue } from './custom-builder.service.js';
import { rolePermissionService } from './role-permission.service.js';
import { notificationService } from './notification.service.js';

/**
 * Activity forms designed by the institution (addendum 5.1, A12). The Principal, Dean or an
 * administrator designs a form; faculty fill it in; the department HOD, Dean or Principal verifies
 * each entry exactly as for any other record (never the owner, never an admin by role alone).
 * Verified and pending entries feed appraisal rules and saved reports through the
 * CUSTOM_ACTIVITIES metric.
 */

type Actor = { id: string; name?: string; role: string; departmentId?: string };
const DESIGNERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const LEADERS: string[] = [ROLES.HOD, ROLES.DEAN, ROLES.PRINCIPAL, ROLES.ADMIN];
const RECORD_TYPE = 'CUSTOM_ACTIVITY';
const MAX_FIELDS = 40;

const objectId = z.string().regex(/^[a-f0-9]{24}$/, 'Invalid reference');
const fieldKey = z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use lower-case letters, digits and underscores, starting with a letter');

const formFieldInput = z
  .object({
    key: fieldKey.optional(),
    label: z.string().trim().min(2).max(120),
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    required: z.boolean().default(false),
    help: z.string().trim().max(300).optional(),
    active: z.boolean().default(true),
    order: z.number().int().min(0).max(999).optional(),
  })
  .refine((f) => !['SELECT', 'MULTI_SELECT'].includes(f.type) || f.options.length >= 2, { message: 'A choice field needs at least two options', path: ['options'] });

export const formInput = z.object({
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().max(1000).optional(),
  category: z.enum(ACTIVITY_FORM_CATEGORIES).default('OTHER'),
  evidenceRequired: z.boolean().default(true),
  amountFieldKey: fieldKey.optional().or(z.literal('').transform(() => undefined)),
  hoursFieldKey: fieldKey.optional().or(z.literal('').transform(() => undefined)),
  fields: z.array(formFieldInput).max(MAX_FIELDS),
});

export const entryInput = z.object({
  formId: objectId,
  title: z.string().trim().min(3).max(300),
  date: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date'),
  values: z.record(z.string(), z.unknown()).default({}),
  documentIds: z.array(objectId).max(20).optional(),
  submit: z.boolean().optional(),
});
// No defaults here: a field left out of an update stays as it was
export const entryUpdateInput = z.object({
  title: z.string().trim().min(3).max(300).optional(),
  date: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Enter a valid date').optional(),
  values: z.record(z.string(), z.unknown()).optional(),
  documentIds: z.array(objectId).max(20).optional(),
});

export const reviewInput = z.object({
  action: z.enum(['VERIFY', 'RETURN', 'REJECT']),
  comment: z.string().trim().max(2000).optional(),
});

export const entryQuery = z.object({
  scope: z.enum(['mine', 'team']).default('mine'),
  formId: objectId.optional(),
  status: z.enum(Object.values(RECORD_WORKFLOW) as [string, ...string[]]).optional(),
  academicYear: z.string().regex(/^\d{4}-\d{4}$/).optional(),
  departmentId: objectId.optional(),
});

const keyOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40) || 'field';

const event = (user: Actor, action: IReviewEvent['action'], from: string | undefined, to: string, comment?: string) => ({
  action,
  from,
  to,
  by: new Types.ObjectId(user.id),
  byName: user.name ?? '',
  role: user.role,
  comment,
  at: new Date(),
});

/** Gives every field a unique key and an order, and checks the counting fields */
function normaliseFields(input: z.infer<typeof formInput>): IActivityFormField[] {
  const used = new Set<string>();
  const fields = input.fields.map((f, i) => {
    let key = f.key ?? keyOf(f.label);
    if (key.length < 2) key = `field_${i + 1}`;
    if (f.key && used.has(key)) throw AppError.badRequest(`Two fields use the key "${key}".`);
    let k = key;
    for (let n = 2; used.has(k); n++) k = `${key.slice(0, 36)}_${n}`;
    used.add(k);
    return { key: k, label: f.label, type: f.type, options: f.type === 'SELECT' || f.type === 'MULTI_SELECT' ? [...new Set(f.options)] : [], required: f.required, help: f.help, active: f.active, order: f.order ?? i };
  });
  for (const [what, k] of [
    ['amount', input.amountFieldKey],
    ['hours', input.hoursFieldKey],
  ] as const) {
    if (!k) continue;
    const f = fields.find((x) => x.key === k);
    if (!f || f.type !== 'NUMBER') throw AppError.badRequest(`The ${what} must come from a number field on this form.`);
    if (!f.active) throw AppError.badRequest(`The ${what} field is switched off.`);
  }
  return fields;
}

/** A published form keeps its fields so older entries still read: off, yes; removed or retyped, no */
function checkPublishedChange(before: IActivityForm, next: IActivityFormField[]) {
  for (const old of before.fields) {
    const now = next.find((f) => f.key === old.key);
    if (!now) throw AppError.conflict(`"${old.label}" is in use on a published form: switch it off instead of removing it.`);
    if (now.type !== old.type) throw AppError.conflict(`"${old.label}" cannot change type once the form is published.`);
    const dropped = old.options.filter((o) => !now.options.includes(o));
    if (dropped.length) throw AppError.conflict(`"${old.label}" cannot lose options once published (${dropped.join(', ')}).`);
  }
}

async function ownFaculty(user: Actor) {
  const f = await Faculty.findOne({ userId: user.id }).select('_id name departmentId userId').lean();
  if (!f) throw AppError.notFound('Your faculty profile was not found.');
  if (!f.departmentId) throw AppError.badRequest('Your profile is not linked to a department.');
  return f;
}

/** Evidence must be the owner's own vault documents */
async function checkDocuments(ids: string[] | undefined, ownerUserId: string): Promise<Types.ObjectId[]> {
  if (!ids?.length) return [];
  const valid = [...new Set(ids)].map((i) => new Types.ObjectId(i));
  const owned = await DocumentRecord.countDocuments({ _id: { $in: valid }, ownerId: new Types.ObjectId(ownerUserId), isArchived: { $ne: true } });
  if (owned !== valid.length) throw AppError.forbidden('Evidence must be documents you uploaded.');
  return valid;
}

/** Checks values against the form's switched-on fields; values of switched-off fields are kept as they were */
function cleanValues(form: IActivityForm, raw: Record<string, unknown>, previous: Record<string, unknown> = {}) {
  const active = form.fields.filter((f) => f.active);
  const unknown = Object.keys(raw).filter((k) => !active.some((f) => f.key === k));
  if (unknown.length) throw AppError.badRequest(`This form has no field ${unknown.map((k) => `"${k}"`).join(', ')}.`);
  const out: Record<string, unknown> = {};
  for (const f of form.fields) if (!f.active && previous[f.key] !== undefined) out[f.key] = previous[f.key];
  const errors: string[] = [];
  for (const f of active) {
    const r = cleanValue(f, raw[f.key]);
    if (!r.ok) errors.push(r.error);
    else if (r.value !== undefined) out[f.key] = r.value;
  }
  if (errors.length) throw AppError.badRequest(errors.join(' '));
  return out;
}

function missingRequired(form: IActivityForm, values: Record<string, unknown>) {
  return form.fields.filter((f) => f.active && f.required && (values[f.key] === undefined || values[f.key] === null || values[f.key] === '')).map((f) => f.label);
}

function canOversee(user: Actor, departmentId: unknown) {
  if ([ROLES.DEAN, ROLES.PRINCIPAL, ROLES.ADMIN].includes(user.role as never)) return true;
  return user.role === ROLES.HOD && Boolean(user.departmentId) && String(departmentId) === user.departmentId;
}
/** Never the owner; the Dean, the Principal, or the HOD of the entry's department */
function canReview(user: Actor, rec: { userId: unknown; departmentId: unknown }) {
  if (String(rec.userId) === user.id) return false;
  if ([ROLES.DEAN, ROLES.PRINCIPAL].includes(user.role as never)) return true;
  return user.role === ROLES.HOD && Boolean(user.departmentId) && String(rec.departmentId) === user.departmentId;
}

class CustomActivityService {
  private assertDesigner(user: Actor) {
    if (!DESIGNERS.includes(user.role)) throw AppError.forbidden('Only the Principal, Dean or an administrator can design activity forms.');
  }

  private async form(id: string) {
    const f = Types.ObjectId.isValid(id) ? await ActivityForm.findById(id) : null;
    if (!f) throw AppError.notFound('Activity form not found.');
    return f;
  }

  // ───────── forms ─────────

  /** Designers see every form; everyone else the published ones, plus archived ones they have entries in */
  async listForms(user: Actor) {
    const designer = DESIGNERS.includes(user.role);
    let filter: Record<string, unknown> = { status: 'PUBLISHED' };
    if (designer) filter = {};
    else {
      const mine = await ActivityEntry.distinct('formId', { userId: new Types.ObjectId(user.id) });
      if (mine.length) filter = { $or: [{ status: 'PUBLISHED' }, { _id: { $in: mine } }] };
    }
    const forms = await ActivityForm.find(filter).sort({ status: 1, name: 1 }).lean();
    const counts = await ActivityEntry.aggregate([{ $match: { formId: { $in: forms.map((f) => f._id) } } }, { $group: { _id: '$formId', n: { $sum: 1 } } }]);
    const n = new Map(counts.map((c) => [String(c._id), c.n as number]));
    return forms.map((f) => ({ ...f, entryCount: designer ? (n.get(String(f._id)) ?? 0) : undefined }));
  }

  async getForm(id: string, user: Actor) {
    const f = (await this.form(id)).toObject();
    if (f.status !== 'PUBLISHED' && !DESIGNERS.includes(user.role)) {
      const has = await ActivityEntry.exists({ formId: f._id, userId: new Types.ObjectId(user.id) });
      if (!has) throw AppError.notFound('Activity form not found.');
    }
    return f;
  }

  async createForm(input: z.infer<typeof formInput>, user: Actor, req?: Request) {
    this.assertDesigner(user);
    const fields = normaliseFields(input);
    if (await ActivityForm.exists({ name: new RegExp(`^${input.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })) throw AppError.conflict('A form with this name already exists.');
    const doc = await ActivityForm.create({ ...input, fields, status: 'DRAFT', version: 1, createdByName: user.name ?? '' });
    await recordAudit({ userId: user.id, action: 'ACTIVITY_FORM_CREATED', module: 'CUSTOM_BUILDER', resource: 'ActivityForm', resourceId: String(doc._id), newState: doc.toObject(), req } as never);
    return doc.toObject();
  }

  async updateForm(id: string, input: z.infer<typeof formInput>, user: Actor, req?: Request) {
    this.assertDesigner(user);
    const doc = await this.form(id);
    const before = doc.toObject();
    const fields = normaliseFields(input);
    if (doc.status !== 'DRAFT') checkPublishedChange(before, fields);
    if (input.name.toLowerCase() !== before.name.toLowerCase() && (await ActivityForm.exists({ _id: { $ne: doc._id }, name: new RegExp(`^${input.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }))) {
      throw AppError.conflict('A form with this name already exists.');
    }
    doc.set({ ...input, amountFieldKey: input.amountFieldKey, hoursFieldKey: input.hoursFieldKey, fields, updatedByName: user.name });
    // Entries already made keep the version they were made under
    if (doc.status !== 'DRAFT') doc.version = before.version + 1;
    await doc.save();
    if (doc.status !== 'DRAFT' && before.name !== doc.name) await ActivityEntry.updateMany({ formId: doc._id }, { $set: { formName: doc.name } });
    await recordAudit({ userId: user.id, action: 'ACTIVITY_FORM_UPDATED', module: 'CUSTOM_BUILDER', resource: 'ActivityForm', resourceId: id, previousState: before, newState: doc.toObject(), req } as never);
    return doc.toObject();
  }

  async setStatus(id: string, status: 'PUBLISHED' | 'ARCHIVED', user: Actor, req?: Request) {
    this.assertDesigner(user);
    const doc = await this.form(id);
    const from = doc.status;
    if (from === status) return doc.toObject();
    if (status === 'PUBLISHED' && !doc.fields.some((f) => f.active)) throw AppError.badRequest('Add at least one field before publishing.');
    if (status === 'ARCHIVED' && from === 'DRAFT') throw AppError.conflict('A draft form can be deleted; only published forms are archived.');
    doc.status = status;
    if (status === 'PUBLISHED' && !doc.publishedAt) doc.publishedAt = new Date();
    doc.updatedByName = user.name;
    await doc.save();
    await recordAudit({ userId: user.id, action: status === 'PUBLISHED' ? 'ACTIVITY_FORM_PUBLISHED' : 'ACTIVITY_FORM_ARCHIVED', module: 'CUSTOM_BUILDER', resource: 'ActivityForm', resourceId: id, details: { from, to: status, version: doc.version }, req } as never);
    return doc.toObject();
  }

  async removeForm(id: string, user: Actor, req?: Request) {
    this.assertDesigner(user);
    const doc = await this.form(id);
    if (doc.status !== 'DRAFT') throw AppError.conflict('A published form cannot be deleted: archive it, and its entries stay on record.');
    if (await ActivityEntry.exists({ formId: doc._id })) throw AppError.conflict('This form has entries and cannot be deleted.');
    await doc.deleteOne();
    await recordAudit({ userId: user.id, action: 'ACTIVITY_FORM_DELETED', module: 'CUSTOM_BUILDER', resource: 'ActivityForm', resourceId: id, previousState: doc.toObject(), req } as never);
    return { deleted: true };
  }

  // ───────── entries ─────────

  async listEntries(user: Actor, q: z.infer<typeof entryQuery>) {
    const filter: Record<string, unknown> = {};
    if (q.scope === 'team') {
      if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only HODs, Deans, the Principal and admins can view everyone’s entries.');
      // Drafts stay private to their owner until submitted
      filter.status = { $ne: RECORD_WORKFLOW.DRAFT };
      if (user.role === ROLES.HOD) {
        if (!user.departmentId) throw AppError.forbidden('Your account is not linked to a department.');
        filter.departmentId = new Types.ObjectId(user.departmentId);
      } else if (q.departmentId) filter.departmentId = new Types.ObjectId(q.departmentId);
    } else filter.userId = new Types.ObjectId(user.id);
    if (q.status) filter.status = q.status === RECORD_WORKFLOW.DRAFT && q.scope === 'team' ? { $in: [] } : q.status;
    if (q.formId) filter.formId = new Types.ObjectId(q.formId);
    if (q.academicYear) filter.academicYear = q.academicYear;
    return ActivityEntry.find(filter).sort({ date: -1, createdAt: -1 }).limit(500).lean();
  }

  async getEntry(id: string, user: Actor) {
    const rec = Types.ObjectId.isValid(id) ? await ActivityEntry.findById(id).lean() : null;
    if (!rec || (String(rec.userId) !== user.id && !canOversee(user, rec.departmentId)) || (rec.status === RECORD_WORKFLOW.DRAFT && String(rec.userId) !== user.id)) {
      throw AppError.notFound('Entry not found.');
    }
    const form = await ActivityForm.findById(rec.formId).lean();
    const documents = rec.documentIds?.length ? await DocumentRecord.find({ _id: { $in: rec.documentIds } }).select('title originalFilename mimeType fileSize createdAt').lean() : [];
    return {
      ...rec,
      form,
      documents,
      isOwner: String(rec.userId) === user.id,
      canReview: canReview(user, rec) && [RECORD_WORKFLOW.SUBMITTED, RECORD_WORKFLOW.UNDER_REVIEW].includes(rec.status as never),
    };
  }

  async createEntry(input: z.infer<typeof entryInput>, user: Actor, req?: Request) {
    const form = await this.form(input.formId);
    if (form.status !== 'PUBLISHED') throw AppError.conflict('This form is not open for new entries.');
    const f = await ownFaculty(user);
    const date = new Date(input.date);
    const rec = await ActivityEntry.create({
      formId: form._id,
      formName: form.name,
      formVersion: form.version,
      title: input.title,
      date,
      values: cleanValues(form.toObject(), input.values),
      documentIds: await checkDocuments(input.documentIds, user.id),
      facultyId: f._id,
      userId: new Types.ObjectId(user.id),
      departmentId: f.departmentId,
      facultyName: f.name,
      academicYear: computeAcademicYearForDate(date),
      status: RECORD_WORKFLOW.DRAFT,
      history: [event(user, 'CREATED', undefined, RECORD_WORKFLOW.DRAFT)],
    });
    await recordAudit({ userId: user.id, action: 'ACTIVITY_ENTRY_CREATED', module: 'CUSTOM_BUILDER', resource: RECORD_TYPE, resourceId: String(rec._id), details: { form: form.name, title: rec.title }, req } as never);
    if (input.submit) return this.submitEntry(String(rec._id), user, req);
    return rec.toObject();
  }

  private async ownEntry(id: string, user: Actor) {
    const rec = Types.ObjectId.isValid(id) ? await ActivityEntry.findById(id) : null;
    if (!rec || String(rec.userId) !== user.id) throw AppError.notFound('Entry not found.');
    return rec;
  }

  async updateEntry(id: string, input: z.infer<typeof entryUpdateInput>, user: Actor, req?: Request) {
    const rec = await this.ownEntry(id, user);
    if ([RECORD_WORKFLOW.SUBMITTED, RECORD_WORKFLOW.UNDER_REVIEW].includes(rec.status as never)) throw AppError.conflict('This entry is awaiting review; wait for the decision before editing it.');
    if (rec.status === RECORD_WORKFLOW.REJECTED) throw AppError.conflict('A rejected entry cannot be changed.');
    const form = await this.form(String(rec.formId));
    const from = rec.status as RecordWorkflowStatus;
    // Editing a verified entry keeps the approved version and sends the change for review again
    if (from === RECORD_WORKFLOW.VERIFIED) {
      rec.verifiedSnapshot = { title: rec.title, date: rec.date, values: rec.values, documentIds: rec.documentIds, formVersion: rec.formVersion, verifiedAt: rec.reviewedAt, verifiedBy: rec.reviewedBy };
      rec.status = RECORD_WORKFLOW.SUBMITTED;
    }
    if (input.title !== undefined) rec.title = input.title;
    if (input.date !== undefined) {
      rec.date = new Date(input.date);
      rec.academicYear = computeAcademicYearForDate(rec.date);
    }
    if (input.values !== undefined) {
      rec.values = cleanValues(form.toObject(), input.values, (rec.values ?? {}) as Record<string, unknown>);
      rec.markModified('values');
    }
    const evidenceChanged = input.documentIds !== undefined;
    if (evidenceChanged) rec.documentIds = await checkDocuments(input.documentIds, user.id);
    if (rec.status === RECORD_WORKFLOW.SUBMITTED) {
      const missing = missingRequired(form.toObject(), rec.values as Record<string, unknown>);
      if (missing.length) throw AppError.badRequest(`Fill in ${missing.join(', ')} before this goes for review again.`);
      if (form.evidenceRequired && !rec.documentIds.length) throw AppError.badRequest('Attach evidence before this goes for review again.');
    }
    rec.formVersion = form.version;
    rec.history.push(event(user, evidenceChanged ? 'EVIDENCE_CHANGED' : 'UPDATED', from, rec.status) as never);
    await rec.save();
    await recordAudit({ userId: user.id, action: 'ACTIVITY_ENTRY_UPDATED', module: 'CUSTOM_BUILDER', resource: RECORD_TYPE, resourceId: id, details: { from, to: rec.status, reverification: from === RECORD_WORKFLOW.VERIFIED }, req } as never);
    return rec.toObject();
  }

  async removeEntry(id: string, user: Actor, req?: Request) {
    const rec = await this.ownEntry(id, user);
    if (![RECORD_WORKFLOW.DRAFT, RECORD_WORKFLOW.RETURNED_FOR_CORRECTION].includes(rec.status as never)) throw AppError.conflict('Only drafts and entries returned for correction can be deleted.');
    await rec.deleteOne();
    await recordAudit({ userId: user.id, action: 'ACTIVITY_ENTRY_DELETED', module: 'CUSTOM_BUILDER', resource: RECORD_TYPE, resourceId: id, details: { title: rec.title, form: rec.formName }, req } as never);
    return { deleted: true };
  }

  async submitEntry(id: string, user: Actor, req?: Request) {
    const rec = await this.ownEntry(id, user);
    const from = rec.status as RecordWorkflowStatus;
    if (![RECORD_WORKFLOW.DRAFT, RECORD_WORKFLOW.RETURNED_FOR_CORRECTION].includes(from as never)) throw AppError.conflict(`An entry that is ${from.toLowerCase().replace(/_/g, ' ')} cannot be submitted.`);
    const form = await this.form(String(rec.formId));
    if (form.status === 'DRAFT') throw AppError.conflict('This form is not open.');
    const missing = missingRequired(form.toObject(), (rec.values ?? {}) as Record<string, unknown>);
    if (missing.length) throw AppError.badRequest(`Fill in ${missing.join(', ')} before submitting.`);
    if (form.evidenceRequired && !(rec.documentIds ?? []).length) throw AppError.badRequest('Attach the evidence before submitting.');
    rec.status = RECORD_WORKFLOW.SUBMITTED;
    rec.history.push(event(user, from === RECORD_WORKFLOW.RETURNED_FOR_CORRECTION ? 'RESUBMITTED' : 'SUBMITTED', from, RECORD_WORKFLOW.SUBMITTED) as never);
    await rec.save();
    await recordAudit({ userId: user.id, action: 'ACTIVITY_ENTRY_SUBMITTED', module: 'CUSTOM_BUILDER', resource: RECORD_TYPE, resourceId: id, details: { from, form: rec.formName }, req } as never);
    const hods = await User.find({ role: ROLES.HOD, status: 'ACTIVE', departmentId: rec.departmentId, _id: { $ne: rec.userId } }).select('_id').lean();
    await Promise.all(
      hods.map((h) =>
        notificationService
          .notifyNewSubmission({ recipientId: h._id, senderId: user.id, recordType: RECORD_TYPE, recordTitle: `${rec.formName}: ${rec.title}`, facultyName: rec.facultyName, relatedEntityId: id })
          .catch(() => null)
      )
    );
    return rec.toObject();
  }

  async reviewEntry(id: string, input: z.infer<typeof reviewInput>, user: Actor, req?: Request) {
    const rec = Types.ObjectId.isValid(id) ? await ActivityEntry.findById(id) : null;
    if (!rec || (String(rec.userId) !== user.id && !canOversee(user, rec.departmentId))) throw AppError.notFound('Entry not found.');
    if (!canReview(user, rec)) throw AppError.forbidden(String(rec.userId) === user.id ? 'You cannot review your own entry.' : 'You are not a reviewer for this entry.');
    await rolePermissionService.assert(user as never, 'VERIFY_CUSTOM_ACTIVITIES', 'Your role is not set to verify these entries at this institution.');
    if (![RECORD_WORKFLOW.SUBMITTED, RECORD_WORKFLOW.UNDER_REVIEW].includes(rec.status as never)) throw AppError.conflict('Only submitted entries can be reviewed.');
    const comment = input.comment?.trim();
    if (input.action !== 'VERIFY' && (!comment || comment.length < 5)) throw AppError.badRequest('Give a reason of at least 5 characters.');
    const from = rec.status as RecordWorkflowStatus;
    const to = input.action === 'VERIFY' ? RECORD_WORKFLOW.VERIFIED : input.action === 'RETURN' ? RECORD_WORKFLOW.RETURNED_FOR_CORRECTION : RECORD_WORKFLOW.REJECTED;
    rec.status = to;
    rec.reviewedBy = new Types.ObjectId(user.id);
    rec.reviewedAt = new Date();
    rec.reviewComment = comment || undefined;
    if (to === RECORD_WORKFLOW.VERIFIED) rec.verifiedSnapshot = null;
    rec.history.push(event(user, input.action === 'VERIFY' ? 'VERIFIED' : input.action === 'RETURN' ? 'RETURNED' : 'REJECTED', from, to, comment) as never);
    await rec.save();
    await recordAudit({ userId: user.id, action: 'ACTIVITY_ENTRY_REVIEWED', module: 'CUSTOM_BUILDER', resource: RECORD_TYPE, resourceId: id, details: { decision: input.action, from, to, comment }, req } as never);
    await notificationService
      .notifyApprovalDecision({
        recipientId: rec.userId,
        senderId: user.id,
        reviewerName: user.name ?? '',
        reviewerRole: user.role,
        recordType: RECORD_TYPE,
        recordTitle: `${rec.formName}: ${rec.title}`,
        decision: input.action === 'VERIFY' ? 'APPROVED' : input.action === 'RETURN' ? 'RETURNED' : 'REJECTED',
        remarks: comment,
        relatedEntityId: id,
      } as never)
      .catch(() => null);
    return rec.toObject();
  }

  async options() {
    return { categories: ACTIVITY_FORM_CATEGORIES, fieldTypes: CUSTOM_FIELD_TYPES, maxFields: MAX_FIELDS };
  }
}

export const customActivityService = new CustomActivityService();
