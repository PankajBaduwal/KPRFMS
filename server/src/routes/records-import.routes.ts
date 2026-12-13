import { Router, type Request, type Response, type NextFunction } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { spreadsheetUpload } from '../middleware/upload.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { AppError } from '../utils/AppError.js';
import { recordsImportService, kindOrThrow } from '../services/records-import.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Excel import of existing records (publications, projects, patents, copyrights, consultancy,
 * events) and of teaching workload. Preview checks every row and saves nothing; import saves the valid rows.
 */
const router = Router();
router.use(requireAuth);
const user = (req: Request) => (req as AuthenticatedRequest).user!;
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

router.get('/templates', wrap(async (_req, res) => sendSuccess(res, recordsImportService.templates(), 'Import templates')));
router.get('/:kind/template', wrap(async (req, res) => {
  const kind = kindOrThrow(req.params.kind);
  const buf = await recordsImportService.buildTemplate(kind);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${kind.toLowerCase()}-import-template.xlsx"`);
  res.send(buf);
}));
for (const [path, commit] of [['preview', false], ['commit', true]] as const) {
  router.post(`/:kind/${path}`, spreadsheetUpload.single('file'), wrap(async (req, res) => {
    const kind = kindOrThrow(req.params.kind);
    if (!req.file) throw AppError.badRequest('Choose an Excel (.xlsx) or .csv file to import.');
    const out = await recordsImportService.importFile(kind, req.file, commit, user(req), req);
    sendSuccess(res, out, commit ? `Imported ${out.summary.saved} row(s).` : 'Import checked; nothing has been saved yet.');
  }));
}

export default router;
