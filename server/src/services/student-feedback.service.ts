import { Types } from 'mongoose';
import type { Request } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  FeedbackPolicy,
  FeedbackScale,
  StudentFeedback,
  FEEDBACK_COMPONENTS,
  FEEDBACK_SOURCES,
  FEEDBACK_TERMS,
  type FeedbackComponent,
  type IFeedbackScale,
  type IStudentFeedback,
} from '../models/StudentFeedback.js';
import { Faculty } from '../models/Faculty.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { PRODUCT_NAME } from '../config/brand.js';
import { cellText, readWorkbook } from './faculty-import.service.js';
import { rolePermissionService } from './role-permission.service.js';
import { delegationService } from './delegation.service.js';
import type { AuthenticatedUser } from '../types/index.js';

const LEADERS: string[] = [ROLES.PRINCIPAL, ROLES.DEAN];
const MAX_IMPORT_ROWS = 5000;
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;
const toPercent = (avg: number, min: number, max: number) => round(((avg - min) / (max - min)) * 100);

const DEFAULT_SCALES = [
  { name: '5-point', min: 1, max: 5 },
  { name: '10-point', min: 1, max: 10 },
  { name: '100-point', min: 0, max: 100 },
];

export const scaleInput = z
  .object({
    name: z.string().trim().min(2).max(80),
    min: z.coerce.number().min(0).max(999),
    max: z.coerce.number().min(1).max(1000),
    description: z.string().trim().max(300).optional(),
  })
  .refine((s) => s.max > s.min, { message: 'The top of the scale must be above the bottom.', path: ['max'] });

export const feedbackInput = z.object({
  facultyId: objectId,
  academicYear: z.string().regex(/^\d{4}-\d{4}$/, 'Academic year looks like 2025-2026'),
  term: z.enum(FEEDBACK_TERMS),
  semesterNumber: z.coerce.number().int().min(1).max(12).optional(),
  courseCode: z.string().trim().max(30).default(''),
  courseName: z.string().trim().max(200).optional(),
  component: z.enum(FEEDBACK_COMPONENTS),
  scaleId: objectId,
  average: z.coerce.number(),
  responseCount: z.coerce.number().int().min(1, 'At least one response is needed'),
  source: z.enum(FEEDBACK_SOURCES).default('MANUAL'),
  sourceRef: z.string().trim().max(200).optional(),
  reportUrl: z.string().trim().max(500).optional(),
  remarks: z.string().trim().max(1000).optional(),
});
export type FeedbackInput = z.infer<typeof feedbackInput>;

export const policyInput = z.object({
  componentWeights: z.object({ THEORY: z.coerce.number().min(0).max(100), LAB: z.coerce.number().min(0).max(100), OVERALL: z.coerce.number().min(0).max(100) }),
  minResponses: z.coerce.number().int().min(0).max(10000),
});

type Actor = AuthenticatedUser;

/** Response-weighted percent per component, combined with the policy's component weights. */
export function combineFeedback(list: IStudentFeedback[], policy: { componentWeights: Partial<Record<FeedbackComponent, number>> }) {
  const weighted = (l: IStudentFeedback[]) => {
    const n = l.reduce((t, r) => t + r.responseCount, 0);
    return n ? { percent: round(l.reduce((t, r) => t + r.percent * r.responseCount, 0) / n), responses: n, scores: l.length } : null;
  };
  const byComp: Partial<Record<FeedbackComponent, ReturnType<typeof weighted>>> = {};
  for (const c of FEEDBACK_COMPONENTS) byComp[c] = weighted(list.filter((r) => r.component === c));
  let wsum = 0;
  let total = 0;
  for (const c of FEEDBACK_COMPONENTS) {
    const w = policy.componentWeights[c] ?? 0;
    if (byComp[c] && w > 0) {
      wsum += w;
      total += byComp[c]!.percent * w;
    }
  }
  return { verifiedPercent: wsum ? round(total / wsum) : null, components: byComp };
}

class StudentFeedbackService {
  // ---------------- Scales ----------------
  /** The three common scales exist in every institution */
  async ensureDefaults() {
    if (await FeedbackScale.exists({ isDefault: true })) return;
    for (const s of DEFAULT_SCALES) await FeedbackScale.updateOne({ name: s.name, departmentId: { $exists: false } }, { $setOnInsert: { ...s, status: 'ACTIVE', isDefault: true } }, { upsert: true });
  }

