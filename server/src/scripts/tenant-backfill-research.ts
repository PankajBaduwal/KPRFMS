/**
 * Links an institution's existing research records to the Phase 2 structure:
 *   publications -> one shared record per paper (matched by DOI), authors and indexing from the old fields
 *   patents      -> duplicate key (jurisdiction + application number) and linked inventors
 *   copyrights   -> duplicate key (registration number) and linked contributors
 *
 * Only records not yet linked are touched, so running it again is safe. Nothing is verified or
 * un-verified by it, and no notifications are sent.
 *
 *   npm run tenant:backfill-research -- --tenant demo [--dry-run]
 */
import './tenant-cli.js';
import dotenv from 'dotenv';
import path from 'path';
import mongoose from 'mongoose';
import { requireTenant } from '../tenancy/context.js';
import { User } from '../models/User.js';
import { Publication } from '../models/Publication.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { researchRecordService } from '../services/research-record.service.js';
import '../models/index.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const dryRun = process.argv.includes('--dry-run');

async function main() {
  const { code } = requireTenant();
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/kpriet-fms');
  try {
    const pending = {
      publications: await Publication.countDocuments({ canonicalId: { $exists: false } }),
      patents: await Patent.countDocuments({ $or: [{ familyKey: { $exists: false } }, { inventorMix: { $exists: false } }] }),
      copyrights: await Copyright.countDocuments({ $or: [{ registrationKey: { $exists: false } }, { contributorMix: { $exists: false } }] }),
    };
    if (dryRun) {
      console.log(`[RESEARCH BACKFILL] ${code}: would link ${JSON.stringify(pending)} (dry run)`);
      return;
    }
    // Recorded as the action of the institution's administrator
    const admin = await User.findOne({ role: 'ADMIN' }).sort({ createdAt: 1 }).select('_id').lean();
    if (!admin) throw new Error('No administrator account in this institution.');
    const result = await researchRecordService.backfill(String(admin._id));
    console.log(`[RESEARCH BACKFILL] ${code}: before ${JSON.stringify(pending)} -> ${JSON.stringify(result)}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && /tenant-backfill-research/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
