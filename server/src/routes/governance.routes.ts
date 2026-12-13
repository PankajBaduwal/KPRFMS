import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { integrationService, integrationInput, qsImportInput } from '../services/integration.service.js';
import { reminderService, ruleInput, REMINDER_INFO } from '../services/reminder.service.js';
import { governanceService, policyInput, exportInput, erasureInput, studentErasureInput, decisionInput } from '../services/governance.service.js';
import { customBuilderService, fieldInput, valuesInput, reportInput, runQuery } from '../services/custom-builder.service.js';
import { apiKeyService, keyInput } from '../services/api-key.service.js';
import { rolePermissionService, policyInput as permissionInput } from '../services/role-permission.service.js';
import { reportScheduleService, scheduleInput } from '../services/report-schedule.service.js';
import { customActivityService, formInput, entryInput, entryUpdateInput, reviewInput, entryQuery } from '../services/custom-activity.service.js';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Phase 7: integrations and governance (requirements addendum A4 sync, A12, 5.2).
 *   /integrations     Crossref, ORCID, ROR switches; Scopus and Web of Science sync; QS import
 *   /reminders        reminder rules with escalation, preview and run
 *   /governance       retention, data export, erasure of a departed member's personal details
 *   /custom-fields    custom fields on research records (optional module)
 *   /custom-reports   saved reports (optional module)
 */
const user = (req: Request) => (req as AuthenticatedRequest).user!;
const id = (v: unknown) => z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id').parse(String(v));
type Handler = (req: Request, res: Response) => Promise<[unknown, string, number?] | void>;
const h = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await fn(req, res);
    if (out) sendSuccess(res, out[0], out[1], out[2]);
  } catch (e) {
    next(e);
  }
};

// ---------------- Integrations ----------------
export const integrationRoutes = Router();
integrationRoutes.use(requireAuth);
integrationRoutes.use((req, _res, next) => {
  try {
    integrationService.assertEditor(user(req));
    next();
  } catch (e) {
    next(e);
  }
});
integrationRoutes.get('/', h(async () => [await integrationService.list(), 'Integrations']));
integrationRoutes.put('/:provider', h(async (req) => [await integrationService.update(String(req.params.provider).toUpperCase(), integrationInput.parse(req.body ?? {}), user(req), req), 'Integration saved']));
integrationRoutes.post(
  '/:provider/sync',
  h(async (req) => {
    const provider = z.enum(['SCOPUS', 'WOS']).parse(String(req.params.provider).toUpperCase());
    const body = z.object({ facultyId: z.string().regex(/^[a-f\d]{24}$/i).optional() }).parse(req.body ?? {});
    return [await integrationService.syncCitations(provider, body, user(req), req), 'Sync finished'];
  })
);
integrationRoutes.post('/qs/import', h(async (req) => [await integrationService.importQs(qsImportInput.parse(req.body ?? {}), user(req), req), 'QS file read']));

// ---------------- Reminders ----------------
export const reminderRoutes = Router();
reminderRoutes.use(requireAuth);
reminderRoutes.get('/rules', h(async () => [{ rules: await reminderService.rules(), info: REMINDER_INFO }, 'Reminder rules']));
reminderRoutes.put('/rules/:kind', h(async (req) => [await reminderService.updateRule(String(req.params.kind).toUpperCase(), ruleInput.parse(req.body ?? {}), user(req), req), 'Reminder rule saved']));
reminderRoutes.post('/preview', h(async (req) => [await reminderService.run({ dryRun: true, user: user(req) }), 'Reminders that are due']));
reminderRoutes.post('/run', h(async (req) => [await reminderService.run({ dryRun: false, user: user(req), req }), 'Reminders sent']));
// Scheduled preparation of draft period reports
reminderRoutes.get('/report-schedule', h(async () => [await reportScheduleService.get(), 'Report preparation schedule']));
reminderRoutes.put('/report-schedule', h(async (req) => [await reportScheduleService.update(scheduleInput.parse(req.body ?? {}), user(req), req), 'Schedule saved']));
reminderRoutes.post('/report-schedule/preview', h(async (req) => [await reportScheduleService.run({ dryRun: true, user: user(req) }), 'Reports due for preparation']));
reminderRoutes.post('/report-schedule/run', h(async (req) => [await reportScheduleService.run({ dryRun: false, user: user(req), req }), 'Draft reports prepared']));
reminderRoutes.get(
  '/log',
  h(async (req) => {
    if (!['ADMIN', 'PRINCIPAL', 'DEAN'].includes(user(req).role)) return [{ lastRunAt: undefined, log: [] }, 'Reminder log'];
    return [await reminderService.recent(), 'Reminder log'];
  })
);

