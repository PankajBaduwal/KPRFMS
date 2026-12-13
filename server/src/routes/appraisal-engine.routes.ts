import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { appraisalPolicyService, policyInput } from '../services/appraisal-policy.service.js';
import { scorecardService, adjustmentInput, yearQuery } from '../services/scorecard.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Phase 5: the configurable appraisal engine (requirements addendum 4.2).
 *   /appraisal-policies   the institution's own rules, versions and their approval
 *   /scorecards           live self-evaluation, review, adjustments, sign-off and appeals
 * The older fixed-category appraisal cycles stay under /appraisals.
 */
const user = (req: Request) => (req as AuthenticatedRequest).user!;
const id = (v: unknown) => z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id').parse(String(v));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const comment = (req: Request) => str((req.body ?? {}).comment);
type Handler = (req: Request, res: Response) => Promise<[unknown, string, number?] | void>;
const h = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await fn(req, res);
    if (out) sendSuccess(res, out[0], out[1], out[2]);
  } catch (e) {
    next(e);
  }
};

// ---------------- Policies ----------------
export const appraisalPolicyRoutes = Router();
appraisalPolicyRoutes.use(requireAuth);
appraisalPolicyRoutes.get('/', h(async (req) => [await appraisalPolicyService.list(user(req)), 'Appraisal policies']));
appraisalPolicyRoutes.get('/options', h(async () => [await appraisalPolicyService.options(), 'Policy options']));
appraisalPolicyRoutes.post('/', h(async (req) => [await appraisalPolicyService.create(policyInput.parse(req.body ?? {}), user(req), req), 'Draft policy saved', 201]));
appraisalPolicyRoutes.get('/:id', h(async (req) => [await appraisalPolicyService.get(id(req.params.id), user(req)), 'Appraisal policy']));
appraisalPolicyRoutes.put('/:id', h(async (req) => [await appraisalPolicyService.update(id(req.params.id), policyInput.parse(req.body ?? {}), user(req), req), 'Draft policy saved']));
appraisalPolicyRoutes.post('/:id/revise', h(async (req) => [await appraisalPolicyService.revise(id(req.params.id), user(req), req), 'New version started', 201]));
appraisalPolicyRoutes.post('/:id/recommend', h(async (req) => [await appraisalPolicyService.recommend(id(req.params.id), comment(req), user(req), req), 'Sent to the Principal']));
appraisalPolicyRoutes.post('/:id/approve', h(async (req) => [await appraisalPolicyService.approve(id(req.params.id), comment(req), user(req), req), 'Policy approved']));
appraisalPolicyRoutes.post('/:id/return', h(async (req) => [await appraisalPolicyService.returnToDraft(id(req.params.id), comment(req) ?? '', user(req), req), 'Returned for changes']));
appraisalPolicyRoutes.post(
  '/:id/preview',
  h(async (req) => {
    const b = z.object({ facultyId: z.string().regex(/^[a-f\d]{24}$/i, 'Choose a faculty member'), academicYear: yearQuery.shape.academicYear }).parse(req.body ?? {});
    return [await scorecardService.preview(user(req), id(req.params.id), b.facultyId, b.academicYear), 'Preview'];
  })
);
appraisalPolicyRoutes.delete(
  '/:id',
  h(async (req) => {
    await appraisalPolicyService.remove(id(req.params.id), user(req), req);
    return [null, 'Draft deleted'];
  })
);

// ---------------- Scorecards ----------------
export const scorecardRoutes = Router();
scorecardRoutes.use(requireAuth);
const yq = (req: Request) => yearQuery.parse({ academicYear: str(req.query.academicYear), lineageId: str(req.query.lineageId) });
scorecardRoutes.get('/', h(async (req) => [await scorecardService.list(user(req), { ...yq(req), departmentId: str(req.query.departmentId), status: str(req.query.status) }), 'Appraisals']));
scorecardRoutes.get('/mine', h(async (req) => [await scorecardService.mine(user(req), yq(req)), 'My appraisal']));
scorecardRoutes.post(
  '/mine/submit',
  h(async (req) => {
    const b = yearQuery.extend({ remarks: z.string().trim().max(3000).optional() }).parse(req.body ?? {});
    return [await scorecardService.submit(user(req), b, req), 'Self-evaluation submitted'];
  })
);
scorecardRoutes.get('/faculty/:facultyId', h(async (req) => [await scorecardService.forFaculty(user(req), id(req.params.facultyId), yq(req)), 'Appraisal']));
scorecardRoutes.post(
  '/:id/review',
  h(async (req) => {
    const action = z.enum(['RECOMMEND', 'RETURN']).parse((req.body ?? {}).action);
    return [await scorecardService.review(user(req), id(req.params.id), action, comment(req), req), action === 'RECOMMEND' ? 'Reviewed' : 'Returned to the faculty member'];
  })
);
scorecardRoutes.post('/:id/comments', h(async (req) => [await scorecardService.comment(user(req), id(req.params.id), String((req.body ?? {}).text ?? ''), req), 'Comment added']));
scorecardRoutes.post('/:id/adjustments', h(async (req) => [await scorecardService.adjust(user(req), id(req.params.id), adjustmentInput.parse(req.body ?? {}), req), 'Adjustment recorded']));
scorecardRoutes.delete('/:id/adjustments/:adjustmentId', h(async (req) => [await scorecardService.withdrawAdjustment(user(req), id(req.params.id), id(req.params.adjustmentId), req), 'Adjustment withdrawn']));
scorecardRoutes.post('/:id/sign-off', h(async (req) => [await scorecardService.signOff(user(req), id(req.params.id), comment(req), req), 'Appraisal signed off']));
scorecardRoutes.post('/:id/appeal', h(async (req) => [await scorecardService.appeal(user(req), id(req.params.id), String((req.body ?? {}).reason ?? ''), req), 'Appeal raised']));
scorecardRoutes.post(
  '/:id/appeal/decision',
  h(async (req) => {
    const decision = z.enum(['UPHOLD', 'DISMISS']).parse((req.body ?? {}).decision);
    return [await scorecardService.decideAppeal(user(req), id(req.params.id), decision, comment(req) ?? '', req), decision === 'UPHOLD' ? 'Appeal upheld: the appraisal is open for adjustment' : 'Appeal dismissed'];
  })
);
