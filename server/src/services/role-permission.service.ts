import type { Request } from 'express';
import { z } from 'zod';
import { RolePermissionPolicy } from '../models/RolePermissionPolicy.js';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import type { AuthenticatedUser } from '../types/index.js';

/**
 * Permissions an institution may adjust per role. Each lists the roles it can be given to, the
 * default, and roles that always keep it (so nothing becomes impossible to do). Some rules are fixed
 * and deliberately not listed: appraisal marks stay confidential to the HOD, Dean and Principal; no one
 * reviews their own record; security settings stay with the administrator.
 */
const { ADMIN, PRINCIPAL, DEAN, HOD, FACULTY } = ROLES;
const LEADS = [ADMIN, PRINCIPAL, DEAN, HOD];

export const PERMISSIONS = [
  { key: 'VERIFY_RESEARCH', group: 'Verification', label: 'Verify publications, patents, copyrights and prototypes', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'VERIFY_FUNDING', group: 'Verification', label: 'Verify funded projects and consultancy', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'VERIFY_EVENTS', group: 'Verification', label: 'Verify events attended and organised', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'VERIFY_DOSSIER', group: 'Verification', label: 'Verify courses, achievements, committees, qualifications and experience', options: [PRINCIPAL, DEAN, HOD], defaults: [PRINCIPAL, DEAN, HOD], fixed: [PRINCIPAL] },
  { key: 'VERIFY_CUSTOM_ACTIVITIES', group: 'Verification', label: 'Verify entries in the institution\'s own activity forms', options: [PRINCIPAL, DEAN, HOD], defaults: [PRINCIPAL, DEAN, HOD], fixed: [PRINCIPAL] },
  { key: 'VERIFY_CONTRIBUTIONS', group: 'Verification', label: 'Verify institutional contributions', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'MANAGE_SERVICE_RECORDS', group: 'Service records', label: 'Record appointments, joining, promotions and other service orders (an HOD for their own department)', options: LEADS, defaults: [ADMIN, PRINCIPAL], fixed: [ADMIN, PRINCIPAL] },
  { key: 'MANAGE_UNITS', group: 'Service records', label: 'Maintain laboratories and centres (an HOD for their own department)', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'VERIFY_STUDENT_WORK', group: 'Verification', label: 'Verify student projects', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'MANAGE_TARGETS', group: 'Reporting', label: 'Set department and institution targets', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'REPORTS_ALL_DEPARTMENTS', group: 'Reporting', label: 'See reports for every department', options: LEADS, defaults: [ADMIN, PRINCIPAL, DEAN], fixed: [PRINCIPAL] },
  { key: 'REPORTS_OWN_DEPARTMENT', group: 'Reporting', label: 'See reports for their own department (never appraisal marks)', options: [HOD, FACULTY], defaults: [HOD], fixed: [] },
  { key: 'IMPORT_FEEDBACK', group: 'Imports', label: 'Import student feedback scores', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'IMPORT_WORKLOAD', group: 'Imports', label: 'Import teaching workload', options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
  { key: 'IMPORT_RECORDS_FOR_OTHERS', group: 'Imports', label: "Import other faculty members' records (everyone may import their own)", options: LEADS, defaults: LEADS, fixed: [PRINCIPAL] },
] as const;
export type PermissionKey = (typeof PERMISSIONS)[number]['key'];

/** Which verification permission covers each record type in the approval queue */
export const VERIFY_PERMISSION_FOR: Record<string, PermissionKey> = {
  PUBLICATION: 'VERIFY_RESEARCH',
  PATENT: 'VERIFY_RESEARCH',
  COPYRIGHT: 'VERIFY_RESEARCH',
  PROTOTYPE: 'VERIFY_RESEARCH',
  PROJECT: 'VERIFY_FUNDING',
  CONSULTANCY: 'VERIFY_FUNDING',
  ACADEMIC_ACTIVITY: 'VERIFY_EVENTS',
  ORGANISED_EVENT: 'VERIFY_EVENTS',
  FACULTY_COURSE: 'VERIFY_DOSSIER',
  FACULTY_ACHIEVEMENT: 'VERIFY_DOSSIER',
  FACULTY_COMMITTEE: 'VERIFY_DOSSIER',
  QUALIFICATION: 'VERIFY_DOSSIER',
  EXPERIENCE: 'VERIFY_DOSSIER',
  STUDENT_PROJECT: 'VERIFY_STUDENT_WORK',
  CUSTOM_ACTIVITY: 'VERIFY_CUSTOM_ACTIVITIES',
  CONTRIBUTION: 'VERIFY_CONTRIBUTIONS',
};

const def = (k: PermissionKey) => PERMISSIONS.find((p) => p.key === k)!;
export const policyInput = z.object({ grants: z.record(z.string(), z.array(z.string())) });

class RolePermissionService {
  /** Roles holding each permission now (stored choices, with the fixed roles always added) */
  async grants(): Promise<Record<PermissionKey, string[]>> {
    const doc = await RolePermissionPolicy.findOne({ key: 'default' }).lean();
    const stored = (doc?.grants ?? {}) as Record<string, string[]>;
    return Object.fromEntries(
      PERMISSIONS.map((p) => {
        const chosen = Array.isArray(stored[p.key]) ? stored[p.key].filter((r) => (p.options as readonly string[]).includes(r)) : [...p.defaults];
        return [p.key, [...new Set([...chosen, ...p.fixed])]];
      }),
    ) as Record<PermissionKey, string[]>;
  }

  async can(role: string, key: PermissionKey): Promise<boolean> {
    if (!(def(key).options as readonly string[]).includes(role)) return false;
    return (await this.grants())[key].includes(role);
  }

  async assert(user: { role: string }, key: PermissionKey, message?: string) {
    if (!(await this.can(user.role, key))) throw new AppError(message ?? `Your role does not have the "${def(key).label}" permission at this institution.`, 403, 'PERMISSION_NOT_GRANTED');
  }

  async view(user: AuthenticatedUser) {
    if (![ADMIN, PRINCIPAL].includes(user.role as never)) throw AppError.forbidden('Only the Administrator or Principal can see role permissions.');
    const doc = await RolePermissionPolicy.findOne({ key: 'default' }).lean();
    return {
      permissions: PERMISSIONS,
      grants: await this.grants(),
      fixedRules: ['Appraisal marks stay confidential to the HOD, Dean and Principal.', 'No one reviews or approves their own record.', 'Security settings, users and backups stay with the administrator.', 'The Principal always keeps every permission that can be given to them.'],
      updatedAt: doc?.updatedAt,
      updatedByName: doc?.updatedByName,
    };
  }

  async update(input: z.infer<typeof policyInput>, user: AuthenticatedUser, req?: Request) {
    if (![ADMIN, PRINCIPAL].includes(user.role as never)) throw AppError.forbidden('Only the Administrator or Principal can change role permissions.');
    const before = await this.grants();
    const next: Record<string, string[]> = {};
    for (const p of PERMISSIONS) {
      const wanted = input.grants[p.key];
      if (wanted === undefined) {
        next[p.key] = before[p.key];
        continue;
      }
      const bad = wanted.filter((r) => !(p.options as readonly string[]).includes(r));
      if (bad.length) throw AppError.badRequest(`"${p.label}" cannot be given to ${bad.join(', ')}.`);
      next[p.key] = [...new Set([...wanted, ...p.fixed])];
    }
    for (const k of Object.keys(input.grants)) if (!PERMISSIONS.some((p) => p.key === k)) throw AppError.badRequest(`Unknown permission ${k}.`);
    await RolePermissionPolicy.updateOne({ key: 'default' }, { $set: { grants: next, updatedBy: user.id, updatedByName: user.name } }, { upsert: true });
    const changed = PERMISSIONS.filter((p) => before[p.key].slice().sort().join() !== next[p.key].slice().sort().join()).map((p) => ({ permission: p.key, from: before[p.key], to: next[p.key] }));
    await recordAudit({ userId: user.id, action: 'ROLE_PERMISSIONS_CHANGED', module: 'SECURITY', resource: 'RolePermissionPolicy', details: { changed }, req });
    return this.view(user);
  }
}

export const rolePermissionService = new RolePermissionService();
