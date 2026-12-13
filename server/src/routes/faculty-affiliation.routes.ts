import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { facultyAffiliationService } from '../services/faculty-affiliation.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

/** Faculty category (regular, visiting ...) and programme affiliations of each faculty member. */
const router = Router();
router.use(requireAuth);

const actorOf = (req: Request) => {
  const u = (req as AuthenticatedRequest).user!;
  return { id: u.id, name: u.name, role: u.role };
};
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

router.get('/categories', async (_req, res, next) => {
  try {
    sendSuccess(res, await facultyAffiliationService.categories(), 'Faculty categories.');
  } catch (e) {
    next(e);
  }
});

router.post('/categories/defaults', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const result = await facultyAffiliationService.loadDefaultCategories(req);
    sendSuccess(res, result, result.added ? `${result.added} standard categories added.` : 'All standard categories are already there.');
  } catch (e) {
    next(e);
  }
});

router.get('/:facultyId', async (req, res, next) => {
  try {
    sendSuccess(res, await facultyAffiliationService.get(objectId.parse(req.params.facultyId), actorOf(req)), 'Faculty affiliations.');
  } catch (e) {
    next(e);
  }
});

router.put('/:facultyId', requireRole(ROLES.ADMIN, ROLES.HOD), async (req, res, next) => {
  try {
    const body = z
      .object({
        facultyCategory: z.string().trim().max(40).nullable().optional(),
        programmeAffiliations: z.array(z.object({ programId: objectId, isPrimary: z.boolean().optional() })).max(10).optional(),
      })
      .parse(req.body);
    sendSuccess(res, await facultyAffiliationService.update(objectId.parse(req.params.facultyId), body, actorOf(req), req), 'Affiliations saved.');
  } catch (e) {
    next(e);
  }
});

export default router;
