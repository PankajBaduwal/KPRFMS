import { Faculty } from '../models/Faculty.js';
import { AppError } from '../utils/AppError.js';

/**
 * Once a person has approved service records, their designation, department, classification and
 * employment type come from those records. Other screens and imports may not overwrite them.
 */
export async function assertNotServiceManaged(filter: Record<string, unknown>, what: string[]) {
  if (!what.length) return;
  const f = await Faculty.findOne({ ...filter, 'employment.serviceManaged': true } as never).select('name').lean();
  if (f) throw new AppError(`${f.name} has approved service records, so the ${what.join(' and ')} can only be changed with an order under Appointment & Service.`, 409, 'SERVICE_RECORD_REQUIRED');
}
