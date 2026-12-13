import { Router, type Request } from 'express';
import { customBuilderService } from '../services/custom-builder.service.js';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { LINK_OUTCOME_KINDS, LINK_SOURCE_KINDS } from '../models/ResearchLink.js';
import { researchLinkService, linkInput } from '../services/research-link.service.js';
import { grantTrackingService, projectTrackingInput, consultancyTrackingInput } from '../services/grant-tracking.service.js';
import { prototypeService, prototypeInput, prototypeUpdate } from '../services/prototype.service.js';
import { studentProjectOutcomesService, studentProjectOutcomesInput } from '../services/student-project-outcomes.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Phase 3: funding and innovation.
 *   /research-links      outcomes linked to grants, consultancies, prototypes and student projects
 *   /grants              seed / sponsored grant tracking, consultancy receipts, funding summary
 *   /prototypes          prototype and product development
 *   /student-project-outcomes  research mentoring details of student projects
 */
const user = (req: Request) => (req as AuthenticatedRequest).user!;
const id = (v: unknown) => z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id').parse(String(v));
const reviewers = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN, ROLES.HOD];
const ALL_KINDS = [...new Set([...LINK_SOURCE_KINDS, ...LINK_OUTCOME_KINDS])] as [string, ...string[]];

// ---------------- Research links ----------------
export const researchLinkRoutes = Router();
researchLinkRoutes.use(requireAuth);
researchLinkRoutes.get('/candidates', async (req, res, next) => {
  try {
    const kind = z.enum(ALL_KINDS).parse(req.query.kind) as never;
    sendSuccess(res, await researchLinkService.candidates(kind, String(req.query.q ?? ''), user(req)), 'Records you can link');
  } catch (e) {
    next(e);
  }
});
researchLinkRoutes.get('/:kind/:id', async (req, res, next) => {
  try {
    const kind = z.enum(ALL_KINDS).parse(req.params.kind) as never;
    sendSuccess(res, await researchLinkService.forRecord(kind, id(req.params.id), user(req)), 'Linked records');
  } catch (e) {
    next(e);
  }
});
researchLinkRoutes.post('/', async (req, res, next) => {
  try {
    sendSuccess(res, await researchLinkService.link(linkInput.parse(req.body), user(req), req), 'Outcome linked', 201);
  } catch (e) {
    next(e);
  }
});
researchLinkRoutes.delete('/:linkId', async (req, res, next) => {
  try {
    await researchLinkService.unlink(id(req.params.linkId), user(req), req);
    sendSuccess(res, null, 'Link removed');
  } catch (e) {
    next(e);
  }
});

// ---------------- Grant tracking ----------------
export const grantRoutes = Router();
grantRoutes.use(requireAuth);
grantRoutes.get('/summary', requireRole(...reviewers), async (req, res, next) => {
  try {
    const q = z.object({ academicYear: z.string().optional(), departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional() }).parse(req.query);
    sendSuccess(res, await grantTrackingService.summary(q, user(req)), 'Funding summary');
  } catch (e) {
    next(e);
  }
});
grantRoutes.get('/deadlines', async (req, res, next) => {
  try {
    const within = z.coerce.number().int().min(0).max(365).default(30).parse(req.query.within ?? undefined);
    sendSuccess(res, await grantTrackingService.deadlines(user(req), within), 'Grant deadlines');
  } catch (e) {
    next(e);
  }
});
grantRoutes.get('/projects/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await grantTrackingService.getProject(id(req.params.id), user(req)), 'Grant tracking');
  } catch (e) {
    next(e);
  }
});
grantRoutes.put('/projects/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await grantTrackingService.updateProject(id(req.params.id), projectTrackingInput.parse(req.body), user(req), req), 'Grant updated');
  } catch (e) {
    next(e);
  }
});
grantRoutes.put('/consultancies/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await grantTrackingService.updateConsultancy(id(req.params.id), consultancyTrackingInput.parse(req.body), user(req), req), 'Consultancy updated');
  } catch (e) {
    next(e);
  }
});

// ---------------- Prototypes ----------------
export const prototypeRoutes = Router();
prototypeRoutes.use(requireAuth);
prototypeRoutes.get('/', async (req, res, next) => {
  try {
    const q = z
      .object({ scope: z.enum(['mine', 'department', 'all']).optional(), stage: z.string().optional(), status: z.string().optional(), academicYear: z.string().optional(), search: z.string().max(100).optional() })
      .parse(req.query);
    sendSuccess(res, await prototypeService.list(q, user(req)), 'Prototypes');
  } catch (e) {
    next(e);
  }
});
prototypeRoutes.post('/', async (req, res, next) => {
  try {
    sendSuccess(res, await prototypeService.create(prototypeInput.parse(req.body), user(req), req), 'Prototype recorded', 201);
  } catch (e) {
    next(e);
  }
});
prototypeRoutes.get('/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await prototypeService.get(id(req.params.id), user(req)), 'Prototype');
  } catch (e) {
    next(e);
  }
});
prototypeRoutes.put('/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await prototypeService.update(id(req.params.id), prototypeUpdate.parse(req.body), user(req), req), 'Prototype updated');
  } catch (e) {
    next(e);
  }
});
prototypeRoutes.post('/:id/submit', async (req, res, next) => {
  try {
    await customBuilderService.assertRequiredFilled('PROTOTYPE', id(req.params.id));
    sendSuccess(res, await prototypeService.submit(id(req.params.id), user(req), req), 'Submitted for verification');
  } catch (e) {
    next(e);
  }
});
prototypeRoutes.delete('/:id', async (req, res, next) => {
  try {
    await prototypeService.remove(id(req.params.id), user(req), req);
    sendSuccess(res, null, 'Prototype deleted');
  } catch (e) {
    next(e);
  }
});

// ---------------- Student project research outcomes ----------------
export const studentProjectOutcomeRoutes = Router();
studentProjectOutcomeRoutes.use(requireAuth);
studentProjectOutcomeRoutes.put('/:id', async (req, res, next) => {
  try {
    sendSuccess(res, await studentProjectOutcomesService.update(id(req.params.id), studentProjectOutcomesInput.parse(req.body), user(req), req), 'Project details saved');
  } catch (e) {
    next(e);
  }
});
studentProjectOutcomeRoutes.post('/:id/link-students', async (req, res, next) => {
  try {
    sendSuccess(res, await studentProjectOutcomesService.linkStudents(id(req.params.id), user(req), req), 'Students linked');
  } catch (e) {
    next(e);
  }
});
