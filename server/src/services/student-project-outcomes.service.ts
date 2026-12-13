import { Types } from 'mongoose';
import type { Request } from 'express';
import { z } from 'zod';
import { StudentProject, STUDENT_PROJECT_CATEGORIES } from '../models/StudentProject.js';
import { Student } from '../models/Student.js';
import { Faculty } from '../models/Faculty.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import type { AuthenticatedUser } from '../types/index.js';

const LEADERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const day = z.coerce.date();
const optUrl = z.string().trim().max(500).optional().or(z.literal('').transform(() => undefined));
const LEVELS = ['DEPARTMENT', 'INSTITUTION', 'STATE', 'NATIONAL', 'INTERNATIONAL'] as const;

/**
 * Research and project mentoring of a student project: the team (linked to the student master),
 * objectives, progress meetings, assessment, report and evidence, expos and awards. Ordinary
 * mentoring sessions stay in Student Mentoring; publications, patents and prototypes that came out
 * of the project are linked through research links.
 */
export const studentProjectOutcomesInput = z.object({
  category: z.enum(STUDENT_PROJECT_CATEGORIES).optional(),
  objectives: z.string().trim().max(3000).optional(),
  endDate: day.nullable().optional(),
  studentIds: z.array(objectId).max(20).optional(),
  progressMeetings: z
    .array(
      z.object({
        date: day,
        mode: z.enum(['IN_PERSON', 'ONLINE']).optional(),
        notes: z.string().trim().min(3, 'Write a short note for each meeting.').max(2000),
        attendees: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
        nextSteps: z.string().trim().max(1000).optional(),
      })
    )
    .max(100)
    .optional(),
  assessment: z
    .object({ outcome: z.string().trim().max(1000).optional(), grade: z.string().trim().max(20).optional(), score: z.coerce.number().min(0).max(100).optional(), assessedOn: day.optional() })
    .optional(),
  reportUrl: optUrl,
  evidenceUrls: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  expos: z.array(z.object({ event: z.string().trim().min(2).max(200), date: day, level: z.enum(LEVELS).optional(), result: z.string().trim().max(200).optional() })).max(30).optional(),
  awards: z.array(z.object({ title: z.string().trim().min(2).max(200), awardedBy: z.string().trim().min(2).max(200), date: day, evidenceUrl: optUrl })).max(30).optional(),
});

class StudentProjectOutcomesService {
  private async access(p: { guideUserId: unknown; coGuideFacultyId?: unknown; departmentId: unknown }, user: AuthenticatedUser) {
    const me = await Faculty.findOne({ userId: user.id }).select('_id').lean();
    const guide = String(p.guideUserId) === user.id || (!!me && !!p.coGuideFacultyId && String(p.coGuideFacultyId) === String(me._id));
    const reviewer = LEADERS.includes(user.role) || (user.role === ROLES.HOD && String(p.departmentId) === user.departmentId);
    return { guide, reviewer };
  }

  async update(id: string, input: z.infer<typeof studentProjectOutcomesInput>, user: AuthenticatedUser, req?: Request) {
    const p = await StudentProject.findById(id);
    if (!p) throw AppError.notFound('Student project not found.');
    const acc = await this.access(p, user);
    if (!acc.guide && !acc.reviewer) throw AppError.forbidden('Only the guide, co-guide, HOD or leadership can update this project.');
    const now = Date.now();
    const future = (d?: Date | null) => !!d && d.getTime() > now;
    if (input.progressMeetings?.some((m) => future(m.date))) throw AppError.badRequest('Progress meetings are recorded after they happen (a date is in the future).');
    if (input.expos?.some((e) => future(e.date)) || input.awards?.some((a) => future(a.date))) throw AppError.badRequest('Expo and award dates cannot be in the future.');
    if (input.endDate && input.endDate < p.startDate) throw AppError.badRequest('The end date is before the start date.');
    if (future(input.assessment?.assessedOn)) throw AppError.badRequest('The assessment date cannot be in the future.');

    if (input.studentIds) {
      if (new Set(input.studentIds).size !== input.studentIds.length) throw AppError.badRequest('The same student is listed twice.');
      const students = await Student.find({ _id: { $in: input.studentIds } }).select('name registerNumber programCode').lean();
      if (students.length !== input.studentIds.length) throw AppError.badRequest('One of the students was not found in the student list.');
      const by = new Map(students.map((s) => [String(s._id), s]));
      p.students = input.studentIds.map((sid) => {
        const s = by.get(sid)!;
        return { studentId: s._id as Types.ObjectId, registerNumber: s.registerNumber, name: s.name, programCode: s.programCode };
      });
      // Keep the older name and register-number lists in step
      if (p.students.length > 0) {
        p.teamMembers = p.students.map((s) => s.name);
        p.registerNumbers = p.students.map((s) => s.registerNumber);
      }
    }
    const { studentIds: _s, ...rest } = input;
    Object.assign(p, rest);
    await p.save();
    await recordAudit({ userId: user.id, action: 'STUDENT_PROJECT_OUTCOMES_UPDATED', module: 'STUDENT_PROJECTS', resource: 'StudentProject', resourceId: id, details: { fields: Object.keys(input) }, req });
    return p.toObject();
  }

  /** Link the team to the student master by register number (for projects recorded before the master existed) */
  async linkStudents(id: string, user: AuthenticatedUser, req?: Request) {
    const p = await StudentProject.findById(id);
    if (!p) throw AppError.notFound('Student project not found.');
    const acc = await this.access(p, user);
    if (!acc.guide && !acc.reviewer) throw AppError.forbidden('Only the guide, co-guide, HOD or leadership can update this project.');
    const regs = (p.registerNumbers ?? []).map((r) => r.trim()).filter(Boolean);
    const found = await Student.find({ registerNumber: { $in: regs } }).select('name registerNumber programCode').lean();
    const by = new Map(found.map((s) => [s.registerNumber.toUpperCase(), s]));
    const linked = regs.map((r) => by.get(r.toUpperCase())).filter(Boolean) as typeof found;
    p.students = linked.map((s) => ({ studentId: s._id as Types.ObjectId, registerNumber: s.registerNumber, name: s.name, programCode: s.programCode }));
    await p.save();
    await recordAudit({ userId: user.id, action: 'STUDENT_PROJECT_STUDENTS_LINKED', module: 'STUDENT_PROJECTS', resource: 'StudentProject', resourceId: id, details: { linked: linked.length, of: regs.length }, req });
    return { linked: linked.length, unmatched: regs.filter((r) => !by.has(r.toUpperCase())), students: p.students };
  }
}

export const studentProjectOutcomesService = new StudentProjectOutcomesService();
