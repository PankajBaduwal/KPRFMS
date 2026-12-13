// Encrypts files that were stored before encryption at rest existed (uploads and the document
// vault of every institution). Dry run by default; pass --apply to write. Files already encrypted
// are skipped, so it is safe to run again. Back up the storage folder and keep the key first.
//   npm run files:encrypt            (shows what would change)
//   npm run files:encrypt -- --apply (encrypts in place)
import fs from 'fs';
import path from 'path';
import { fileStorageRoot } from '../tenancy/files.js';
import { encryptFile, decryptFile, isEncryptedFile } from '../utils/fileCrypto.js';

const apply = process.argv.includes('--apply');
const tenantsDir = path.join(fileStorageRoot(), 'storage', 'tenants');
let plain = 0;
let done = 0;
let already = 0;
let failed = 0;

function walk(dir: string) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walk(full);
      continue;
    }
    if (!ent.isFile()) continue;
    const data = fs.readFileSync(full);
    if (isEncryptedFile(data)) {
      already++;
      continue;
    }
    plain++;
    if (!apply) continue;
    try {
      const sealed = encryptFile(data);
      // Check before replacing: the sealed file must open back to the same bytes
      if (!decryptFile(sealed).equals(data)) throw new Error('round trip mismatch');
      const tmp = `${full}.enc-tmp`;
      fs.writeFileSync(tmp, sealed, { flag: 'wx' });
      fs.renameSync(tmp, full);
      done++;
    } catch (e) {
      failed++;
      console.error(`  could not encrypt ${full}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

const codes = fs.existsSync(tenantsDir) ? fs.readdirSync(tenantsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
for (const code of codes) {
  // Branding (logos) stays plain: it is shown on public sign-in pages
  for (const sub of ['uploads', 'secure_documents']) walk(path.join(tenantsDir, code, sub));
}
console.log(`${codes.length} institution folder(s): ${already} already encrypted, ${plain} plain${apply ? `, ${done} encrypted now, ${failed} failed` : ' (dry run: pass --apply to encrypt)'}`);
if (failed) process.exit(1);
