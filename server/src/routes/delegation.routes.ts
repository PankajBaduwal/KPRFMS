import { Router, type Request } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { delegationService, hodDepartmentId } from '../services/delegation.service.js';
import { DELEGABLE_RECORD_TYPES, DELEGATION_CAPABILITIES } from '../models/Delegation.js';
import { User, USER_STATUS } from '../models/User.js';
import type { AuthenticatedRequest } from '../types/index.js';

/** Delegated verification: leadership lets a named faculty member verify records for a time. */
const router = Router();
router.use(requireAuth);

const actorOf = (req: Request) => {
  const u = (req as AuthenticatedRequest).user!;
  return { id: u.id, name: u.name, role: u.role };
};
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const leaders = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN, ROLES.HOD];

const grantSchema = z.object({
  delegateUserId: objectId,
  departmentIds: z.array(objectId).min(1, 'Choose at least one department.').max(50),
  recordTypes: z.array(z.enum(DELEGABLE_RECORD_TYPES)).default([]),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date(),
  reason: z.string().trim().min(5, 'Say why, in at least 5 characters.').max(500),
  capability: z.enum([DELEGATION_CAPABILITIES.VERIFY_RECORDS, DELEGATION_CAPABILITIES.ACCREDITATION_REPORTS]).optional(),
});
const policySchema = z.object({
  allowHodDelegation: z.boolean(),
  maxDays: z.coerce.number().int().min(1).max(730),
});

/** Delegations in force for the signed-in user (any role; drives the Approvals menu for delegates). */
router.get('/mine', async (req, res, next) => {
  try {
    sendSuccess(res, await delegationService.mine(actorOf(req).id), 'Your delegations.');
  } catch (e) {
    next(e);
  }
});

router.get('/policy', requireRole(...leaders), async (_req, res, next) => {
  try {
    sendSuccess(res, { ...(await delegationService.getPolicy()), recordTypes: DELEGABLE_RECORD_TYPES }, 'Delegation policy.');
  } catch (e) {
    next(e);
  }
});

router.put('/policy', requireRole(ROLES.ADMIN, ROLES.PRINCIPAL), async (req, res, next) => {
  try {
    sendSuccess(res, await delegationService.updatePolicy(policySchema.parse(req.body), actorOf(req), req), 'Delegation policy saved.');
  } catch (e) {
    next(e);
  }
});

/** Faculty who can receive a delegation (an HOD sees only their own department). */
router.get('/candidates', requireRole(...leaders), async (req, res, next) => {
  try {
    const actor = actorOf(req);
    const q: Record<string, unknown> = { role: ROLES.FACULTY, status: USER_STATUS.ACTIVE, _id: { $ne: new Types.ObjectId(actor.id) } };
    if (actor.role === ROLES.HOD) q.departmentId = await hodDepartmentId(actor.id);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      q.$or = [{ name: rx }, { employeeId: rx }, { email: rx }];
    }
    const users = await User.find(q).select('name employeeId email departmentId designation').populate('departmentId', 'code name').sort({ name: 1 }).limit(30).lean();
    sendSuccess(res, users, 'Faculty who can verify records.');
  } catch (e) {
    next(e);
  }
});

router.get('/', requireRole(...leaders), async (req, res, next) => {
  try {
    const status = z.enum(['ACTIVE', 'REVOKED', 'EXPIRED', 'ALL']).default('ALL').parse(req.query.status ?? 'ALL');
    sendSuccess(res, await delegationService.list(actorOf(req), { status }), 'Delegations.');
  } catch (e) {
    next(e);
  }
});

router.post('/', requireRole(...leaders), async (req, res, next) => {
  try {
    const delegation = await delegationService.grant(grantSchema.parse(req.body), actorOf(req), req);
    sendSuccess(
      res,
      delegation,
      delegation.capability === DELEGATION_CAPABILITIES.ACCREDITATION_REPORTS
        ? `${delegation.delegateName} can now prepare accreditation reports until ${delegation.endsAt.toDateString()}.`
        : `${delegation.delegateName} can now verify records until ${delegation.endsAt.toDateString()}.`,
      201
    );
  } catch (e) {
    next(e);
  }
});

router.post('/:id/revoke', requireRole(...leaders), async (req, res, next) => {
  try {
    const { reason } = z.object({ reason: z.string().trim().min(5, 'Say why, in at least 5 characters.').max(500) }).parse(req.body);
    sendSuccess(res, await delegationService.revoke(String(req.params.id), reason, actorOf(req), req), 'Delegation revoked.');
  } catch (e) {
    next(e);
  }
});

export default router;
