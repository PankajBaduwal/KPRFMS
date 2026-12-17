/**
 * Starts a service record for faculty who were in the system before appointments were recorded.
 * Each gets one DRAFT initial appointment filled from their profile, marked as coming from earlier
 * records. Nothing is submitted or approved, and the profile itself is not changed: someone adds
 * the order and submits it, and it is approved like any other.
 *
 *   npm run tenant:migrate-service -- --tenant CODE           shows what would be made
 *   npm run tenant:migrate-service -- --tenant CODE --apply   makes the drafts
 *   npm run tenant:migrate-service -- --tenant CODE --undo    removes drafts nobody has touched
 *
 * Running it again makes nothing twice.
 */
import './tenant-cli.js';
import dotenv from 'dotenv';
import path from 'path';
import mongoose from 'mongoose';
import { requireTenant } from '../tenancy/context.js';
import { Faculty } from '../models/Faculty.js';
import { ServiceRecord } from '../models/ServiceRecord.js';
import { SystemMasterItem, MASTER_CATEGORIES } from '../models/SystemMasterItem.js';
import { recordAudit } from '../audit/auditLogger.js';
import '../models/index.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export async function migrateService(apply: boolean) {
  const [faculty, done, classes] = await Promise.all([
    Faculty.find({}).select('name employeeId userId departmentId designation facultyCategory employment createdAt').lean(),
    ServiceRecord.distinct('facultyId'),
    SystemMasterItem.find({ category: MASTER_CATEGORIES.FACULTY_CATEGORY, isActive: true }).distinct('code'),
  ]);
  const have = new Set(done.map(String));
  const out = { faculty: faculty.length, alreadyRecorded: 0, drafts: 0, skipped: [] as string[], unconfirmedDates: 0 };
  const docs: object[] = [];
  for (const f of faculty) {
    if (have.has(String(f._id))) {
      out.alreadyRecorded++;
      continue;
    }
    const joined = f.employment?.joiningDate ? new Date(f.employment.joiningDate) : null;
    if (!joined || !f.departmentId || !f.userId) {
      out.skipped.push(`${f.employeeId}: ${!joined ? 'no joining date' : !f.departmentId ? 'no department' : 'no account'}`);
      continue;
    }
    // The profile fills the joining date with the day it was made when nobody entered one
    const made = (f as { createdAt?: Date }).createdAt;
    const guessed = Boolean(made && Math.abs(+joined - +new Date(made)) < 86_400_000);
    if (guessed) out.unconfirmedDates++;
    out.drafts++;
    const _id = new mongoose.Types.ObjectId();
    docs.push({
      _id,
      groupId: _id,
      kind: 'INITIAL_APPOINTMENT',
      facultyId: f._id,
      userId: f.userId,
      departmentId: f.departmentId,
      facultyName: f.name,
      employeeId: f.employeeId,
      designation: f.designation,
      classification: f.facultyCategory && classes.includes(f.facultyCategory) ? f.facultyCategory : undefined,
      effectiveDate: joined,
      remarks: `Filled from the profile; not verified.${guessed ? ' The date is the day the profile was made, so check it against the order.' : ''}`,
      status: 'DRAFT',
      source: 'MIGRATION',
      createdByName: 'Earlier records',
      history: [{ action: 'CREATED', to: 'DRAFT', byName: 'Earlier records', role: 'SYSTEM', at: new Date() }],
    });
  }
  if (apply && docs.length) {
    await ServiceRecord.insertMany(docs as never);
    await recordAudit({ action: 'SERVICE_RECORDS_MIGRATED', module: 'SERVICE_RECORDS', resource: 'ServiceRecord', details: { drafts: docs.length } } as never);
  }
  return out;
}

/** Removes only drafts that are exactly as the migration made them */
export async function undoServiceMigration() {
  const r = await ServiceRecord.deleteMany({ source: 'MIGRATION', status: 'DRAFT', version: 1, history: { $size: 1 } } as never);
  await recordAudit({ action: 'SERVICE_MIGRATION_UNDONE', module: 'SERVICE_RECORDS', resource: 'ServiceRecord', details: { removed: r.deletedCount } } as never);
  return r.deletedCount;
}

async function main() {
  const { code } = requireTenant();
  const [apply, undo] = ['--apply', '--undo'].map((f) => process.argv.includes(f));
  if (apply && undo) throw new Error('Use --apply or --undo, not both.');
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/kpriet-fms');
  try {
    if (undo) console.log(`[SERVICE] ${code}: ${await undoServiceMigration()} untouched drafts removed`);
    else console.log(`[SERVICE] ${code}: ${JSON.stringify(await migrateService(apply), null, 2)}${apply ? '' : '\nNothing was saved. Add --apply to make these drafts.'}`);
  } finally {
    await mongoose.disconnect();
  }
}

// Run only when invoked directly (the tests import the functions)
if (process.argv[1] && /tenant-migrate-service/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
