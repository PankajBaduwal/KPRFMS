import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { AppError } from '../utils/AppError.js';
import { PRODUCT_NAME } from '../config/brand.js';

/**
 * Requests to an address an administrator typed in. The address could point at this server's own
 * network, so it must be https and must resolve to a public address; the check is made on the
 * address actually connected to. Redirects are not followed. An ERP on the campus network is
 * allowed by naming it on the server: ERP_ALLOW_PRIVATE_HOSTS="erp.campus.local,10.0.0.5:8443".
 */
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_TRIES = 3;
const MAX_WAIT_MS = 30_000;

const privateRanges = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) privateRanges.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) privateRanges.addSubnet(a, p, 'ipv6');

export function isPrivateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return privateRanges.check(mapped, 'ipv4');
  const v = net.isIP(ip);
  if (v === 6 && /^::ffff:/i.test(ip)) return true;
  return !v || privateRanges.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

const allowedHosts = () => (process.env.ERP_ALLOW_PRIVATE_HOSTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const bare = (u: URL) => u.hostname.replace(/^\[|\]$/g, '');
const isAllowed = (u: URL) => allowedHosts().some((h) => h === u.hostname.toLowerCase() || h === u.host.toLowerCase());

/** Throws unless the address may be used; DNS is checked again when connecting */
export function checkErpUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw AppError.badRequest('Enter the full address, starting with https://');
  }
  if (u.username || u.password) throw AppError.badRequest('Put the user name and password in their own fields, not in the address.');
  if (isAllowed(u) && ['http:', 'https:'].includes(u.protocol)) return u;
  if (u.protocol !== 'https:') throw AppError.badRequest('The address must start with https://');
  if (u.hostname === 'localhost' || (net.isIP(bare(u)) && isPrivateAddress(bare(u)))) throw AppError.badRequest('This address is on a private network. The server administrator can allow it with ERP_ALLOW_PRIVATE_HOSTS.');
  return u;
}

class RetryLater extends Error {
  constructor(message: string, public waitMs?: number) {
    super(message);
  }
}

function once(u: URL, headers: Record<string, string>): Promise<unknown> {
  const trusted = isAllowed(u);
  return new Promise((resolve, reject) => {
    const lookup: net.LookupFunction = (host, options, cb) =>
      dns.lookup(host, { ...options, all: true }, (err, list) => {
        if (err) return cb(err, '', 4);
        const addresses = list as dns.LookupAddress[];
        if (!trusted && addresses.some((a) => isPrivateAddress(a.address))) return cb(Object.assign(new Error('The address points at a private network.'), { code: 'EPRIVATE' }), '', 4);
        if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, l: dns.LookupAddress[]) => void)(null, addresses);
        cb(null, addresses[0].address, addresses[0].family);
      });
    const req = (u.protocol === 'http:' ? http : https).get(u, { headers: { 'User-Agent': `${PRODUCT_NAME}/1.0`, Accept: 'application/json', ...headers }, lookup }, (res) => {
      const code = res.statusCode ?? 0;
      const fail = (e: Error) => {
        res.destroy();
        reject(e);
      };
      if (code === 429 || code >= 500) {
        const after = Number(res.headers['retry-after']);
        return fail(new RetryLater(code === 429 ? 'The other system asked us to slow down (429).' : `The other system answered with an error (${code}).`, Number.isFinite(after) ? after * 1000 : undefined));
      }
      if (code === 401 || code === 403) return fail(new Error(`The other system refused the credentials (${code}).`));
      if (code >= 300 && code < 400) return fail(new Error('The address redirects elsewhere. Enter the final address.'));
      if (code !== 200) return fail(new Error(`The other system answered with ${code}.`));
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BYTES) fail(new Error('The answer is larger than 10 MB. Use paging.'));
        else chunks.push(c);
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new Error('The other system did not answer with JSON.'));
        }
      });
    });
    const timer = setTimeout(() => req.destroy(new RetryLater('The other system did not answer within 15 seconds.')), TIMEOUT_MS);
    req.on('close', () => clearTimeout(timer));
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e instanceof RetryLater) return reject(e);
      if (e.code === 'EPRIVATE') return reject(new Error(e.message));
      if (e.code === 'ENOTFOUND') return reject(new Error('The address was not found.'));
      reject(new RetryLater(`The other system could not be reached${e.code ? ` (${e.code})` : ''}.`));
    });
  });
}

/** GET with up to three tries; waits as long as the other system asks, at most 30 seconds */
export async function erpGet(url: URL, headers: Record<string, string>, tries = MAX_TRIES): Promise<unknown> {
  checkErpUrl(url.toString());
  for (let i = 1; ; i++) {
    try {
      return await once(url, headers);
    } catch (e) {
      if (!(e instanceof RetryLater) || i >= tries) throw new AppError(e instanceof Error ? e.message : 'The request failed.', 502, 'ERP_UNAVAILABLE');
      await new Promise((r) => setTimeout(r, Math.min(e.waitMs ?? 500 * 2 ** (i - 1), MAX_WAIT_MS)));
    }
  }
}
