import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { spreadsheetUpload } from '../middleware/upload.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/AppError.js';
import { studentService } from '../services/student.service.js';
import { STUDENT_STATUS } from '../models/Student.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Minimal student master. Admin manages all students; an HOD manages their own department's;
 * Principal and Dean can list them; every signed-in staff member can look a student up by name
 * or register number (identifying fields only) to link them to a record.
 */
const router = Router();
router.use(requireAuth);

const actorOf = (req: Request) => {
  const u = (req as AuthenticatedRequest).user!;
  return { id: u.id, name: u.name, role: u.role };
};
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const status = z.enum(Object.values(STUDENT_STATUS) as [string, ...string[]]);
const studentSchema = z.object({
  registerNumber: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9/_-]+$/, 'Register number may use letters, digits, / _ and - only'),
  name: z.string().trim().min(2).max(120),
  email: z.union([z.literal(''), z.string().trim().email().max(160)]).optional(),
  programId: objectId,
  batch: z.string().trim().regex(/^\d{4}-\d{4}$/, 'Batch must look like 2022-2026'),
  section: z.string().trim().max(10).optional(),
  status: status.optional(),
});
const importMode = z.enum(['CREATE_ONLY', 'UPSERT']).default('CREATE_ONLY');

router.get('/lookup', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    sendSuccess(res, await studentService.lookup(q), 'Matching students.');
  } catch (e) {
    next(e);
  }
});

router.get('/', requireRole(ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN, ROLES.HOD), async (req, res, next) => {
  try {
    const f = z
      .object({
        search: z.string().trim().max(100).optional(),
        programId: objectId.optional(),
        departmentId: objectId.optional(),
        batch: z.string().regex(/^\d{4}-\d{4}$/).optional(),
        status: status.optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(200).default(25),
      })
      .parse(req.query);
    sendSuccess(res, await studentService.list(actorOf(req), f as any), 'Students.');
  } catch (e) {
    next(e);
  }
});

router.get('/import/template', requireRole(ROLES.ADMIN, ROLES.HOD), async (_req, res, next) => {
  try {
    const buf = await studentService.buildTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="student-import-template.xlsx"');
    res.send(buf);
  } catch (e) {
    next(e);
  }
});

for (const [path, commit] of [['/import/preview', false], ['/import/commit', true]] as const) {
  router.post(path, requireRole(ROLES.ADMIN, ROLES.HOD), spreadsheetUpload.single('file'), async (req, res, next) => {
    try {
      if (!req.file) throw AppError.badRequest('Choose an Excel (.xlsx) or .csv file to import.');
      const mode = importMode.parse(req.body?.mode ?? 'CREATE_ONLY');
      const result = await studentService.importFile(req.file, mode, commit, actorOf(req), req);
      sendSuccess(res, result, commit ? `Imported: ${result.summary.create} added, ${result.summary.update} updated.` : 'Import checked; nothing has been saved yet.');
    } catch (e) {
      next(e);
    }
  });
}

router.post('/', requireRole(ROLES.ADMIN, ROLES.HOD), async (req, res, next) => {
  try {
    sendSuccess(res, await studentService.create(studentSchema.parse(req.body) as any, actorOf(req), req), 'Student added.', 201);
  } catch (e) {
    next(e);
  }
});

router.put('/:id', requireRole(ROLES.ADMIN, ROLES.HOD), async (req, res, next) => {
  try {
    sendSuccess(res, await studentService.update(String(req.params.id), studentSchema.partial().parse(req.body) as any, actorOf(req), req), 'Student saved.');
  } catch (e) {
    next(e);
  }
});

router.delete('/:id', requireRole(ROLES.ADMIN, ROLES.HOD), async (req, res, next) => {
  try {
    await studentService.remove(String(req.params.id), actorOf(req), req);
    sendSuccess(res, null, 'Student removed.');
  } catch (e) {
    next(e);
  }
});

export default router;