// ---------------- Governance ----------------
export const governanceRoutes = Router();
governanceRoutes.use(requireAuth);
governanceRoutes.get('/', h(async (req) => [await governanceService.overview(user(req)), 'Data governance']));
governanceRoutes.put('/policy', h(async (req) => [await governanceService.updatePolicy(policyInput.parse(req.body ?? {}), user(req), req), 'Retention policy saved']));
governanceRoutes.post('/purge/preview', h(async (req) => [await governanceService.purge({ dryRun: true, user: user(req) }), 'What would be removed']));
governanceRoutes.post('/purge', h(async (req) => [await governanceService.purge({ dryRun: false, user: user(req), req }), 'Expired data removed']));
governanceRoutes.post('/exports', h(async (req) => [await governanceService.createExport(exportInput.parse(req.body ?? {}), user(req), req), 'Export ready', 201]));
governanceRoutes.get(
  '/exports/:id/download',
  h(async (req, res) => {
    const f = await governanceService.downloadExport(id(req.params.id), user(req), req);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(f.body);
  })
);
// Adjustable role permissions
governanceRoutes.get('/permissions', h(async (req) => [await rolePermissionService.view(user(req)), 'Role permissions']));
governanceRoutes.put('/permissions', h(async (req) => [await rolePermissionService.update(permissionInput.parse(req.body ?? {}), user(req), req), 'Role permissions saved']));

// ERP / HRMS API keys (the key itself is returned once, on creation)
governanceRoutes.get('/api-keys', h(async (req) => [await apiKeyService.list(user(req)), 'API keys']));
governanceRoutes.post('/api-keys', h(async (req) => [await apiKeyService.create(keyInput.parse(req.body ?? {}), user(req), req), 'API key created. Copy it now: it will not be shown again.', 201]));
governanceRoutes.delete('/api-keys/:id', h(async (req) => [await apiKeyService.revoke(id(req.params.id), user(req), req), 'API key revoked']));
governanceRoutes.get('/erasure/candidates', h(async (req) => [await governanceService.erasureCandidates(user(req)), 'Departed members']));
governanceRoutes.post('/erasure', h(async (req) => [await governanceService.requestErasure(erasureInput.parse(req.body ?? {}), user(req), req), 'Erasure requested; a second person must approve it', 201]));
governanceRoutes.get('/erasure/students', h(async (req) => [await governanceService.studentErasureCandidates(user(req)), 'Graduated and departed students']));
governanceRoutes.post('/erasure/students', h(async (req) => [await governanceService.requestStudentErasure(studentErasureInput.parse(req.body ?? {}), user(req), req), 'Erasure requested; a second person must approve it', 201]));
governanceRoutes.post('/erasure/:id/decide', h(async (req) => [await governanceService.decideErasure(id(req.params.id), decisionInput.parse(req.body ?? {}), user(req), req), 'Decision recorded']));

// ---------------- Custom fields (optional module) ----------------
export const customFieldRoutes = Router();
customFieldRoutes.use(requireAuth);
customFieldRoutes.get('/options', h(async () => [await customBuilderService.options(), 'Custom field options']));
customFieldRoutes.get('/', h(async (req) => [await customBuilderService.listFields(typeof req.query.recordType === 'string' ? req.query.recordType : undefined), 'Custom fields']));
customFieldRoutes.post('/', h(async (req) => [await customBuilderService.createField(fieldInput.parse(req.body ?? {}), user(req), req), 'Field added', 201]));
customFieldRoutes.put('/:id', h(async (req) => [await customBuilderService.updateField(id(req.params.id), fieldInput.parse(req.body ?? {}), user(req), req), 'Field saved']));
customFieldRoutes.delete('/:id', h(async (req) => [await customBuilderService.removeField(id(req.params.id), user(req), req), 'Field deleted']));
customFieldRoutes.get('/values/:recordType/:recordId', h(async (req) => [await customBuilderService.values(String(req.params.recordType).toUpperCase(), id(req.params.recordId), user(req)), 'Extra details']));
customFieldRoutes.put(
  '/values/:recordType/:recordId',
  h(async (req) => [await customBuilderService.saveValues(String(req.params.recordType).toUpperCase(), id(req.params.recordId), valuesInput.parse(req.body ?? {}), user(req), req), 'Extra details saved'])
);

