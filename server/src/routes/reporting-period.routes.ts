import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { reportingPeriodService } from '../services/reporting-period.service.js';
import { PERIOD_SCHEMES, PERIOD_TYPES } from '../models/ReportingPeriod.js';
import type { AuthenticatedRequest } from '../types/index.js';

/** Reporting periods: everyone signed in can read them; only the Administrator configures them. */
const router = Router();
router.use(requireAuth);

const actorId = (req: Request) => (req as AuthenticatedRequest).user!.id;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in the form YYYY-MM-DD');
const periodType = z.enum(Object.values(PERIOD_TYPES) as [string, ...string[]]);
const scheme = z.enum(Object.values(PERIOD_SCHEMES) as [string, ...string[]]);

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  type: periodType,
  scheme: scheme.optional(),
  academicYear: z.string().regex(/^\d{4}-\d{4}$/).optional(),
  startDate: day,
  endDate: day,
  reportDueDate: day.nullable().optional(),
  note: z.string().trim().max(300).optional(),
});
const updateSchema = createSchema.pick({ name: true, startDate: true, endDate: true, reportDueDate: true, note: true }).partial();
const generateSchema = z
  .object({
    scheme,
    academicYear: z.string().regex(/^\d{4}-\d{4}$/).optional(),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    types: z.array(periodType).min(1),
    reportDueDays: z.coerce.number().int().min(0).max(120).optional(),
  })
  .refine((v) => (v.scheme === 'ACADEMIC' ? !!v.academicYear : !!v.year), { message: 'Choose the year to generate periods for.' });

router.get('/', async (req, res, next) => {
  try {
    const f = z
      .object({ type: periodType.optional(), academicYear: z.string().optional(), year: z.coerce.number().int().optional(), status: z.enum(['OPEN', 'CLOSED']).optional() })
      .parse(req.query);
    sendSuccess(res, await reportingPeriodService.list(f as any), 'Reporting periods.');
  } catch (e) {
    next(e);
  }
});

router.get('/current', async (req, res, next) => {
  try {
    const type = periodType.optional().parse(req.query.type);
    sendSuccess(res, await reportingPeriodService.current(type as any), 'Periods in progress today.');
  } catch (e) {
    next(e);
  }
});

router.post('/generate', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const result = await reportingPeriodService.generate(generateSchema.parse(req.body) as any, actorId(req), req);
    sendSuccess(res, result, `${result.created} period(s) created, ${result.skipped} already existed.`, 201);
  } catch (e) {
    next(e);
  }
});

router.post('/', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    sendSuccess(res, await reportingPeriodService.create(createSchema.parse(req.body) as any, actorId(req), req), 'Reporting period created.', 201);
  } catch (e) {
    next(e);
  }
});

router.put('/:id', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    sendSuccess(res, await reportingPeriodService.update(String(req.params.id), updateSchema.parse(req.body), req), 'Reporting period saved.');
  } catch (e) {
    next(e);
  }
});

router.patch('/:id/status', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(['OPEN', 'CLOSED']) }).parse(req.body);
    sendSuccess(res, await reportingPeriodService.setStatus(String(req.params.id), status, actorId(req), req), status === 'CLOSED' ? 'Period closed.' : 'Period reopened.');
  } catch (e) {
    next(e);
  }
});

router.delete('/:id', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    await reportingPeriodService.remove(String(req.params.id), req);
    sendSuccess(res, null, 'Reporting period deleted.');
  } catch (e) {
    next(e);
  }
});

export default router;
