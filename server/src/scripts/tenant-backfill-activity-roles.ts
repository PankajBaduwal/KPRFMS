/**
 * Gives an institution's existing academic activities their Phase 4 role (attended, presented,
 * organised or resource person), worked out from the older free-text participation type and role
 * ("Resource Person", "Coordinator", "Presented Paper", ...). Without it, older records count as
 * attended in the role summaries.
 *
 * Only records without a role are touched, so running it again is safe. Status, verification and
 * everything else on the record stay as they are; no notifications are sent.
 *
 *   npm run tenant:backfill-activity-roles -- --tenant demo [--dry-run]
 */
import './tenant-cli.js';
import dotenv from 'dotenv';
import path from 'path';
import mongoose from 'mongoose';
import { requireTenant } from '../tenancy/context.js';
import { AcademicActivity, roleFromLegacy, type ParticipationRole } from '../models/AcademicActivity.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import '../models/index.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const dryRun = process.argv.includes('--dry-run');

async function main() {
  const { code } = requireTenant();
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/kpriet-fms');
  try {
    const rows = await AcademicActivity.find({ participationRole: { $exists: false } }).select('activityType participationType role paperPresented').lean();
    const byRole: Record<ParticipationRole, number> = { ATTENDED: 0, PRESENTED: 0, ORGANISED: 0, RESOURCE_PERSON: 0 };
    const ops = rows.map((r) => {
      const role = roleFromLegacy(r);
      byRole[role]++;
      return { updateOne: { filter: { _id: r._id, participationRole: { $exists: false } }, update: { $set: { participationRole: role } } } };
    });
    if (dryRun || ops.length === 0) {
      console.log(`[ACTIVITY ROLES] ${code}: ${ops.length} record(s) without a role; would set ${JSON.stringify(byRole)}${dryRun ? ' (dry run)' : ''}`);
      return;
    }
    // Keep each record's last-updated date: only the derived role is added
    const res = await AcademicActivity.bulkWrite(ops, { ordered: false, timestamps: false } as never);
    const admin = await User.findOne({ role: 'ADMIN' }).sort({ createdAt: 1 }).select('_id').lean();
    await AuditLog.create({ userId: admin?._id, action: 'ACTIVITY_ROLES_BACKFILLED', module: 'ACTIVITIES', details: { updated: res.modifiedCount, byRole }, ipAddress: 'script', userAgent: 'tenant-backfill-activity-roles' } as never);
    console.log(`[ACTIVITY ROLES] ${code}: set the role on ${res.modifiedCount} record(s): ${JSON.stringify(byRole)}`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((e) => {
  console.error('[ACTIVITY ROLES] failed:', e);
  process.exit(1);
});
