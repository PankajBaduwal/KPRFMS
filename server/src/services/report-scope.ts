/**
 * Who may report on what. Shared by accreditation reports, approved report snapshots and the
 * performance tracker.
 *   - Administrator, Principal and Dean: any department, or the whole institution
 *   - HOD: their own department only
 *   - A faculty member named accreditation coordinator (a delegation in force): the departments
 *     named in it, for accreditation reports and their snapshots only
 * Everyone else is refused.
 */
import { Types } from 'mongoose';
import { ROLES } from '../permissions/roles.js';
import { AppError } from '../utils/AppError.js';
import { Department } from '../models/Department.js';
import { Program } from '../models/Program.js';
import { Faculty } from '../models/Faculty.js';
import { delegationService, hodDepartmentId } from './delegation.service.js';
import { rolePermissionService } from './role-permission.service.js';
import type { AuthenticatedUser } from '../types/index.js';
import type { FacultyLite } from './report-items.js';

export const INSTITUTION_WIDE: string[] = [ROLES.ADMIN, ROLES.PRINCIPAL, ROLES.DEAN];

export interface ReportScope {
  departmentId?: string;
  departmentName: string;
  programmeId?: string;
  programmeName?: string;
  /** How the requester is allowed: their role, or a coordinator delegation */
  via: 'ROLE' | 'COORDINATOR';
}

/** Departments the user may report on; null means every department */
export async function reportableDepartments(user: AuthenticatedUser, purpose: 'ACCREDITATION' | 'GENERAL'): Promise<string[] | null> {
  // Which roles see every department, or their own, is the institution's choice (role permissions)
  const grants = await rolePermissionService.grants();
  if (grants.REPORTS_ALL_DEPARTMENTS.includes(user.role)) return null;
  const own = new Set<string>();
  if (grants.REPORTS_OWN_DEPARTMENT.includes(user.role)) {
    if (user.role === ROLES.HOD) {
      const d = await hodDepartmentId(user.id);
      if (d) own.add(String(d));
    } else if (user.role === ROLES.FACULTY) {
      const f = await Faculty.findOne({ userId: user.id }).select('departmentId').lean();
      if (f?.departmentId) own.add(String(f.departmentId));
    }
  }
  if (purpose === 'ACCREDITATION' && user.role === ROLES.FACULTY) for (const d of await delegationService.coordinatorDepartments(user.id)) own.add(String(d));
  return [...own];
}

/** True when the user reports across the whole institution */
export async function seesWholeInstitution(user: AuthenticatedUser) {
  return (await rolePermissionService.grants()).REPORTS_ALL_DEPARTMENTS.includes(user.role);
}

export async function resolveScope(
  user: AuthenticatedUser,
  wanted: { departmentId?: string; programmeId?: string },
  purpose: 'ACCREDITATION' | 'GENERAL'
): Promise<ReportScope> {
  const allowed = await reportableDepartments(user, purpose);
  if (allowed && allowed.length === 0) {
    throw AppError.forbidden(
      purpose === 'ACCREDITATION'
        ? 'Only the Principal, Dean, administrator, HODs and named accreditation coordinators can prepare these reports.'
        : 'Only the Principal, Dean, administrator and HODs can see these reports.'
    );
  }
  let departmentId = wanted.departmentId;
  let programmeName: string | undefined;
  if (wanted.programmeId) {
    if (!Types.ObjectId.isValid(wanted.programmeId)) throw AppError.badRequest('Invalid programme.');
    const p = await Program.findById(wanted.programmeId).select('name code departmentId').lean();
    if (!p) throw AppError.notFound('Programme not found.');
    if (departmentId && departmentId !== String(p.departmentId)) throw AppError.badRequest('That programme belongs to another department.');
    departmentId = String(p.departmentId);
    programmeName = `${p.name} (${p.code})`;
  }
  if (!departmentId && allowed) {
    if (allowed.length === 1) departmentId = allowed[0];
    else throw AppError.badRequest('Choose one of your departments.');
  }
  if (departmentId) {
    if (!Types.ObjectId.isValid(departmentId)) throw AppError.badRequest('Invalid department.');
    if (allowed && !allowed.includes(departmentId)) throw AppError.forbidden('You cannot report on that department.');
  }
  const dept = departmentId ? await Department.findById(departmentId).select('name code').lean() : null;
  if (departmentId && !dept) throw AppError.notFound('Department not found.');
  return {
    departmentId,
    departmentName: dept ? `${dept.name} (${dept.code})` : 'Whole institution',
    programmeId: wanted.programmeId,
    programmeName,
    via: INSTITUTION_WIDE.includes(user.role) || user.role === ROLES.HOD ? 'ROLE' : 'COORDINATOR',
  };
}

/** Faculty in the scope (a department, or everyone) */
export async function facultyIn(scope: Pick<ReportScope, 'departmentId'>): Promise<FacultyLite[]> {
  const q = scope.departmentId ? { departmentId: new Types.ObjectId(scope.departmentId) } : {};
  const rows = await Faculty.find(q as never).select('name employeeId designation departmentId').sort({ name: 1 }).lean();
  return rows.map((f) => ({ _id: f._id as Types.ObjectId, name: f.name, employeeId: f.employeeId, designation: f.designation, departmentId: f.departmentId as Types.ObjectId | undefined }));
}
