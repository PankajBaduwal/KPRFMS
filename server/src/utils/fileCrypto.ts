import crypto from 'crypto';
import fs from 'fs';
import { env } from '../config/env.js';

/**
 * Uploaded files are encrypted at rest (addendum 5.2) with AES-256-GCM, one random IV per file.
 * Layout on disk: MAGIC (8 bytes) | IV (12) | auth tag (16) | ciphertext.
 * Files written before encryption existed have no MAGIC and are read as they are, so nothing
 * breaks; scripts/encrypt-stored-files.ts encrypts them in place when the institution is ready.
 *
 * The key is FILE_ENCRYPTION_KEY, or (when unset) derived from TWO_FACTOR_KEY, or in development
 * from JWT_SECRET. Keep it stable and backed up with the files: a lost key means lost files.
 */
const MAGIC = Buffer.from('FCENC1\0\0', 'latin1');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER = MAGIC.length + IV_BYTES + TAG_BYTES;

let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (cachedKey) return cachedKey;
  const [secret, info] = env.FILE_ENCRYPTION_KEY
    ? [env.FILE_ENCRYPTION_KEY, 'file-at-rest-v1']
    : env.TWO_FACTOR_KEY
      ? [env.TWO_FACTOR_KEY, 'file-at-rest-from-2fa-v1']
      : [env.JWT_SECRET, 'file-at-rest-dev-v1'];
  cachedKey = Buffer.from(crypto.hkdfSync('sha256', secret, 'kpriet-fms', info, 32));
  return cachedKey;
}

export const isEncryptedFile = (data: Buffer) => data.length >= HEADER && data.subarray(0, MAGIC.length).equals(MAGIC);

export function encryptFile(plain: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

/** The file's real content; plain (older) files come back unchanged. Throws if a file was tampered with. */
export function decryptFile(stored: Buffer): Buffer {
  if (!isEncryptedFile(stored)) return stored;
  const iv = stored.subarray(MAGIC.length, MAGIC.length + IV_BYTES);
  const tag = stored.subarray(MAGIC.length + IV_BYTES, HEADER);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(stored.subarray(HEADER)), decipher.final()]);
}

export async function writeEncryptedFile(fullPath: string, plain: Buffer, flag = 'wx') {
  await fs.promises.writeFile(fullPath, encryptFile(plain), { flag });
}
export function writeEncryptedFileSync(fullPath: string, plain: Buffer, flag = 'wx') {
  fs.writeFileSync(fullPath, encryptFile(plain), { flag });
}
export async function readStoredFile(fullPath: string): Promise<Buffer> {
  return decryptFile(await fs.promises.readFile(fullPath));
}
export function readStoredFileSync(fullPath: string): Buffer {
  return decryptFile(fs.readFileSync(fullPath));
}
