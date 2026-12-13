import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireRole } from '../middleware/requireRole.js';
import { ROLES } from '../permissions/roles.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { partnerInstitutionService, QS_TIERS } from '../services/partner-institution.service.js';
import { PARTNER_TYPES } from '../models/PartnerInstitution.js';
import type { AuthenticatedRequest } from '../types/index.js';

/** Partner institution master: everyone signed in can search it; Admin, Principal and Dean maintain it. */
const router = Router();
router.use(requireAuth);

const actorId = (req: Request) => (req as AuthenticatedRequest).user!.id;
const managers = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];
const year = new Date().getFullYear();

const partnerSchema = z.object({
  name: z.string().trim().min(2).max(200),
  aliases: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  type: z.enum(PARTNER_TYPES),
  country: z.string().trim().regex(/^[A-Za-z]{2}$/, 'Choose a country'),
  city: z.string().trim().max(100).optional(),
  state: z.string().trim().max(100).optional(),
  rorId: z
    .string()
    .trim()
    .transform((v) => v.replace(/^https?:\/\/ror\.org\//i, '').toLowerCase())
    .pipe(z.union([z.literal(''), z.string().regex(/^0[a-z0-9]{6}[0-9]{2}$/, 'A ROR ID looks like 03yrm5c26')]))
    .nullable()
    .optional(),
  website: z.union([z.literal(''), z.string().trim().url().max(300)]).optional(),
  qsRankings: z
    .array(
      z.object({
        edition: z.coerce.number().int().min(2004).max(year + 1),
        rank: z.coerce.number().int().min(1).max(5000).optional(),
        band: z.string().trim().regex(/^\d{1,4}(-\d{1,4}|\+)$/, 'A band looks like 601-650 or 1401+').optional(),
      })
    )
    .max(40)
    .default([]),
  mou: z
    .object({
      hasMou: z.boolean(),
      reference: z.string().trim().max(200).optional(),
      validFrom: z.coerce.date().nullable().optional(),
      validTo: z.coerce.date().nullable().optional(),
    })
    .optional(),
  notes: z.string().trim().max(1000).optional(),
  isActive: z.boolean().optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const f = z
      .object({
        search: z.string().trim().max(200).optional(),
        type: z.enum(PARTNER_TYPES).optional(),
        country: z.string().regex(/^[A-Za-z]{2}$/).optional(),
        tier: z.enum(QS_TIERS).optional(),
        active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(200).default(25),
      })
      .parse(req.query);
    sendSuccess(res, await partnerInstitutionService.list(f), 'Partner institutions.');
  } catch (e) {
    next(e);
  }
});

/** Possible duplicates of a name (checked as the user types, before saving). */
router.get('/matches', async (req, res, next) => {
  try {
    const name = typeof req.query.name === 'string' ? req.query.name : '';
    sendSuccess(res, name.trim().length < 3 ? [] : await partnerInstitutionService.findMatches(name), 'Possible duplicates.');
  } catch (e) {
    next(e);
  }
});

router.get('/ror-search', requireRole(...managers), async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    sendSuccess(res, await partnerInstitutionService.rorSearch(q), 'ROR registry results.');
  } catch (e) {
    next(e);
  }
});

router.post('/', requireRole(...managers), async (req, res, next) => {
  try {
    sendSuccess(res, await partnerInstitutionService.create(partnerSchema.parse(req.body) as any, actorId(req), req), 'Partner institution added.', 201);
  } catch (e) {
    next(e);
  }
});

router.put('/:id', requireRole(...managers), async (req, res, next) => {
  try {
    sendSuccess(res, await partnerInstitutionService.update(String(req.params.id), partnerSchema.partial().parse(req.body) as any, actorId(req), req), 'Partner institution saved.');
  } catch (e) {
    next(e);
  }
});

router.delete('/:id', requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    await partnerInstitutionService.remove(String(req.params.id), req);
    sendSuccess(res, null, 'Partner institution deleted.');
  } catch (e) {
    next(e);
  }
});

export default router;
