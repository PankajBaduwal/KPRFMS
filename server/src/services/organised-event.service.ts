import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { OrganisedEvent, EVENT_EXPENSE_HEADS, EVENT_STATUSES, TEAM_ROLES, type IOrganisedEvent } from '../models/OrganisedEvent.js';
import { AcademicActivity, ACTIVITY_LEVELS, ACTIVITY_MODES, ACTIVITY_STATUS, ACTIVITY_TYPES, type ActivityType, type ParticipationRole } from '../models/AcademicActivity.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { computeAcademicYearForDate } from '../utils/academicYear.js';
import { notifySubmitted } from './workflow-notify.js';
import type { AuthenticatedUser } from '../types/index.js';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const url = z.string().trim().max(500);
const optUrl = url.optional().or(z.literal('').transform(() => undefined));
const day = z.coerce.date();
const money = z.coerce.number().min(0, 'Amounts cannot be negative').max(1e10);
const count = z.coerce.number().int().min(0).max(1_000_000);
const EDITABLE = ['DRAFT', 'RETURNED_FOR_CORRECTION'];

export const eventInput = z.object({
  title: z.string().trim().min(3).max(300),
  eventType: z.enum(Object.values(ACTIVITY_TYPES) as [ActivityType, ...ActivityType[]]),
  level: z.enum(ACTIVITY_LEVELS),
  mode: z.enum(Object.values(ACTIVITY_MODES) as [string, ...string[]]).default(ACTIVITY_MODES.OFFLINE),
  startDate: day,
  endDate: day,
  hours: z.coerce.number().min(0).max(2000).optional().nullable(),
  venue: z.string().trim().max(200).optional(),
  theme: z.string().trim().max(300).optional(),
  description: z.string().trim().max(4000).optional(),
  coOrganisingDepartmentIds: z.array(objectId).max(20).default([]),
  approval: z.object({ reference: z.string().trim().max(120).optional(), approvedOn: day.optional(), documentUrl: optUrl }).default({}),
  brochureUrl: optUrl,
  organisingTeam: z.array(z.object({ facultyId: objectId, role: z.enum(TEAM_ROLES).default('MEMBER') })).max(60).default([]),
  resourcePersons: z
    .array(
      z.object({
        kind: z.enum(['FACULTY', 'EXTERNAL']),
        facultyId: objectId.optional(),
        name: z.string().trim().max(150).optional(),
        designation: z.string().trim().max(150).optional(),
        affiliation: z.string().trim().max(200).optional(),
        topic: z.string().trim().max(300).optional(),
        sessionDate: day.optional(),
      })
    )
    .max(60)
    .default([]),
  participantFacultyIds: z.array(objectId).max(500).default([]),
  participation: z.object({ registered: count.optional(), attended: count.optional(), internalFaculty: count.optional(), students: count.optional(), external: count.optional() }).default({}),
  attendanceUrl: optUrl,
  photoUrls: z.array(url.min(1)).max(40).default([]),
  sponsorships: z.array(z.object({ sponsor: z.string().trim().min(2).max(200), amount: money, reference: z.string().trim().max(120).optional() })).max(30).default([]),
  registrationIncome: money.default(0),
  expenditure: z.array(z.object({ head: z.enum(EVENT_EXPENSE_HEADS), amount: money, note: z.string().trim().max(200).optional() })).max(100).default([]),
  feedback: z.object({ responses: count.optional(), averageScore: z.coerce.number().min(0).optional(), scaleMax: z.coerce.number().min(1).max(1000).optional(), reportUrl: optUrl }).default({}),
  finalReportUrl: optUrl,
  outcomes: z.string().trim().max(3000).optional(),
  eventStatus: z.enum(EVENT_STATUSES).default('PLANNED'),
});
const eventPartial = eventInput.partial();
/** An update changes only what the request sent: defaults (empty lists, zero) are not filled in */
export const eventUpdate = {
  parse(body: Record<string, unknown>) {
    const parsed = eventPartial.parse(body) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter(([k]) => Object.prototype.hasOwnProperty.call(body, k))) as z.infer<typeof eventPartial>;
  },
};
export type EventInput = z.infer<typeof eventInput>;

