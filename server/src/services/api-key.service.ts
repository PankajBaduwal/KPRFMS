import crypto from 'node:crypto';
import type { Request } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { ApiKey, API_KEY_SCOPES, type ApiKeyScope } from '../models/ApiKey.js';
import { User } from '../models/User.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import type { AuthenticatedUser } from '../types/index.js';

/**
 * Keys for an ERP or HRMS to send data in without a person signing in. A key is shown once and only
 * its hash is kept. It acts with the rights of the person who created it, never more, and stops
 * working if that person loses them. Every call is written to the audit log.
 */

const MANAGERS: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL];
const MAX_ACTIVE = 20;
export const keyInput = z.object({
  name: z.string().trim().min(2).max(80),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1),
  expiresInDays: z.number().int().min(1).max(730).optional(),
});

const hashOf = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

class ApiKeyService {
  private mustManage(user: AuthenticatedUser) {
    if (!MANAGERS.includes(user.role)) throw AppError.forbidden('Only the Administrator or Principal can manage API keys.');
  }

  async list(user: AuthenticatedUser) {
    this.mustManage(user);
    return ApiKey.find().sort({ createdAt: -1 }).lean();
  }

  async create(input: z.infer<typeof keyInput>, user: AuthenticatedUser, req?: Request) {
    this.mustManage(user);
    if ((await ApiKey.countDocuments({ revokedAt: null })) >= MAX_ACTIVE) throw AppError.badRequest(`At most ${MAX_ACTIVE} keys can be active. Revoke one you no longer use.`);
    const key = `fck_${crypto.randomBytes(30).toString('base64url')}`;
    const doc = await ApiKey.create({
      name: input.name,
      prefix: key.slice(0, 12),
      hash: hashOf(key),
      scopes: [...new Set(input.scopes)],
      createdBy: user.id,
      createdByName: user.name,
      expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : undefined,
    });
    await recordAudit({ userId: user.id, action: 'API_KEY_CREATED', module: 'INTEGRATIONS', resource: 'ApiKey', resourceId: String(doc._id), details: { name: doc.name, prefix: doc.prefix, scopes: doc.scopes, expiresAt: doc.expiresAt }, req });
    const { hash: _h, ...safe } = doc.toObject();
    return { key, record: safe };
  }

  async revoke(id: string, user: AuthenticatedUser, req?: Request) {
    this.mustManage(user);
    const doc = await ApiKey.findById(id);
    if (!doc) throw AppError.notFound('API key not found.');
    if (doc.revokedAt) return doc.toObject();
    doc.revokedAt = new Date();
    doc.revokedBy = user.id as never;
    await doc.save();
    await recordAudit({ userId: user.id, action: 'API_KEY_REVOKED', module: 'INTEGRATIONS', resource: 'ApiKey', resourceId: id, details: { name: doc.name, prefix: doc.prefix }, req });
    const { hash: _h, ...safe } = doc.toObject();
    return safe;
  }

  /** Checks the key on a request and returns the person it acts for; throws 401 or 403 otherwise */
  async authenticate(req: Request, scope: ApiKeyScope | null): Promise<{ actor: AuthenticatedUser; keyId: string; keyName: string }> {
    const raw = String(req.get('x-api-key') ?? (req.get('authorization')?.startsWith('Bearer fck_') ? req.get('authorization')!.slice(7) : '')).trim();
    if (!raw.startsWith('fck_')) throw new AppError('Send the API key in the X-API-Key header.', 401, 'API_KEY_REQUIRED');
    const doc = await ApiKey.findOne({ hash: hashOf(raw) });
    if (!doc || doc.revokedAt) throw new AppError('This API key is not valid or has been revoked.', 401, 'API_KEY_INVALID');
    if (doc.expiresAt && doc.expiresAt < new Date()) throw new AppError('This API key has expired.', 401, 'API_KEY_EXPIRED');
    // A real key that is refused is still recorded, so misuse shows in the audit log
    const refuse = async (message: string, code: string) => {
      await recordAudit({ userId: String(doc.createdBy), action: 'API_KEY_USED', module: 'INTEGRATIONS', resource: 'ApiKey', resourceId: String(doc._id), details: { key: doc.name, method: req.method, path: req.path, ok: false, error: code }, req });
      return new AppError(message, 403, code);
    };
    if (scope && !doc.scopes.includes(scope)) throw await refuse(`This key is not allowed to send ${scope.toLowerCase()} data.`, 'API_KEY_SCOPE');
    const owner = await User.findById(doc.createdBy).select('name email employeeId role status departmentId').lean();
    if (!owner || owner.status !== 'ACTIVE' || !MANAGERS.includes(owner.role)) throw await refuse('The person who created this key no longer has the right to use it. Create a new key.', 'API_KEY_OWNER_INACTIVE');
    await ApiKey.updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date() }, $inc: { useCount: 1 } });
    return {
      keyId: String(doc._id),
      keyName: doc.name,
      actor: { id: String(owner._id), name: `${owner.name} (API key "${doc.name}")`, email: owner.email, employeeId: owner.employeeId, role: owner.role, status: owner.status, departmentId: owner.departmentId ? String(owner.departmentId) : undefined } as AuthenticatedUser,
    };
  }

  /** JSON rows (objects keyed by the template's column headings) become a sheet the importers read */
  async rowsToFile(rows: unknown): Promise<{ buffer: Buffer; originalname: string }> {
    const list = z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).min(1).max(1000).parse(rows);
    const headers = [...new Set(list.flatMap((r) => Object.keys(r)))];
    const wb = new ExcelJS.Workbook();
    const sh = wb.addWorksheet('Data');
    sh.addRow(headers);
    for (const r of list) sh.addRow(headers.map((h) => (r[h] === null || r[h] === undefined ? '' : String(r[h]))));
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), originalname: 'api-request.xlsx' };
  }
}

export const apiKeyService = new ApiKeyService();
