import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { researchRecordService } from '../services/research-record.service.js';
import { researchReportService } from '../services/research-report.service.js';
import { canonicalUpdateSchema, mergeSchema, distinctSchema, declineSchema } from '../validators/research-record.validator.js';
import type { AuthenticatedRequest } from '../types/index.js';
import { Faculty } from '../models/Faculty.js';

/**
 * Shared publication records: one per real paper, linked to each faculty member's own claim.
 * Author confirmation, duplicate review and merging, and the research summary live here.
 */
const router = Router();
router.use(requireAuth);

const user = (req: Request) => (req as AuthenticatedRequest).user!;
const reviewers = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN, ROLES.HOD];
const id = (req: Request) => {
  const v = String(req.params.id);
  return z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id').parse(v);
};

router.get('/confirmations', async (req, res, next) => {
  try {
    sendSuccess(res, await researchRecordService.myPendingConfirmations(user(req)), 'Papers that list you');
  } catch (e) {
    next(e);
  }
});

/** Find colleagues to tag as authors or inventors, anywhere in the institution (name, ID and department only) */
router.get('/people/faculty', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) return sendSuccess(res, [], 'Type at least two characters.');
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const rows = await Faculty.find({ $or: [{ name: rx }, { employeeId: rx }], status: { $ne: 'INACTIVE' } })
      .select('name employeeId designation departmentId')
      .populate('departmentId', 'code')
      .sort({ name: 1 })
      .limit(20)
      .lean();
    sendSuccess(
      res,
      rows.map((f) => ({ _id: f._id, name: f.name, employeeId: f.employeeId, designation: f.designation, departmentCode: (f.departmentId as unknown as { code?: string })?.code })),
      'Matching faculty.'
    );
  } catch (e) {
    next(e);
  }
});

router.get('/duplicates', requireRole(...reviewers), async (req, res, next) => {
  try {
    sendSuccess(res, await researchRecordService.duplicateQueue(user(req)), 'Possible duplicates');
  } catch (e) {
    next(e);
  }
});

router.post('/merge', requireRole(...reviewers), async (req, res, next) => {
  try {
    const b = mergeSchema.parse(req.body);
    sendSuccess(res, await researchRecordService.merge(b.keepId, b.mergeId, b.reason, user(req), req), 'Records merged.');
  } catch (e) {
    next(e);
  }
});

router.get('/summary', requireRole(...reviewers), async (req, res, next) => {
  try {
    const q = z
      .object({
        academicYear: z.string().regex(/^\d{4}-\d{4}$/).optional(),
        departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
        includePending: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);
    sendSuccess(res, await researchReportService.summary({ ...q, includePending: q.includePending === 'true' }, user(req)), 'Research summary');
  } catch (e) {
    next(e);
  }
});

router.post('/backfill', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    sendSuccess(res, await researchRecordService.backfill(user(req).id), 'Existing publications linked.');
  } catch (e) {
    next(e);
  }
});

router.get('/by-claim/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await researchRecordService.getByClaim(id(req), user(req)), 'Publication record');
  } catch (e) {
    next(e);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await researchRecordService.get(id(req), user(req)), 'Publication record');
  } catch (e) {
    next(e);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await researchRecordService.update(id(req), canonicalUpdateSchema.parse(req.body), user(req), req), 'Publication record saved.');
  } catch (e) {
    next(e);
  }
});

router.post('/:id/confirm', async (req, res, next) => {
  try {
    sendSuccess(res, await researchRecordService.confirmAuthorship(id(req), user(req), req), 'Added to your publications as a draft.', 201);
  } catch (e) {
    next(e);
  }
});

router.post('/:id/decline', async (req, res, next) => {
  try {
    await researchRecordService.declineAuthorship(id(req), declineSchema.parse(req.body).reason, user(req), req);
    sendSuccess(res, null, 'Recorded that this is not you.');
  } catch (e) {
    next(e);
  }
});

router.post('/:id/distinct', requireRole(...reviewers), async (req, res, next) => {
  try {
    await researchRecordService.markDistinct(id(req), distinctSchema.parse(req.body).reason, user(req), req);
    sendSuccess(res, null, 'Marked as a different paper.');
  } catch (e) {
    next(e);
  }
});

export default router;