// ---------------- Saved reports (optional module) ----------------
export const customReportRoutes = Router();
customReportRoutes.use(requireAuth);
customReportRoutes.get('/', h(async (req) => [await customBuilderService.listReports(user(req)), 'Saved reports']));
customReportRoutes.post('/', h(async (req) => [await customBuilderService.createReport(reportInput.parse(req.body ?? {}), user(req), req), 'Report saved', 201]));
customReportRoutes.put('/:id', h(async (req) => [await customBuilderService.updateReport(id(req.params.id), reportInput.parse(req.body ?? {}), user(req), req), 'Report saved']));
customReportRoutes.delete('/:id', h(async (req) => [await customBuilderService.removeReport(id(req.params.id), user(req), req), 'Report deleted']));
customReportRoutes.get('/:id/run', h(async (req) => [await customBuilderService.runReport(id(req.params.id), runQuery.parse(req.query), user(req)), 'Report']));
customReportRoutes.get(
  '/:id/export',
  h(async (req, res) => {
    const format = z.enum(['csv', 'xlsx']).parse(String(req.query.format ?? 'csv').toLowerCase());
    const f = await customBuilderService.exportReport(id(req.params.id), runQuery.parse(req.query), format, user(req), req);
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(f.body);
  })
);

// ---------------- Activity forms designed by the institution (optional module) ----------------
export const customActivityRoutes = Router();
customActivityRoutes.use(requireAuth);
customActivityRoutes.get('/options', h(async () => [await customActivityService.options(), 'Activity form options']));
customActivityRoutes.get('/forms', h(async (req) => [await customActivityService.listForms(user(req)), 'Activity forms']));
customActivityRoutes.get('/forms/:id', h(async (req) => [await customActivityService.getForm(id(req.params.id), user(req)), 'Activity form']));
customActivityRoutes.post('/forms', h(async (req) => [await customActivityService.createForm(formInput.parse(req.body ?? {}), user(req), req), 'Form created', 201]));
customActivityRoutes.put('/forms/:id', h(async (req) => [await customActivityService.updateForm(id(req.params.id), formInput.parse(req.body ?? {}), user(req), req), 'Form saved']));
customActivityRoutes.post('/forms/:id/publish', h(async (req) => [await customActivityService.setStatus(id(req.params.id), 'PUBLISHED', user(req), req), 'Form published']));
customActivityRoutes.post('/forms/:id/archive', h(async (req) => [await customActivityService.setStatus(id(req.params.id), 'ARCHIVED', user(req), req), 'Form archived']));
customActivityRoutes.delete('/forms/:id', h(async (req) => [await customActivityService.removeForm(id(req.params.id), user(req), req), 'Form deleted']));
customActivityRoutes.get('/entries', h(async (req) => [await customActivityService.listEntries(user(req), entryQuery.parse(req.query)), 'Entries']));
customActivityRoutes.get('/entries/:id', h(async (req) => [await customActivityService.getEntry(id(req.params.id), user(req)), 'Entry']));
customActivityRoutes.post('/entries', h(async (req) => [await customActivityService.createEntry(entryInput.parse(req.body ?? {}), user(req), req), 'Entry saved', 201]));
customActivityRoutes.put('/entries/:id', h(async (req) => [await customActivityService.updateEntry(id(req.params.id), entryUpdateInput.parse(req.body ?? {}), user(req), req), 'Entry saved']));
customActivityRoutes.delete('/entries/:id', h(async (req) => [await customActivityService.removeEntry(id(req.params.id), user(req), req), 'Entry deleted']));
customActivityRoutes.post('/entries/:id/submit', h(async (req) => [await customActivityService.submitEntry(id(req.params.id), user(req), req), 'Entry submitted for verification']));
customActivityRoutes.post('/entries/:id/review', h(async (req) => [await customActivityService.reviewEntry(id(req.params.id), reviewInput.parse(req.body ?? {}), user(req), req), 'Decision recorded']));
