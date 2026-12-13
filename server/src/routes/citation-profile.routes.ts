import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { citationProfileService, profileInput, snapshotInput, verifyInput } from '../services/citation-profile.service.js';
import { CITATION_SOURCES } from '../models/CitationProfile.js';
import type { AuthenticatedRequest } from '../types/index.js';

/** Scopus, Web of Science and Google Scholar author profiles, each with dated snapshots kept apart */
const router = Router();
router.use(requireAuth);

const user = (req: Request) => (req as AuthenticatedRequest).user!;
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const reviewers = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN, ROLES.HOD];

router.get('/mine', async (req, res, next) => {
  try {
    sendSuccess(res, await citationProfileService.mine(user(req)), 'Your citation profiles');
  } catch (e) {
    next(e);
  }
});

router.get('/pending', requireRole(...reviewers), async (req, res, next) => {
  try {
    sendSuccess(res, await citationProfileService.pending(user(req)), 'Citation figures awaiting review');
  } catch (e) {
    next(e);
  }
});

router.get('/report', requireRole(...reviewers), async (req, res, next) => {
  try {
    const q = z.object({ source: z.enum(CITATION_SOURCES), departmentId: objectId.optional() }).parse(req.query);
    sendSuccess(res, await citationProfileService.report(q, user(req)), 'Citation report');
  } catch (e) {
    next(e);
  }
});

router.get('/faculty/:facultyId', async (req, res, next) => {
  try {
    sendSuccess(res, await citationProfileService.forFaculty(objectId.parse(req.params.facultyId), user(req)), 'Citation profiles');
  } catch (e) {
    next(e);
  }
});

router.put('/faculty/:facultyId', async (req, res, next) => {
  try {
    sendSuccess(res, await citationProfileService.upsertProfile(objectId.parse(req.params.facultyId), profileInput.parse(req.body), user(req), req), 'Author ID saved.');
  } catch (e) {
    next(e);
  }
});

router.post('/:profileId/snapshots', async (req, res, next) => {
  try {
    sendSuccess(res, await citationProfileService.addSnapshot(objectId.parse(req.params.profileId), snapshotInput.parse(req.body), user(req), req), 'Citation figures saved for review.', 201);
  } catch (e) {
    next(e);
  }
});

router.post('/:profileId/snapshots/:snapshotId/verify', requireRole(...reviewers), async (req, res, next) => {
  try {
    sendSuccess(
      res,
      await citationProfileService.verifySnapshot(objectId.parse(req.params.profileId), objectId.parse(req.params.snapshotId), verifyInput.parse(req.body), user(req), req),
      'Citation figures reviewed.'
    );
  } catch (e) {
    next(e);
  }
});

export default router;