  async listScales(user: Actor) {
    await this.ensureDefaults();
    const filter: Record<string, unknown> = { status: { $ne: 'RETIRED' } };
    if (user.role === ROLES.HOD && user.departmentId) filter.$or = [{ departmentId: { $exists: false } }, { departmentId: new Types.ObjectId(user.departmentId) }];
    return FeedbackScale.find(filter).populate('departmentId', 'code name').sort({ isDefault: -1, max: 1 }).lean();
  }

  /** The Dean or Principal set a scale for everyone; an HOD proposes one for the department, which they approve */
  async createScale(input: z.infer<typeof scaleInput>, user: Actor, req?: Request) {
    const leader = LEADERS.includes(user.role);
    if (!leader && user.role !== ROLES.HOD) throw AppError.forbidden('Only the HOD, Dean or Principal can set feedback scales.');
    if (await FeedbackScale.exists({ name: new RegExp(`^${input.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), status: { $ne: 'RETIRED' } })) throw new AppError('A scale with this name already exists.', 409, 'DUPLICATE');
    const scale = await FeedbackScale.create({
      ...input,
      status: leader ? 'ACTIVE' : 'PROPOSED',
      departmentId: leader ? undefined : new Types.ObjectId(user.departmentId!),
      proposedBy: new Types.ObjectId(user.id),
      ...(leader ? { approvedBy: new Types.ObjectId(user.id), approvedAt: new Date() } : {}),
    });
    await recordAudit({ userId: user.id, action: 'FEEDBACK_SCALE_CREATED', module: 'FEEDBACK', resource: 'FeedbackScale', resourceId: String(scale._id), details: { name: scale.name, min: scale.min, max: scale.max, status: scale.status }, req });
    return scale.toObject();
  }

  async decideScale(id: string, decision: 'APPROVE' | 'RETIRE', user: Actor, req?: Request) {
    if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only the Dean or Principal can approve or retire a scale.');
    const scale = await FeedbackScale.findById(id);
    if (!scale) throw AppError.notFound('Scale not found.');
    if (decision === 'APPROVE') {
      if (scale.status !== 'PROPOSED') throw AppError.badRequest('Only a proposed scale can be approved.');
      scale.status = 'ACTIVE';
      scale.approvedBy = new Types.ObjectId(user.id);
      scale.approvedAt = new Date();
    } else {
      if (scale.isDefault) throw AppError.badRequest('The standard scales cannot be retired.');
      scale.status = 'RETIRED';
    }
    await scale.save();
    await recordAudit({ userId: user.id, action: decision === 'APPROVE' ? 'FEEDBACK_SCALE_APPROVED' : 'FEEDBACK_SCALE_RETIRED', module: 'FEEDBACK', resource: 'FeedbackScale', resourceId: id, details: { name: scale.name }, req });
    return scale.toObject();
  }

  // ---------------- Policy ----------------
  async getPolicy() {
    const p = await FeedbackPolicy.findOne({ key: 'default' }).lean();
    return p ?? { key: 'default', componentWeights: { THEORY: 1, LAB: 1, OVERALL: 1 }, minResponses: 10 };
  }

  async updatePolicy(input: z.infer<typeof policyInput>, user: Actor, req?: Request) {
    if (!LEADERS.includes(user.role)) throw AppError.forbidden('Only the Dean or Principal can change the feedback weightage.');
    const w = input.componentWeights;
    if (w.THEORY + w.LAB + w.OVERALL <= 0) throw AppError.badRequest('At least one component needs a weight above zero.');
    const before = await this.getPolicy();
    const p = await FeedbackPolicy.findOneAndUpdate({ key: 'default' }, { $set: { ...input, updatedBy: new Types.ObjectId(user.id) } }, { upsert: true, new: true }).lean();
    await recordAudit({ userId: user.id, action: 'FEEDBACK_POLICY_UPDATED', module: 'FEEDBACK', resource: 'FeedbackPolicy', previousState: { componentWeights: before.componentWeights, minResponses: before.minResponses }, newState: input, req });
    return p;
  }

  // ---------------- Who may do what ----------------
  /**
   * May this person enter or approve a score for a faculty member of this department? The Dean
   * and Principal anywhere; the HOD in their own department; someone the HOD delegated feedback
   * verification to, in that department. Nobody approves their own score.
   */
  private async approver(user: Actor, departmentId: string, ownerUserId?: string) {
    if (ownerUserId && ownerUserId === user.id) return false;
    if (LEADERS.includes(user.role)) return true;
    if (user.role === ROLES.HOD) return user.departmentId === departmentId;
    const types = await delegationService.allowedRecordTypes(user.id, departmentId);
    return types.includes('STUDENT_FEEDBACK');
  }

  /** The Administrator may enter or import scores for any department, but they wait for approval */
  private async mayEnter(user: Actor, departmentId: string, ownerUserId: string) {
    if (user.role === ROLES.ADMIN) return true;
    if (ownerUserId === user.id) return false;
    return this.approver(user, departmentId, ownerUserId);
  }

  private async scaleFor(id: string, departmentId: string): Promise<IFeedbackScale> {
    const s = await FeedbackScale.findById(id).lean();
    if (!s || s.status !== 'ACTIVE') throw AppError.badRequest('Choose an active feedback scale.');
    if (s.departmentId && String(s.departmentId) !== departmentId) throw AppError.badRequest('That scale belongs to another department.');
    return s;
  }

  private checkScore(avg: number, s: IFeedbackScale) {
    if (!Number.isFinite(avg) || avg < s.min || avg > s.max) throw AppError.badRequest(`The average must be between ${s.min} and ${s.max} on the ${s.name} scale.`);
  }

  // ---------------- Scores ----------------
  async upsert(input: FeedbackInput, user: Actor, req?: Request, via: 'ENTERED' | 'IMPORTED' = 'ENTERED') {
    const f = await Faculty.findById(input.facultyId).select('name employeeId userId departmentId').lean();
    if (!f) throw AppError.notFound('Faculty member not found.');
    const deptId = String(f.departmentId);
    if (!(await this.mayEnter(user, deptId, String(f.userId)))) throw AppError.forbidden('You cannot record feedback for this faculty member.');
    const scale = await this.scaleFor(input.scaleId, deptId);
    this.checkScore(input.average, scale);
    if (input.component === 'OVERALL' && input.courseCode) throw AppError.badRequest('An overall (semester-level) score is not tied to one course; leave the course code empty.');
    if (input.component !== 'OVERALL' && !input.courseCode) throw AppError.badRequest('Theory and lab scores need the course code.');
    const approve = await this.approver(user, deptId, String(f.userId));
    const me = { at: new Date(), by: new Types.ObjectId(user.id), byName: user.name ?? user.email ?? 'User' };
    const key = { facultyId: f._id, academicYear: input.academicYear, term: input.term, courseCode: input.courseCode.toUpperCase(), component: input.component };
    const existing = await StudentFeedback.findOne(key);
    const data = {
      ...key,
      userId: f.userId,
      facultyName: f.name,
      employeeId: f.employeeId,
      departmentId: f.departmentId,
      semesterNumber: input.semesterNumber,
      courseName: input.courseName,
      scaleId: scale._id,
      scaleName: scale.name,
      scaleMin: scale.min,
      scaleMax: scale.max,
      average: round(input.average, 3),
      percent: toPercent(input.average, scale.min, scale.max),
      responseCount: input.responseCount,
      source: input.source,
      sourceRef: input.sourceRef,
      reportUrl: input.reportUrl,
      remarks: input.remarks,
      enteredBy: new Types.ObjectId(user.id),
      status: approve ? ('APPROVED' as const) : ('PENDING_APPROVAL' as const),
      ...(approve ? { approvedBy: new Types.ObjectId(user.id), approvedAt: new Date() } : { approvedBy: undefined, approvedAt: undefined }),
    };
    let rec;
    if (existing) {
      const changed = existing.average !== data.average || existing.responseCount !== data.responseCount || String(existing.scaleId) !== String(data.scaleId);
      existing.set(data);
      existing.history.push({ ...me, action: via === 'IMPORTED' ? 'IMPORTED' : changed ? 'CHANGED' : 'ENTERED', average: data.average, responses: data.responseCount });
      if (approve) existing.history.push({ ...me, action: 'APPROVED' });
      rec = await existing.save();
    } else {
      const history = [{ ...me, action: via, average: data.average, responses: data.responseCount }, ...(approve ? [{ ...me, action: 'APPROVED' as const }] : [])];
      rec = await StudentFeedback.create({ ...data, history });
    }
    await recordAudit({
      userId: user.id,
      action: existing ? 'STUDENT_FEEDBACK_UPDATED' : 'STUDENT_FEEDBACK_RECORDED',
      module: 'FEEDBACK',
      resource: 'StudentFeedback',
      resourceId: String(rec._id),
      previousState: existing ? { average: existing.get('average'), responseCount: existing.get('responseCount') } : undefined,
      newState: { average: data.average, responseCount: data.responseCount, status: data.status, source: data.source },
      req,
    });
    return rec.toObject();
  }

  async decide(id: string, decision: 'APPROVE' | 'REJECT', comment: string | undefined, user: Actor, req?: Request) {
    const rec = await StudentFeedback.findById(id);
    if (!rec) throw AppError.notFound('Feedback score not found.');
    if (!(await this.approver(user, String(rec.departmentId), String(rec.userId)))) throw AppError.forbidden('You cannot approve feedback for this faculty member.');
    if (rec.status !== 'PENDING_APPROVAL') throw AppError.badRequest('Only a score waiting for approval can be decided.');
    if (decision === 'REJECT' && !comment?.trim()) throw AppError.badRequest('Say why the score is rejected.');
    rec.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    rec.approvedBy = new Types.ObjectId(user.id);
    rec.approvedAt = new Date();
    rec.history.push({ at: new Date(), by: new Types.ObjectId(user.id), byName: user.name ?? 'User', action: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', comment });
    await rec.save();
    await recordAudit({ userId: user.id, action: decision === 'APPROVE' ? 'STUDENT_FEEDBACK_APPROVED' : 'STUDENT_FEEDBACK_REJECTED', module: 'FEEDBACK', resource: 'StudentFeedback', resourceId: id, details: { comment }, req });
    return rec.toObject();
  }

  async remove(id: string, user: Actor, req?: Request) {
    const rec = await StudentFeedback.findById(id);
    if (!rec) throw AppError.notFound('Feedback score not found.');
    const leaderOrHod = await this.approver(user, String(rec.departmentId), String(rec.userId));
    if (!leaderOrHod && !(user.role === ROLES.ADMIN && rec.status !== 'APPROVED')) throw AppError.forbidden('You cannot delete this score.');
    await rec.deleteOne();
    await recordAudit({ userId: user.id, action: 'STUDENT_FEEDBACK_DELETED', module: 'FEEDBACK', resource: 'StudentFeedback', resourceId: id, previousState: { facultyId: String(rec.facultyId), courseCode: rec.courseCode, average: rec.average }, req });
  }

  /** Faculty see their own; the HOD their department; the Dean, Principal and Administrator everyone */
  private async scopeFilter(user: Actor, q: { facultyId?: string; departmentId?: string }) {
    const filter: Record<string, unknown> = {};
    if ([...LEADERS, ROLES.ADMIN].includes(user.role)) {
      if (q.departmentId) filter.departmentId = new Types.ObjectId(q.departmentId);
    } else if (user.role === ROLES.HOD && user.departmentId) {
      filter.departmentId = new Types.ObjectId(user.departmentId);
    } else {
      // A delegate sees the departments they were asked to verify, plus their own scores
      const rows = await delegationService.verifierScope(user.id).catch(() => []);
      const depts = rows.filter((d) => !d.recordTypes.length || d.recordTypes.includes('STUDENT_FEEDBACK')).flatMap((d) => d.departmentIds);
      filter.$or = [{ userId: new Types.ObjectId(user.id) }, ...(depts.length ? [{ departmentId: { $in: depts } }] : [])];
    }
    if (q.facultyId) filter.facultyId = new Types.ObjectId(q.facultyId);
    return filter;
  }

  async list(user: Actor, q: { facultyId?: string; departmentId?: string; academicYear?: string; term?: string; status?: string; component?: string }) {
    const filter = await this.scopeFilter(user, q);
    if (q.academicYear) filter.academicYear = q.academicYear;
    if (q.term) filter.term = q.term;
    if (q.status) filter.status = q.status;
    if (q.component) filter.component = q.component;
    const rows = await StudentFeedback.find(filter).sort({ academicYear: -1, term: 1, facultyName: 1, courseCode: 1 }).limit(2000).lean();
    const canApprove = new Map<string, boolean>();
    for (const r of rows) {
      const k = `${r.departmentId}:${r.userId}`;
      if (!canApprove.has(k)) canApprove.set(k, await this.approver(user, String(r.departmentId), String(r.userId)));
    }
    return rows.map((r) => ({ ...r, canApprove: canApprove.get(`${r.departmentId}:${r.userId}`) && r.status === 'PENDING_APPROVAL' }));
  }

  /**
   * Verified averages: approved scores with enough responses, weighted by responses within a
   * component and then by the policy's component weights. Scores on different scales are
   * combined on their 0–100 equivalent.
   */
  async aggregate(user: Actor, q: { facultyId?: string; departmentId?: string; academicYear?: string; term?: string }) {
    const policy = await this.getPolicy();
    const filter = await this.scopeFilter(user, q);
    if (q.academicYear) filter.academicYear = q.academicYear;
    if (q.term) filter.term = q.term;
    const rows = (await StudentFeedback.find(filter).lean()) as IStudentFeedback[];
    const counted = (r: IStudentFeedback) => r.status === 'APPROVED' && r.responseCount >= policy.minResponses;
    const combine = (list: IStudentFeedback[]) => combineFeedback(list, policy);

    const faculty = new Map<string, IStudentFeedback[]>();
    for (const r of rows) {
      const k = String(r.facultyId);
      if (!faculty.has(k)) faculty.set(k, []);
      faculty.get(k)!.push(r);
    }
    const perFaculty = [...faculty.values()].map((list) => {
      const ok = list.filter(counted);
      const semesters = new Map<string, IStudentFeedback[]>();
      for (const r of ok) {
        const k = `${r.academicYear} ${r.term}`;
        if (!semesters.has(k)) semesters.set(k, []);
        semesters.get(k)!.push(r);
      }
      const courses = new Map<string, IStudentFeedback[]>();
      for (const r of ok.filter((x) => x.courseCode)) {
        const k = `${r.academicYear}|${r.term}|${r.courseCode}`;
        if (!courses.has(k)) courses.set(k, []);
        courses.get(k)!.push(r);
      }
      return {
        facultyId: list[0].facultyId,
        facultyName: list[0].facultyName,
        employeeId: list[0].employeeId,
        departmentId: list[0].departmentId,
        ...combine(ok),
        bySemester: [...semesters.entries()].map(([k, l]) => ({ period: k, ...combine(l) })),
        byCourse: [...courses.values()].map((l) => ({ academicYear: l[0].academicYear, term: l[0].term, courseCode: l[0].courseCode, courseName: l[0].courseName, ...combine(l) })),
        notCounted: {
          pending: list.filter((r) => r.status === 'PENDING_APPROVAL').length,
          rejected: list.filter((r) => r.status === 'REJECTED').length,
          tooFewResponses: list.filter((r) => r.status === 'APPROVED' && r.responseCount < policy.minResponses).length,
        },
      };
    });
    perFaculty.sort((a, b) => (b.verifiedPercent ?? -1) - (a.verifiedPercent ?? -1));
    return { policy, faculty: perFaculty, overall: combine(rows.filter(counted)) };
  }

  // ---------------- Import ----------------
  async buildTemplate() {
    await this.ensureDefaults();
    const scales = await FeedbackScale.find({ status: 'ACTIVE' }).select('name min max').lean();
    const wb = new ExcelJS.Workbook();
    wb.creator = PRODUCT_NAME;
    const sh = wb.addWorksheet('Feedback');
    sh.columns = IMPORT_COLUMNS.map((c) => ({ header: c.header + (c.required ? ' *' : ''), key: c.key, width: c.width }));
    sh.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sh.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B345F' } };
    sh.addRow({ employeeId: 'EMP001', academicYear: '2025-2026', term: 'ODD', semesterNumber: 5, courseCode: 'CS3501', courseName: 'Compiler Design', component: 'THEORY', scale: '5-point', average: 4.32, responses: 58, sourceRef: 'ERP export 12-Dec' });
    sh.getRow(2).font = { italic: true, color: { argb: 'FF888888' } };
    sh.views = [{ state: 'frozen', ySplit: 1 }];
    const help = wb.addWorksheet('Instructions');
    help.columns = [{ width: 22 }, { width: 90 }];
    [
      ['How to use', 'One aggregate score per row. Delete the grey example row first. Do not include individual student responses.'],
      ['Component', 'THEORY, LAB or OVERALL. OVERALL is a semester-level score: leave Course Code empty.'],
      ['Term', 'ODD, EVEN or SUMMER.'],
      ['Scale', `One of: ${scales.map((s) => `${s.name} (${s.min}–${s.max})`).join(', ')}`],
      ['Average', 'The average score on that scale, e.g. 4.32 on the 5-point scale.'],
      ['Responses', 'How many students responded.'],
      ['Same row twice', 'A score for the same faculty member, year, term, course and component replaces the earlier one.'],
    ].forEach((r) => help.addRow(r));
    help.getColumn(1).font = { bold: true };
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Checks every row; with commit=true also saves the valid ones. Nothing is saved when commit=false. */
  async importFile(file: { buffer: Buffer; originalname: string }, source: 'EXCEL' | 'ERP', commit: boolean, user: Actor, req?: Request) {
    await rolePermissionService.assert(user, 'IMPORT_FEEDBACK', 'Your role is not set to import student feedback at this institution.');
    await this.ensureDefaults();
    const sheet = await readWorkbook(file.buffer, file.originalname);
    const rows = parseRows(sheet);
    const faculty = await Faculty.find({ employeeId: { $in: rows.map((r) => r.employeeId.trim()) } }).select('employeeId name userId departmentId').lean();
    const byEmp = new Map(faculty.map((f) => [f.employeeId.toUpperCase(), f]));
    const scales = await FeedbackScale.find({ status: 'ACTIVE' }).lean();
    const scaleBy = (txt: string) => {
      const t = txt.trim().toLowerCase();
      return scales.find((s) => s.name.toLowerCase() === t) ?? (/^\d+(\.\d+)?$/.test(t) ? scales.find((s) => s.max === Number(t) && s.isDefault) : undefined);
    };
    const seen = new Set<string>();
    const results = [] as Array<{ row: number; employeeId: string; facultyName?: string; courseCode: string; component: string; action: 'SAVE' | 'ERROR'; status?: string; errors: string[]; input?: FeedbackInput }>;
    for (const r of rows) {
      const errors: string[] = [];
      const f = byEmp.get(r.employeeId.trim().toUpperCase());
      if (!f) errors.push(`No faculty member with employee ID "${r.employeeId}".`);
      else if (!(await this.mayEnter(user, String(f.departmentId), String(f.userId)))) errors.push('You cannot record feedback for this faculty member.');
      const term = r.term.trim().toUpperCase();
      if (!(FEEDBACK_TERMS as readonly string[]).includes(term)) errors.push(`Term "${r.term}" must be ODD, EVEN or SUMMER.`);
      if (!/^\d{4}-\d{4}$/.test(r.academicYear.trim())) errors.push(`Academic year "${r.academicYear}" should look like 2025-2026.`);
      const component = r.component.trim().toUpperCase();
      if (!(FEEDBACK_COMPONENTS as readonly string[]).includes(component)) errors.push(`Component "${r.component}" must be THEORY, LAB or OVERALL.`);
      const courseCode = r.courseCode.trim().toUpperCase();
      if (component === 'OVERALL' && courseCode) errors.push('An OVERALL score has no course code.');
      if (component !== 'OVERALL' && !courseCode) errors.push('Theory and lab scores need the course code.');
      const scale = scaleBy(r.scale);
      if (!scale) errors.push(`Scale "${r.scale}" is not an active scale.`);
      else if (scale.departmentId && f && String(scale.departmentId) !== String(f.departmentId)) errors.push('That scale belongs to another department.');
      const average = Number(r.average);
      if (!r.average.trim() || !Number.isFinite(average)) errors.push('Average is missing or not a number.');
      else if (scale && (average < scale.min || average > scale.max)) errors.push(`Average ${average} is outside ${scale.min}–${scale.max}.`);
      const responses = Number(r.responses);
      if (!Number.isInteger(responses) || responses < 1) errors.push('Responses must be a whole number of at least 1.');
      const sem = r.semesterNumber.trim() ? Number(r.semesterNumber) : undefined;
      if (sem !== undefined && (!Number.isInteger(sem) || sem < 1 || sem > 12)) errors.push('Semester must be 1 to 12.');
      const key = `${r.employeeId.trim().toUpperCase()}|${r.academicYear.trim()}|${term}|${courseCode}|${component}`;
      if (seen.has(key)) errors.push('The same score appears more than once in the file.');
      seen.add(key);
      const approve = f && !errors.length ? await this.approver(user, String(f.departmentId), String(f.userId)) : false;
      results.push({
        row: r.row,
        employeeId: r.employeeId,
        facultyName: f?.name,
        courseCode,
        component,
        action: errors.length ? 'ERROR' : 'SAVE',
        status: errors.length ? undefined : approve ? 'APPROVED' : 'PENDING_APPROVAL',
        errors,
        input: errors.length
          ? undefined
          : { facultyId: String(f!._id), academicYear: r.academicYear.trim(), term: term as FeedbackInput['term'], semesterNumber: sem, courseCode, courseName: r.courseName.trim() || undefined, component: component as FeedbackComponent, scaleId: String(scale!._id), average, responseCount: responses, source, sourceRef: r.sourceRef.trim() || file.originalname },
      });
    }
    const summary = { total: results.length, valid: results.filter((x) => x.action === 'SAVE').length, errors: results.filter((x) => x.action === 'ERROR').length, approvedOnSave: results.filter((x) => x.status === 'APPROVED').length };
    if (commit) {
      for (const x of results) if (x.input) await this.upsert(x.input, user, req, 'IMPORTED');
      await recordAudit({ userId: user.id, action: 'STUDENT_FEEDBACK_IMPORTED', module: 'FEEDBACK', resource: 'StudentFeedback', details: { file: file.originalname, source, ...summary }, req });
    }
    return { committed: commit, summary, rows: results.map(({ input: _i, ...rest }) => rest) };
  }
}

const IMPORT_COLUMNS = [
  { key: 'employeeId', header: 'Employee ID', aliases: ['Emp ID', 'Employee Code', 'Faculty ID', 'Staff ID'], required: true, width: 14 },
  { key: 'academicYear', header: 'Academic Year', aliases: ['Year', 'AY'], required: true, width: 14 },
  { key: 'term', header: 'Term', aliases: ['Semester Type', 'Odd/Even'], required: true, width: 9 },
  { key: 'semesterNumber', header: 'Semester', aliases: ['Sem', 'Semester Number'], required: false, width: 9 },
  { key: 'courseCode', header: 'Course Code', aliases: ['Subject Code', 'Code'], required: false, width: 13 },
  { key: 'courseName', header: 'Course Name', aliases: ['Subject Name', 'Course', 'Subject'], required: false, width: 28 },
  { key: 'component', header: 'Component', aliases: ['Type', 'Theory/Lab'], required: true, width: 11 },
  { key: 'scale', header: 'Scale', aliases: ['Rating Scale', 'Out Of'], required: true, width: 11 },
  { key: 'average', header: 'Average', aliases: ['Average Score', 'Score', 'Rating', 'Mean'], required: true, width: 10 },
  { key: 'responses', header: 'Responses', aliases: ['Response Count', 'No of Responses', 'Respondents', 'Count'], required: true, width: 11 },
  { key: 'sourceRef', header: 'Source Reference', aliases: ['Source', 'Reference', 'Remarks'], required: false, width: 22 },
] as const;
type ImportKey = (typeof IMPORT_COLUMNS)[number]['key'];
const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

function parseRows(sheet: ExcelJS.Worksheet) {
  const index = new Map<ImportKey, number>();
  sheet.getRow(1).eachCell((cell, col) => {
    const h = norm(cellText(cell.value));
    const match = IMPORT_COLUMNS.find((c) => [c.header, ...c.aliases].some((x) => norm(x) === h));
    if (match && !index.has(match.key)) index.set(match.key, col);
  });
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !index.has(c.key)).map((c) => c.header);
  if (missing.length) throw AppError.badRequest(`Missing column(s): ${missing.join(', ')}. Download the template to see the expected layout.`);
  const out: Array<Record<ImportKey, string> & { row: number }> = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const entry = Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, index.has(c.key) ? cellText(row.getCell(index.get(c.key)!).value) : ''])) as Record<ImportKey, string>;
    if (!entry.employeeId && !entry.average && !entry.courseCode) return;
    out.push({ ...entry, row: n });
  });
  if (!out.length) throw AppError.badRequest('No rows found below the header row.');
  if (out.length > MAX_IMPORT_ROWS) throw AppError.badRequest(`Too many rows (${out.length}). Split the file into batches of ${MAX_IMPORT_ROWS}.`);
  return out;
}

export const studentFeedbackService = new StudentFeedbackService();
