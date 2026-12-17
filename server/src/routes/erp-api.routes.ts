import { Router, type Request, type Response, type NextFunction } from 'express';
import { spreadsheetUpload } from '../middleware/upload.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { apiKeyService } from '../services/api-key.service.js';
import { recordsImportService, kindOrThrow } from '../services/records-import.service.js';
import { studentFeedbackService } from '../services/student-feedback.service.js';
import { facultyImportService } from '../services/faculty-import.service.js';
import { erpSyncService } from '../services/erp-sync.service.js';
import type { ApiKeyScope } from '../models/ApiKey.js';
import type { AuthenticatedUser } from '../types/index.js';

/**
 * ERP / HRMS endpoints, authenticated by an API key (X-API-Key header), not a session.
 * Each takes the same data as the matching Excel import: either a file field named "file"
 * (.xlsx or .csv laid out like the template) or a JSON body { "rows": [ { "<column heading>": value } ] }.
 * /preview checks and saves nothing; /commit saves the valid rows.
 *
 *   GET  /erp/v1/ping                            which key this is and what it may do
 *   POST /erp/v1/staff/{preview|commit}          staff accounts            (STAFF)
 *   POST /erp/v1/workload/{preview|commit}       teaching allocations      (WORKLOAD)
 *   POST /erp/v1/feedback/{preview|commit}       student feedback scores   (FEEDBACK)
 *   POST /erp/v1/connections/:id/{preview|commit}  people or payroll references, laid out as the
 *        connection's own column mapping says    (STAFF, or PAYROLL for a payroll connection)
 *   POST /erp/v1/records/:kind/{preview|commit}  research and event records (RECORDS)
 */
const router = Router();

type Ctx = { actor: AuthenticatedUser; keyId: string; keyName: string };
const keyed = (scope: ApiKeyScope | null, fn: (req: Request, ctx: Ctx, file?: { buffer: Buffer; originalname: string }) => Promise<[unknown, string]>) => async (req: Request, res: Response, next: NextFunction) => {
  let ctx: Ctx | undefined;
  try {
    ctx = await apiKeyService.authenticate(req, scope);
    (req as Request & { user?: AuthenticatedUser }).user = ctx.actor;
    const file = req.file ? { buffer: req.file.buffer, originalname: req.file.originalname } : req.body?.rows ? await apiKeyService.rowsToFile(req.body.rows) : undefined;
    if (req.method === 'POST' && !file) throw AppError.badRequest('Send a file field named "file", or a JSON body with a "rows" list.');
    const [data, message] = await fn(req, ctx, file);
    await recordAudit({ userId: ctx.actor.id, action: 'API_KEY_USED', module: 'INTEGRATIONS', resource: 'ApiKey', resourceId: ctx.keyId, details: { key: ctx.keyName, method: req.method, path: req.path, ok: true }, req });
    sendSuccess(res, data, message);
  } catch (e) {
    if (ctx) await recordAudit({ userId: ctx.actor.id, action: 'API_KEY_USED', module: 'INTEGRATIONS', resource: 'ApiKey', resourceId: ctx.keyId, details: { key: ctx.keyName, method: req.method, path: req.path, ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'error' }, req }).catch(() => undefined);
    next(e);
  }
};

router.get('/v1/ping', keyed(null, async (_req, ctx) => [{ key: ctx.keyName, actsAs: ctx.actor.name, role: ctx.actor.role }, 'API key accepted']));

for (const [mode, commit] of [['preview', false], ['commit', true]] as const) {
  router.post(`/v1/staff/${mode}`, spreadsheetUpload.single('file'), keyed('STAFF', async (req, ctx, file) => {
    if (!commit) return [await facultyImportService.plan(file!.buffer, file!.originalname), 'Checked; nothing has been saved yet.'];
    return [await facultyImportService.import(file!.buffer, file!.originalname, ctx.actor.id, req), 'Staff imported'];
  }));
  router.post(`/v1/workload/${mode}`, spreadsheetUpload.single('file'), keyed('WORKLOAD', async (req, ctx, file) => [await recordsImportService.importFile('WORKLOAD', file!, commit, ctx.actor, req), commit ? 'Workload imported' : 'Checked; nothing has been saved yet.']));
  router.post(`/v1/feedback/${mode}`, spreadsheetUpload.single('file'), keyed('FEEDBACK', async (req, ctx, file) => [await studentFeedbackService.importFile(file!, 'ERP', commit, ctx.actor as never, req), commit ? 'Feedback imported' : 'Checked; nothing has been saved yet.']));
  router.post(`/v1/records/:kind/${mode}`, spreadsheetUpload.single('file'), keyed('RECORDS', async (req, ctx, file) => {
    const kind = kindOrThrow(req.params.kind);
    if (kind === 'WORKLOAD') throw AppError.badRequest('Send workload to /erp/v1/workload.');
    return [await recordsImportService.importFile(kind, file!, commit, ctx.actor, req), commit ? 'Records imported' : 'Checked; nothing has been saved yet.'];
  }));
}

// Data for a connection the institution set up under Governance > ERP & HRMS. Sending the same data
// again changes nothing, so a failed call can simply be repeated.
for (const mode of ['preview', 'commit'] as const) {
  router.post(`/v1/connections/:id/${mode}`, spreadsheetUpload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
    let ctx: Ctx | undefined;
    const used = (ok: boolean, error?: string) =>
      recordAudit({ userId: ctx!.actor.id, action: 'API_KEY_USED', module: 'INTEGRATIONS', resource: 'ApiKey', resourceId: ctx!.keyId, details: { key: ctx!.keyName, method: req.method, path: req.path, ok, error }, req });
    try {
      const purpose = await erpSyncService.purposeOf(String(req.params.id));
      ctx = await apiKeyService.authenticate(req, purpose === 'PAYROLL' ? 'PAYROLL' : 'STAFF');
      (req as Request & { user?: AuthenticatedUser }).user = ctx.actor;
      const rows = req.body?.rows;
      if (!req.file && !Array.isArray(rows)) throw AppError.badRequest('Send a file field named "file", or a JSON body with a "rows" list.');
      const data = await erpSyncService.receive(String(req.params.id), req.file ? { file: req.file } : { rows }, mode === 'commit', ctx.actor, req, 'PUSH');
      await used(true);
      sendSuccess(res, data, mode === 'commit' ? 'Data received' : 'Checked; nothing has been saved yet.');
    } catch (e) {
      if (ctx) await used(false, e instanceof Error ? e.message.slice(0, 200) : 'error').catch(() => undefined);
      next(e);
    }
  });
}

export default router;