const sum = (xs: number[]) => Math.round(xs.reduce((t, x) => t + x, 0) * 100) / 100;
const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const fmtDate = (d?: Date | string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const inr = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const ROLE_PRIORITY: ParticipationRole[] = ['ORGANISED', 'RESOURCE_PERSON', 'PRESENTED', 'ATTENDED'];
const ROLE_TEXT: Record<ParticipationRole, string> = { ORGANISED: 'Organiser', RESOURCE_PERSON: 'Resource person', PRESENTED: 'Presenter', ATTENDED: 'Participant' };
const normTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The rules a record must keep whatever its state */
function checkConsistency(e: Partial<EventInput> & { startDate: Date; endDate: Date }) {
  const now = Date.now();
  if (e.endDate < e.startDate) throw AppError.badRequest('The end date is before the start date.');
  if (e.eventStatus === 'COMPLETED' && e.endDate.getTime() > now + 86_400_000) throw AppError.badRequest('An event cannot be marked completed before it ends.');
  const p = e.participation ?? {};
  if (p.registered != null && p.attended != null && p.attended > p.registered) throw AppError.badRequest('More people attended than registered.');
  const parts = [p.internalFaculty, p.students, p.external].filter((x): x is number => x != null);
  if (p.attended != null && parts.length === 3 && sum(parts) !== p.attended) throw AppError.badRequest(`Faculty, students and external participants add up to ${sum(parts)}, not the ${p.attended} who attended.`);
  const f = e.feedback ?? {};
  if (f.averageScore != null && f.scaleMax != null && f.averageScore > f.scaleMax) throw AppError.badRequest('The feedback average is higher than the top of its scale.');
  if (f.averageScore != null && f.scaleMax == null) throw AppError.badRequest('Give the feedback scale (e.g. out of 5) with the average.');
  if (e.approval?.approvedOn && e.approval.approvedOn.getTime() > now) throw AppError.badRequest('The approval date cannot be in the future.');
}

async function resolveFaculty(ids: string[]) {
  const rows = await Faculty.find({ _id: { $in: ids } }).select('name departmentId userId employeeId').lean();
  if (rows.length !== new Set(ids).size) throw AppError.badRequest('One of the faculty members was not found.');
  return new Map(rows.map((f) => [String(f._id), f]));
}

class OrganisedEventService {
  private async me(user: AuthenticatedUser) {
    const f = await Faculty.findOne({ userId: user.id }).select('_id name departmentId').lean();
    return f as { _id: Types.ObjectId; name: string; departmentId: Types.ObjectId } | null;
  }

  /** Coordinator (and co-coordinators) keep the record; HOD of the organising department and leadership review it */
  private async access(e: IOrganisedEvent, user: AuthenticatedUser) {
    const me = await this.me(user);
    const coordinator = String(e.userId) === user.id || (!!me && e.organisingTeam.some((t) => String(t.facultyId) === String(me._id) && ['COORDINATOR', 'CO_COORDINATOR'].includes(t.role)));
    const involved =
      coordinator ||
      (!!me &&
        (e.organisingTeam.some((t) => String(t.facultyId) === String(me._id)) ||
          e.resourcePersons.some((r) => String(r.facultyId) === String(me._id)) ||
          e.participantFaculty.some((p) => String(p.facultyId) === String(me._id))));
    const depts = [String(e.departmentId), ...e.coOrganisingDepartmentIds.map(String)];
    const reviewer = LEADERS.includes(user.role) || (user.role === ROLES.HOD && !!user.departmentId && depts.includes(user.departmentId));
    return { coordinator, involved, reviewer, canView: involved || reviewer || e.verificationStatus === 'VERIFIED' };
  }

  /** People lists from ids: names and departments come from the faculty records */
  private async people(input: Partial<EventInput>, coordinatorFacultyId: Types.ObjectId) {
    const ids = [
      ...(input.organisingTeam ?? []).map((t) => t.facultyId),
      ...(input.resourcePersons ?? []).filter((r) => r.kind === 'FACULTY').map((r) => r.facultyId!),
      ...(input.participantFacultyIds ?? []),
      String(coordinatorFacultyId),
    ];
    for (const r of input.resourcePersons ?? []) {
      if (r.kind === 'FACULTY' && !r.facultyId) throw AppError.badRequest('Choose the faculty member for each internal resource person.');
      if (r.kind === 'EXTERNAL' && !r.name?.trim()) throw AppError.badRequest('Give the name of each external resource person.');
    }
    const by = await resolveFaculty([...new Set(ids)]);
    const out: Partial<IOrganisedEvent> = {};
    if (input.organisingTeam) {
      const seen = new Set<string>();
      out.organisingTeam = input.organisingTeam.map((t) => {
        if (seen.has(t.facultyId)) throw AppError.badRequest('The same person is listed twice in the organising team.');
        seen.add(t.facultyId);
        const f = by.get(t.facultyId)!;
        return { facultyId: f._id as Types.ObjectId, name: f.name, departmentId: f.departmentId as Types.ObjectId, role: t.role };
      });
    }
    if (input.resourcePersons)
      out.resourcePersons = input.resourcePersons.map((r) => {
        if (r.kind === 'FACULTY') {
          const f = by.get(r.facultyId!)!;
          return { kind: 'FACULTY', facultyId: f._id as Types.ObjectId, name: f.name, designation: r.designation, affiliation: r.affiliation, topic: r.topic, sessionDate: r.sessionDate };
        }
        return { kind: 'EXTERNAL', name: r.name!.trim(), designation: r.designation, affiliation: r.affiliation, topic: r.topic, sessionDate: r.sessionDate };
      });
    if (input.participantFacultyIds) {
      const team = new Set((out.organisingTeam ?? []).map((t) => String(t.facultyId)));
      const dup = input.participantFacultyIds.find((pid) => team.has(pid));
      if (dup) throw AppError.badRequest(`${by.get(dup)!.name} is in the organising team, so is not also listed as a participant.`);
      out.participantFaculty = [...new Set(input.participantFacultyIds)].map((pid) => {
        const f = by.get(pid)!;
        return { facultyId: f._id as Types.ObjectId, name: f.name, departmentId: f.departmentId as Types.ObjectId };
      });
    }
    return out;
  }

  async create(input: EventInput, user: AuthenticatedUser, req?: Request) {
    const me = await this.me(user);
    if (!me) throw AppError.badRequest('Events are recorded by a faculty coordinator.');
    checkConsistency(input);
    for (const d of input.coOrganisingDepartmentIds) if (!(await Department.exists({ _id: d }))) throw AppError.badRequest('A co-organising department was not found.');
    // The coordinator is always on the organising team
    const team = input.organisingTeam.some((t) => t.facultyId === String(me._id)) ? input.organisingTeam : [{ facultyId: String(me._id), role: 'COORDINATOR' as const }, ...input.organisingTeam];
    const people = await this.people({ ...input, organisingTeam: team }, me._id);
    const { participantFacultyIds: _p, organisingTeam: _t, resourcePersons: _r, ...rest } = input;
    const e = await OrganisedEvent.create({
      ...rest,
      ...people,
      hours: input.hours ?? undefined,
      coOrganisingDepartmentIds: input.coOrganisingDepartmentIds.map((d) => new Types.ObjectId(d)),
      academicYear: computeAcademicYearForDate(input.startDate),
      departmentId: me.departmentId,
      userId: new Types.ObjectId(user.id),
      facultyId: me._id,
      coordinatorName: me.name,
      verificationStatus: 'DRAFT',
    });
    await recordAudit({ userId: user.id, action: 'ORGANISED_EVENT_CREATED', module: 'ACTIVITIES', resource: 'OrganisedEvent', resourceId: String(e._id), details: { title: e.title, eventType: e.eventType }, req });
    return this.present(e.toObject(), user);
  }

  async update(id: string, input: z.infer<typeof eventPartial>, user: AuthenticatedUser, req?: Request) {
    const e = await OrganisedEvent.findById(id);
    if (!e) throw AppError.notFound('Event not found.');
    const acc = await this.access(e, user);
    if (!acc.coordinator && !acc.reviewer) throw AppError.forbidden('Only the event coordinators or a reviewer can edit this event.');
    if (!acc.reviewer && !EDITABLE.includes(e.verificationStatus)) throw AppError.badRequest('This event is submitted or verified. It can be edited when returned for correction.');
    const merged = { ...e.toObject(), ...input } as EventInput & { startDate: Date; endDate: Date };
    checkConsistency(merged);
    if (input.organisingTeam && !input.organisingTeam.some((t) => t.facultyId === String(e.facultyId))) throw AppError.badRequest('The coordinator who keeps the record stays on the organising team.');
    const people = await this.people(
      { organisingTeam: input.organisingTeam, resourcePersons: input.resourcePersons, participantFacultyIds: input.participantFacultyIds ?? (input.organisingTeam ? e.participantFaculty.map((p) => String(p.facultyId)) : undefined) },
      e.facultyId
    );
    const { participantFacultyIds: _p, organisingTeam: _t, resourcePersons: _r, coOrganisingDepartmentIds, hours, ...rest } = input;
    e.set(rest);
    Object.assign(e, people);
    if (hours !== undefined) e.hours = hours ?? undefined;
    if (coOrganisingDepartmentIds) e.coOrganisingDepartmentIds = coOrganisingDepartmentIds.map((d) => new Types.ObjectId(d));
    if (input.startDate) e.academicYear = computeAcademicYearForDate(input.startDate);
    await e.save();
    // A reviewer correcting a verified event keeps the participants' profiles in step
    if (e.verificationStatus === 'VERIFIED') await this.syncProfiles(e.toObject());
    await recordAudit({ userId: user.id, action: 'ORGANISED_EVENT_UPDATED', module: 'ACTIVITIES', resource: 'OrganisedEvent', resourceId: id, details: { fields: Object.keys(input) }, req });
    return this.present(e.toObject(), user);
  }

  async submit(id: string, user: AuthenticatedUser, req?: Request) {
    const e = await OrganisedEvent.findById(id);
    if (!e) throw AppError.notFound('Event not found.');
    const acc = await this.access(e, user);
    if (!acc.coordinator) throw AppError.forbidden('Only the event coordinators can submit it.');
    if (!EDITABLE.includes(e.verificationStatus)) throw AppError.badRequest('This event has already been submitted.');
    const missing: string[] = [];
    if (e.eventStatus !== 'COMPLETED') missing.push('mark the event completed');
    if (!e.finalReportUrl) missing.push('attach the final report');
    if (e.participation?.attended == null) missing.push('record how many attended');
    if (!e.attendanceUrl && e.photoUrls.length === 0) missing.push('attach the attendance sheet or photographs');
    if (missing.length) throw AppError.badRequest(`Before submitting, ${missing.join(', ')}.`);
    const resubmitted = e.verificationStatus === 'RETURNED_FOR_CORRECTION';
    e.verificationStatus = 'SUBMITTED';
    e.submittedAt = new Date();
    await e.save();
    await recordAudit({ userId: user.id, action: 'ORGANISED_EVENT_SUBMITTED', module: 'ACTIVITIES', resource: 'OrganisedEvent', resourceId: id, req });
    await notifySubmitted({ recordType: 'ORGANISED_EVENT', recordId: id, title: e.title, ownerUserId: String(e.userId), ownerName: e.coordinatorName, departmentId: e.departmentId, resubmitted });
    return this.present(e.toObject(), user);
  }

  /**
   * One verified profile entry per faculty member who took part, with every role they held. An
   * entry the faculty member had already made for the same event (same title and start date) is
   * taken over rather than duplicated. People no longer on the event lose its entry.
   */
  async syncProfiles(e: IOrganisedEvent) {
    const roles = new Map<string, Set<ParticipationRole>>();
    const add = (fid: unknown, r: ParticipationRole) => {
      const k = String(fid);
      if (!roles.has(k)) roles.set(k, new Set());
      roles.get(k)!.add(r);
    };
    e.organisingTeam.forEach((t) => add(t.facultyId, 'ORGANISED'));
    e.resourcePersons.filter((r) => r.facultyId).forEach((r) => add(r.facultyId, 'RESOURCE_PERSON'));
    e.participantFaculty.forEach((p) => add(p.facultyId, 'ATTENDED'));

    const faculty = await Faculty.find({ _id: { $in: [...roles.keys()] } }).select('name employeeId userId departmentId').lean();
    const keep: Types.ObjectId[] = [];
    for (const f of faculty) {
      const held = [...roles.get(String(f._id))!].sort((a, b) => ROLE_PRIORITY.indexOf(a) - ROLE_PRIORITY.indexOf(b));
      const talk = e.resourcePersons.find((r) => String(r.facultyId) === String(f._id));
      const data = {
        facultyId: f._id,
        userId: f.userId,
        departmentId: f.departmentId,
        facultyName: f.name,
        facultyEmployeeId: f.employeeId,
        activityType: e.eventType,
        title: e.title,
        organizer: `${e.coordinatorName} (event coordinator)`,
        academicYear: e.academicYear,
        status: ACTIVITY_STATUS.VERIFIED,
        startDate: e.startDate,
        endDate: e.endDate,
        hours: e.hours,
        location: e.venue,
        mode: e.mode,
        level: e.level,
        participationRole: held[0],
        eventRoles: held,
        participationType: held.map((r) => ROLE_TEXT[r]).join(', '),
        topic: talk?.topic,
        reportUrl: e.finalReportUrl,
        eventId: e._id,
        source: 'EVENT' as const,
        reviewedBy: e.verifiedBy,
        reviewedAt: e.verifiedAt,
      };
      let entry = await AcademicActivity.findOne({ eventId: e._id, facultyId: f._id });
      if (!entry) {
        // Their own entry for the same event: take it over, keeping their certificate
        const sameDay = { $gte: new Date(new Date(e.startDate).setHours(0, 0, 0, 0)), $lte: new Date(new Date(e.startDate).setHours(23, 59, 59, 999)) };
        const candidates = await AcademicActivity.find({ facultyId: f._id, eventId: { $exists: false }, $or: [{ startDate: sameDay }, { date: sameDay }] });
        entry = candidates.find((c) => normTitle(c.title) === normTitle(e.title)) ?? null;
      }
      if (entry) {
        entry.set(data);
        await entry.save();
      } else entry = await AcademicActivity.create(data as unknown as Record<string, unknown>);
      keep.push(entry._id as Types.ObjectId);
    }
    await AcademicActivity.deleteMany({ eventId: e._id, source: 'EVENT', _id: { $nin: keep } });
    await OrganisedEvent.updateOne({ _id: e._id }, { $set: { profilesSyncedAt: new Date() } });
    return keep.length;
  }

  /** Called by the approval queue after it has checked the reviewer */
  async afterDecision(id: unknown) {
    const e = await OrganisedEvent.findById(id).lean();
    if (!e) return;
    if (e.verificationStatus === 'VERIFIED') await this.syncProfiles(e as IOrganisedEvent);
    // A rejected event leaves no entries behind; its coordinators' own records are untouched
    else if (e.verificationStatus === 'REJECTED') await AcademicActivity.deleteMany({ eventId: e._id, source: 'EVENT' });
  }

  async remove(id: string, user: AuthenticatedUser, req?: Request) {
    const e = await OrganisedEvent.findById(id);
    if (!e) throw AppError.notFound('Event not found.');
    const draft = EDITABLE.includes(e.verificationStatus);
    if (!(String(e.userId) === user.id && draft) && user.role !== ROLES.ADMIN) throw AppError.forbidden('Only a draft can be deleted by its coordinator; verified events only by the Administrator.');
    await AcademicActivity.deleteMany({ eventId: e._id, source: 'EVENT' });
    await AcademicActivity.updateMany({ eventId: e._id }, { $unset: { eventId: 1 } });
    await e.deleteOne();
    await recordAudit({ userId: user.id, action: 'ORGANISED_EVENT_DELETED', module: 'ACTIVITIES', resource: 'OrganisedEvent', resourceId: id, details: { title: e.title }, req });
  }

  private finance(e: IOrganisedEvent) {
    const sponsorship = sum(e.sponsorships.map((s) => s.amount));
    const income = sum([sponsorship, e.registrationIncome ?? 0]);
    const spent = sum(e.expenditure.map((x) => x.amount));
    return { sponsorship, income, spent, balance: sum([income, -spent]) };
  }

  private async present(e: IOrganisedEvent, user: AuthenticatedUser) {
    const acc = await this.access(e, user);
    return {
      ...e,
      finance: this.finance(e),
      access: { canEdit: (acc.coordinator && EDITABLE.includes(e.verificationStatus)) || acc.reviewer, canSubmit: acc.coordinator && EDITABLE.includes(e.verificationStatus), coordinator: acc.coordinator, reviewer: acc.reviewer },
    };
  }

  async get(id: string, user: AuthenticatedUser) {
    const e = await OrganisedEvent.findById(id).populate('departmentId', 'name code').populate('coOrganisingDepartmentIds', 'name code').lean();
    if (!e) throw AppError.notFound('Event not found.');
    const plain = { ...e, departmentId: (e.departmentId as unknown as { _id: Types.ObjectId })?._id ?? e.departmentId, coOrganisingDepartmentIds: (e.coOrganisingDepartmentIds as unknown as Array<{ _id: Types.ObjectId }>).map((d) => d._id ?? d) } as IOrganisedEvent;
    const acc = await this.access(plain, user);
    if (!acc.canView) throw AppError.forbidden('You cannot view this event.');
    return { ...(await this.present(plain, user)), department: e.departmentId, coOrganisingDepartments: e.coOrganisingDepartmentIds };
  }

  async list(f: { scope?: 'mine' | 'department' | 'all'; status?: string; eventType?: string; academicYear?: string; search?: string }, user: AuthenticatedUser) {
    const me = await this.me(user);
    const filter: Record<string, unknown> = {};
    const mineOnly = f.scope === 'mine' || (!LEADERS.includes(user.role) && user.role !== ROLES.HOD);
    if (mineOnly) {
      const ors: Record<string, unknown>[] = [{ userId: new Types.ObjectId(user.id) }];
      if (me) ors.push({ 'organisingTeam.facultyId': me._id }, { 'resourcePersons.facultyId': me._id }, { 'participantFaculty.facultyId': me._id });
      filter.$or = ors;
    } else if (user.role === ROLES.HOD && user.departmentId) {
      const d = new Types.ObjectId(user.departmentId);
      filter.$or = [{ departmentId: d }, { coOrganisingDepartmentIds: d }];
      filter.verificationStatus = { $ne: 'DRAFT' };
    } else filter.verificationStatus = { $ne: 'DRAFT' };
    if (f.status) filter.verificationStatus = f.status;
    if (f.eventType) filter.eventType = f.eventType;
    if (f.academicYear) filter.academicYear = f.academicYear;
    if (f.search) filter.title = new RegExp(f.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const rows = await OrganisedEvent.find(filter).populate('departmentId', 'code').sort({ startDate: -1 }).limit(300).lean();
    return rows.map((e) => ({
      _id: e._id,
      title: e.title,
      eventType: e.eventType,
      level: e.level,
      mode: e.mode,
      startDate: e.startDate,
      endDate: e.endDate,
      department: e.departmentId,
      coordinatorName: e.coordinatorName,
      eventStatus: e.eventStatus,
      verificationStatus: e.verificationStatus,
      attended: e.participation?.attended,
      resourcePersons: e.resourcePersons.length,
      teamSize: e.organisingTeam.length,
      mine: String(e.userId) === user.id,
    }));
  }

  /** Verified events counted once each (not once per participant), by type, level and role */
  async summary(f: { academicYear?: string; departmentId?: string }, user: AuthenticatedUser) {
    let departmentId = f.departmentId;
    if (user.role === ROLES.HOD) departmentId = user.departmentId;
    else if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only reviewers can see the events summary.');
    const ev: Record<string, unknown> = { verificationStatus: 'VERIFIED' };
    const act: Record<string, unknown> = { status: ACTIVITY_STATUS.VERIFIED };
    if (f.academicYear) ev.academicYear = act.academicYear = f.academicYear;
    if (departmentId) {
      const d = new Types.ObjectId(departmentId);
      ev.$or = [{ departmentId: d }, { coOrganisingDepartmentIds: d }];
      act.departmentId = d;
    }
    const events = await OrganisedEvent.find(ev).select('eventType level participation').lean();
    const byType: Record<string, number> = {};
    const byLevel: Record<string, number> = {};
    for (const e of events) {
      byType[e.eventType] = (byType[e.eventType] ?? 0) + 1;
      byLevel[e.level] = (byLevel[e.level] ?? 0) + 1;
    }
    const roleRows = await AcademicActivity.aggregate<{ _id: string; entries: number; faculty: string[] }>([
      { $match: act },
      { $group: { _id: { $ifNull: ['$participationRole', 'ATTENDED'] }, entries: { $sum: 1 }, faculty: { $addToSet: '$facultyId' } } },
    ]);
    return {
      organised: { events: events.length, byType, byLevel, participants: sum(events.map((e) => e.participation?.attended ?? 0)) },
      facultyParticipation: Object.fromEntries(roleRows.map((r) => [r._id, { entries: r.entries, faculty: r.faculty.length }])),
      note: 'An organised event is counted once however many faculty took part; each faculty member’s role is counted in their own profile.',
    };
  }

  /** A printable completion report built from the event record */
  async report(id: string, user: AuthenticatedUser) {
    const data = await this.get(id, user);
    const e = data as unknown as IOrganisedEvent & { finance: ReturnType<OrganisedEventService['finance']>; department?: { name?: string; code?: string } };
    const fin = e.finance;
    const rows = (pairs: Array<[string, unknown]>) => pairs.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
    const list = (items: string[]) => (items.length ? `<ul>${items.join('')}</ul>` : '<p class="muted">None recorded.</p>');
    const link = (u?: string, label = 'Open') => (u && /^(https?:\/\/|\/)/i.test(u) ? `<a href="${esc(u)}">${esc(label)}</a>` : u ? esc(u) : '—');
    const p = e.participation ?? {};
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Event completion report – ${esc(e.title)}</title>
<style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#1b1b1b;font-size:14px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px;border-bottom:1px solid #ccc;padding-bottom:4px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid #eee;vertical-align:top}th{width:34%;color:#555;font-weight:600}.muted{color:#777}.status{display:inline-block;padding:2px 8px;border-radius:10px;background:${e.verificationStatus === 'VERIFIED' ? '#dff3e4' : '#fff3cd'};font-size:12px}@media print{a{color:inherit}}</style></head><body>
<h1>${esc(e.title)}</h1>
<div class="muted">Event completion report · generated ${esc(fmtDate(new Date()))} · <span class="status">${esc(e.verificationStatus === 'VERIFIED' ? 'Verified' : 'Not yet verified')}</span></div>
<h2>Event</h2><table>${rows([
      ['Type', String(e.eventType).replace(/_/g, ' ')],
      ['Level', String(e.level).toLowerCase()],
      ['Mode', e.mode],
      ['Dates', `${fmtDate(e.startDate)} – ${fmtDate(e.endDate)}`],
      ['Contact hours', e.hours],
      ['Venue', e.venue],
      ['Theme', e.theme],
      ['Organised by', e.department?.name ?? e.department?.code],
      ['Coordinator', e.coordinatorName],
      ['Approval', [e.approval?.reference, e.approval?.approvedOn ? fmtDate(e.approval.approvedOn) : ''].filter(Boolean).join(', ')],
    ])}</table>
${e.description ? `<p>${esc(e.description)}</p>` : ''}
<h2>Organising team</h2>${list(e.organisingTeam.map((t) => `<li>${esc(t.name)} — ${esc(String(t.role).replace(/_/g, ' ').toLowerCase())}</li>`))}
<h2>Resource persons</h2>${list(e.resourcePersons.map((r) => `<li>${esc(r.name)}${r.designation ? `, ${esc(r.designation)}` : ''}${r.affiliation ? `, ${esc(r.affiliation)}` : ''}${r.topic ? ` — <em>${esc(r.topic)}</em>` : ''}${r.sessionDate ? ` (${esc(fmtDate(r.sessionDate))})` : ''}</li>`))}
<h2>Participation</h2><table>${rows([
      ['Registered', p.registered],
      ['Attended', p.attended],
      ['Our faculty', p.internalFaculty],
      ['Students', p.students],
      ['External participants', p.external],
    ])}</table>
${e.participantFaculty.length ? `<p class="muted">Faculty participants: ${esc(e.participantFaculty.map((x) => x.name).join(', '))}</p>` : ''}
<h2>Feedback</h2><table>${rows([
      ['Responses', e.feedback?.responses],
      ['Average', e.feedback?.averageScore != null ? `${e.feedback.averageScore} / ${e.feedback.scaleMax}` : undefined],
    ])}</table>
<h2>Finance (event only)</h2><table>${rows([
      ['Sponsorship', inr(fin.sponsorship)],
      ['Registration income', inr(e.registrationIncome ?? 0)],
      ['Expenditure', inr(fin.spent)],
      ['Balance', inr(fin.balance)],
    ])}</table>
${e.sponsorships.length ? list(e.sponsorships.map((s) => `<li>${esc(s.sponsor)}: ${esc(inr(s.amount))}</li>`)) : ''}
${e.outcomes ? `<h2>Outcomes</h2><p>${esc(e.outcomes)}</p>` : ''}
<h2>Evidence</h2><table>${[
      ['Brochure', link(e.brochureUrl)],
      ['Approval order', link(e.approval?.documentUrl)],
      ['Attendance sheet', link(e.attendanceUrl)],
      ['Feedback report', link(e.feedback?.reportUrl)],
      ['Final report', link(e.finalReportUrl)],
    ].map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
${e.photoUrls.length ? `<h2>Photographs</h2>${list(e.photoUrls.map((u, n) => `<li>${link(u, `Photo ${n + 1}`)}</li>`))}` : ''}
</body></html>`;
    return html;
  }
}
export const organisedEventService = new OrganisedEventService();
