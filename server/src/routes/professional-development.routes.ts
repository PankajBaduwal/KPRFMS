import { Router, type Request, type Response, type NextFunction } from 'express';
import { customBuilderService } from '../services/custom-builder.service.js';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { spreadsheetUpload } from '../middleware/upload.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/AppError.js';
import { organisedEventService, eventInput, eventUpdate } from '../services/organised-event.service.js';
import { studentFeedbackService, feedbackInput, scaleInput, policyInput } from '../services/student-feedback.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Phase 4: professional development and teaching inputs.
 *   /organised-events   shared record of an event the institution organised
 *   /student-feedback   aggregate student feedback scores, scales, weightage and import
 * Committee service lives with the other dossier records under /dossier/committees.
 */
const user = (req: Request) => (req as AuthenticatedRequest).user!;
const id = (v: unknown) => z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id').parse(String(v));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
type Handler = (req: Request, res: Response) => Promise<[unknown, string, number?] | void>;
const h = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await fn(req, res);
    if (out) sendSuccess(res, out[0], out[1], out[2]);
  } catch (e) {
    next(e);
  }
};

// ---------------- Organised events ----------------
export const organisedEventRoutes = Router();
organisedEventRoutes.use(requireAuth);
organisedEventRoutes.get('/', h(async (req) => [await organisedEventService.list({ scope: str(req.query.scope) as never, status: str(req.query.status), eventType: str(req.query.eventType), academicYear: str(req.query.academicYear), search: str(req.query.search) }, user(req)), 'Events']));
organisedEventRoutes.get('/summary', h(async (req) => [await organisedEventService.summary({ academicYear: str(req.query.academicYear), departmentId: str(req.query.departmentId) }, user(req)), 'Events summary']));
organisedEventRoutes.post('/', h(async (req) => [await organisedEventService.create(eventInput.parse(req.body ?? {}), user(req), req), 'Event saved', 201]));
organisedEventRoutes.get('/:id', h(async (req) => [await organisedEventService.get(id(req.params.id), user(req)), 'Event']));
organisedEventRoutes.get(
  '/:id/report',
  h(async (req, res) => {
    const html = await organisedEventService.report(id(req.params.id), user(req));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // The report is built from escaped record text; nothing in it should run
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src * data:");
    res.send(html);
  })
);
organisedEventRoutes.put('/:id', h(async (req) => [await organisedEventService.update(id(req.params.id), eventUpdate.parse(req.body ?? {}), user(req), req), 'Event updated']));
organisedEventRoutes.post('/:id/submit', h(async (req) => {
  await customBuilderService.assertRequiredFilled('ORGANISED_EVENT', id(req.params.id));
  return [await organisedEventService.submit(id(req.params.id), user(req), req), 'Submitted for verification'];
}));
organisedEventRoutes.delete('/:id', h(async (req) => [await organisedEventService.remove(id(req.params.id), user(req), req), 'Event deleted']));

// ---------------- Student feedback ----------------
export const studentFeedbackRoutes = Router();
studentFeedbackRoutes.use(requireAuth);
const managers = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN, ROLES.HOD];

studentFeedbackRoutes.get('/scales', h(async (req) => [await studentFeedbackService.listScales(user(req)), 'Scales']));
studentFeedbackRoutes.post('/scales', requireRole(ROLES.PRINCIPAL, ROLES.DEAN, ROLES.HOD), h(async (req) => [await studentFeedbackService.createScale(scaleInput.parse(req.body ?? {}), user(req), req), 'Scale saved', 201]));
studentFeedbackRoutes.post('/scales/:id/decision', requireRole(ROLES.PRINCIPAL, ROLES.DEAN), h(async (req) => [await studentFeedbackService.decideScale(id(req.params.id), z.enum(['APPROVE', 'RETIRE']).parse(req.body?.decision), user(req), req), 'Scale updated']));
studentFeedbackRoutes.get('/policy', h(async () => [await studentFeedbackService.getPolicy(), 'Feedback weightage']));
studentFeedbackRoutes.put('/policy', requireRole(ROLES.PRINCIPAL, ROLES.DEAN), h(async (req) => [await studentFeedbackService.updatePolicy(policyInput.parse(req.body ?? {}), user(req), req), 'Weightage saved']));

studentFeedbackRoutes.get('/import/template', requireRole(...managers), h(async (_req, res) => {
  const buf = await studentFeedbackService.buildTemplate();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="student-feedback-template.xlsx"');
  res.send(buf);
}));
for (const [path, commit] of [['/import/preview', false], ['/import/commit', true]] as const) {
  studentFeedbackRoutes.post(path, requireRole(...managers), spreadsheetUpload.single('file'), h(async (req) => {
    if (!req.file) throw AppError.badRequest('Choose an Excel (.xlsx) or .csv file to import.');
    const source = z.enum(['EXCEL', 'ERP']).parse(req.body?.source ?? 'EXCEL');
    const out = await studentFeedbackService.importFile(req.file, source, commit, user(req), req);
    return [out, commit ? `Imported ${out.summary.valid} score(s).` : 'Import checked; nothing has been saved yet.'];
  }));
}

studentFeedbackRoutes.get('/summary', h(async (req) => [await studentFeedbackService.aggregate(user(req), { facultyId: str(req.query.facultyId), departmentId: str(req.query.departmentId), academicYear: str(req.query.academicYear), term: str(req.query.term) }), 'Verified feedback']));
studentFeedbackRoutes.get('/', h(async (req) => [await studentFeedbackService.list(user(req), { facultyId: str(req.query.facultyId), departmentId: str(req.query.departmentId), academicYear: str(req.query.academicYear), term: str(req.query.term), status: str(req.query.status), component: str(req.query.component) }), 'Feedback scores']));
studentFeedbackRoutes.post('/', h(async (req) => [await studentFeedbackService.upsert(feedbackInput.parse(req.body ?? {}), user(req), req), 'Feedback saved', 201]));
studentFeedbackRoutes.post('/:id/decision', h(async (req) => {
  const body = z.object({ decision: z.enum(['APPROVE', 'REJECT']), comment: z.string().trim().max(1000).optional() }).parse(req.body ?? {});
  return [await studentFeedbackService.decide(id(req.params.id), body.decision, body.comment, user(req), req), body.decision === 'APPROVE' ? 'Approved' : 'Rejected'];
}));
studentFeedbackRoutes.delete('/:id', h(async (req) => [await studentFeedbackService.remove(id(req.params.id), user(req), req), 'Deleted']));
