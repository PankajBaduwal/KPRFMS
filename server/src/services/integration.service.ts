import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import { IntegrationSetting, INTEGRATION_PROVIDERS, type IntegrationProvider, type IIntegrationSetting } from '../models/Governance.js';
import { CitationProfile } from '../models/CitationProfile.js';
import { PartnerInstitution, normalizeInstitutionName } from '../models/PartnerInstitution.js';
import { Faculty } from '../models/Faculty.js';
import { AppError } from '../utils/AppError.js';
import { encryptSecret, decryptSecret } from '../utils/totp.js';
import { recordAudit } from '../audit/auditLogger.js';
import { PRODUCT_NAME } from '../config/brand.js';
import { logger } from '../utils/logger.js';

/**
 * Connections to outside scholarly sources (addendum A4 and section 5.2).
 *  - Crossref, ORCID and ROR are public: they can be switched off, and calls are counted.
 *  - Scopus and Web of Science need the institution's own licence: an API key is stored sealed and never
 *    shown again. A sync adds dated snapshots to each faculty member's author profile in that database
 *    (the two are never added together); entering figures by hand with proof stays available.
 *  - QS has no open API: rankings come from the institution's licensed export file.
 */

type Actor = { id: string; name?: string; role: string };
const EDITORS = ['ADMIN', 'PRINCIPAL'];
const TIMEOUT_MS = 15_000;
const USER_AGENT = `${PRODUCT_NAME}/1.0 (Faculty Management System)`;

export const PROVIDER_INFO: Record<IntegrationProvider, { label: string; kind: 'PUBLIC' | 'LICENSED_API' | 'LICENSED_FILE'; use: string; needsKey: boolean; defaultEnabled: boolean }> = {
  CROSSREF: { label: 'Crossref', kind: 'PUBLIC', use: 'Fills publication details from a DOI.', needsKey: false, defaultEnabled: true },
  ORCID: { label: 'ORCID', kind: 'PUBLIC', use: "Lists the works on a researcher's public ORCID record for import.", needsKey: false, defaultEnabled: true },
  ROR: { label: 'Research Organization Registry (ROR)', kind: 'PUBLIC', use: 'Finds partner institutions with their standard names, country and ROR ID.', needsKey: false, defaultEnabled: true },
  SCOPUS: { label: 'Scopus (Elsevier)', kind: 'LICENSED_API', use: "Adds dated citation, document and h-index figures to each faculty member's Scopus author profile.", needsKey: true, defaultEnabled: false },
  WOS: { label: 'Web of Science (Clarivate)', kind: 'LICENSED_API', use: "Adds dated citation, document and h-index figures to each faculty member's Web of Science profile.", needsKey: true, defaultEnabled: false },
  QS: { label: 'QS World University Rankings', kind: 'LICENSED_FILE', use: 'Imports ranking positions or bands for partner institutions from your licensed QS export file.', needsKey: false, defaultEnabled: false },
};

export const integrationInput = z.object({
  enabled: z.boolean(),
  apiKey: z.string().trim().min(8).max(500).optional(),
  clearApiKey: z.boolean().optional(),
  licenceReference: z.string().trim().max(200).optional(),
  licenceExpires: z.coerce.date().nullable().optional(),
  dailyLimit: z.number().int().min(0).max(1_000_000).optional(),
  autoSyncDays: z.number().int().min(0).max(365).optional(),
});

export const qsImportInput = z.object({
  edition: z.number().int().min(2004).max(2100),
  csv: z.string().min(5).max(2_000_000),
  apply: z.boolean().default(false),
});

const today = () => new Date().toISOString().slice(0, 10);
const scopusBase = () => (process.env.SCOPUS_API_BASE || 'https://api.elsevier.com').replace(/\/$/, '');
const wosBase = () => (process.env.WOS_API_BASE || 'https://api.clarivate.com/apis/wos-starter/v1').replace(/\/$/, '');

function view(provider: IntegrationProvider, s: (Partial<IIntegrationSetting> & { apiKeyHint?: string }) | null) {
  const info = PROVIDER_INFO[provider];
  return {
    provider,
    ...info,
    enabled: s?.enabled ?? info.defaultEnabled,
    hasKey: Boolean(s?.apiKeyHint),
    keyHint: s?.apiKeyHint ? `••••${s.apiKeyHint}` : undefined,
    licenceReference: s?.licenceReference,
    licenceExpires: s?.licenceExpires,
    dailyLimit: s?.dailyLimit ?? 0,
    usedToday: s?.usage?.day === today() ? s.usage.count : 0,
    autoSyncDays: s?.autoSyncDays ?? 0,
    lastSyncAt: s?.lastSyncAt,
    lastSyncSummary: s?.lastSyncSummary,
    lastError: s?.lastError,
    updatedByName: s?.updatedByName,
    updatedAt: s?.updatedAt,
  };
}

/** h-index from per-document citation counts */
export function hIndexOf(counts: number[]): number {
  const sorted = [...counts].sort((x, y) => y - x);
  let h = 0;
  while (h < sorted.length && sorted[h] >= h + 1) h++;
  return h;
}

/** A small CSV reader (quoted fields, commas, CRLF) for licensed export files */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

class IntegrationService {
  assertEditor(user: Actor) {
    if (!EDITORS.includes(user.role)) throw AppError.forbidden('Only the Principal or an administrator can manage integrations.');
  }

  async list() {
    const rows = await IntegrationSetting.find().lean();
    return INTEGRATION_PROVIDERS.map((p) => view(p, rows.find((r) => r.provider === p) ?? null));
  }

  async update(provider: string, input: z.infer<typeof integrationInput>, user: Actor, req?: Request) {
    this.assertEditor(user);
    if (!(INTEGRATION_PROVIDERS as readonly string[]).includes(provider)) throw AppError.notFound('Unknown integration.');
    const p = provider as IntegrationProvider;
    const info = PROVIDER_INFO[p];
    if (input.apiKey && !info.needsKey) throw AppError.badRequest(`${info.label} does not use an API key.`);
    const existing = await IntegrationSetting.findOne({ provider: p }).select('+apiKeyEnc');
    const doc = existing ?? new IntegrationSetting({ provider: p, enabled: info.defaultEnabled });
    const before = { enabled: doc.enabled, hasKey: Boolean(doc.apiKeyHint), dailyLimit: doc.dailyLimit, autoSyncDays: doc.autoSyncDays, licenceReference: doc.licenceReference };
    if (input.apiKey) {
      doc.apiKeyEnc = encryptSecret(input.apiKey);
      doc.apiKeyHint = input.apiKey.slice(-4);
    } else if (input.clearApiKey) {
      doc.apiKeyEnc = undefined;
      doc.apiKeyHint = undefined;
    }
    if (input.enabled && info.needsKey && !doc.apiKeyEnc) throw AppError.badRequest(`Store your institution's ${info.label} API key before switching it on.`);
    doc.enabled = input.enabled;
    if (input.licenceReference !== undefined) doc.licenceReference = input.licenceReference || undefined;
    if (input.licenceExpires !== undefined) doc.licenceExpires = input.licenceExpires ?? undefined;
    if (input.dailyLimit !== undefined) doc.dailyLimit = input.dailyLimit;
    if (input.autoSyncDays !== undefined) {
      if (input.autoSyncDays > 0 && info.kind !== 'LICENSED_API') throw AppError.badRequest(`${info.label} has nothing to sync automatically.`);
      doc.autoSyncDays = input.autoSyncDays;
    }
    doc.updatedBy = new Types.ObjectId(user.id);
    doc.updatedByName = user.name;
    await doc.save();
    const after = { enabled: doc.enabled, hasKey: Boolean(doc.apiKeyHint), dailyLimit: doc.dailyLimit, autoSyncDays: doc.autoSyncDays, licenceReference: doc.licenceReference };
    // The key itself never goes into the audit log
    await recordAudit({ userId: user.id, action: 'INTEGRATION_UPDATED', module: 'INTEGRATIONS', resource: 'IntegrationSetting', resourceId: String(doc._id), details: { provider: p, keyChanged: Boolean(input.apiKey || input.clearApiKey) }, previousState: before, newState: after, req } as any);
    return view(p, doc.toObject());
  }

  /** Throws when the institution switched a provider off; counts the calls against the daily limit */
  async consume(provider: IntegrationProvider, calls = 1) {
    const s = await IntegrationSetting.findOne({ provider }).lean();
    const info = PROVIDER_INFO[provider];
    const enabled = s?.enabled ?? info.defaultEnabled;
    if (!enabled) throw new AppError(`${info.label} is switched off for this institution. An administrator can switch it on under Integrations.`, 403, 'INTEGRATION_DISABLED');
    const day = today();
    const used = s?.usage?.day === day ? s.usage.count : 0;
    if (s?.dailyLimit && used + calls > s.dailyLimit) throw new AppError(`Today's ${info.label} limit of ${s.dailyLimit} calls has been reached. Try again tomorrow.`, 429, 'INTEGRATION_LIMIT');
    await IntegrationSetting.updateOne({ provider }, { $set: { provider, 'usage.day': day, 'usage.count': used + calls }, $setOnInsert: { enabled: info.defaultEnabled } }, { upsert: true });
  }

  private async key(provider: 'SCOPUS' | 'WOS') {
    const s = await IntegrationSetting.findOne({ provider }).select('+apiKeyEnc').lean();
    if (!s?.enabled) throw new AppError(`${PROVIDER_INFO[provider].label} is not switched on.`, 409, 'INTEGRATION_DISABLED');
    if (!s.apiKeyEnc) throw new AppError(`No ${PROVIDER_INFO[provider].label} API key is stored.`, 409, 'INTEGRATION_NO_KEY');
    return decryptSecret(s.apiKeyEnc);
  }

  private async getJson(url: string, headers: Record<string, string>, label: string) {
    let res: globalThis.Response;
    try {
      res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new Error(`${label} could not be reached`);
    }
    if (res.status === 401 || res.status === 403) throw new Error(`${label} refused the API key (${res.status}); check the licence and key`);
    if (res.status === 404) throw new Error(`${label} has no author with this ID`);
    if (res.status === 429) throw new Error(`${label} rate limit reached`);
    if (!res.ok) throw new Error(`${label} answered ${res.status}`);
    return (await res.json()) as any;
  }

  /** Scopus Author Retrieval API (metrics view) */
  private async scopusMetrics(authorId: string, apiKey: string) {
    await this.consume('SCOPUS');
    const data = await this.getJson(`${scopusBase()}/content/author/author_id/${encodeURIComponent(authorId)}?view=METRICS`, { 'X-ELS-APIKey': apiKey }, 'Scopus');
    const r = data?.['author-retrieval-response']?.[0] ?? data?.['author-retrieval-response'];
    const core = r?.coredata ?? {};
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : NaN);
    const documents = num(core['document-count']);
    const citations = num(core['citation-count']);
    const hIndex = num(r?.['h-index']);
    if ([documents, citations, hIndex].some((n) => Number.isNaN(n))) throw new Error('Scopus returned no metrics for this author');
    return { documents, citations, hIndex, coverageNote: 'Scopus Author Retrieval API (metrics view). Citations by year are not supplied by this call and are not inferred.' };
  }

  /** Web of Science Starter API: documents by author identifier, with their Web of Science citation counts */
  private async wosMetrics(researcherId: string, apiKey: string) {
    const counts: number[] = [];
    let total = 0;
    for (let page = 1; page <= 20; page++) {
      await this.consume('WOS');
      const data = await this.getJson(`${wosBase()}/documents?db=WOS&q=${encodeURIComponent(`AI=(${researcherId})`)}&limit=50&page=${page}`, { 'X-ApiKey': apiKey }, 'Web of Science');
      total = Number(data?.metadata?.total ?? 0);
      const hits: any[] = data?.hits ?? [];
      for (const h of hits) {
        const c = (h?.citations ?? []).find((x: any) => String(x?.db ?? '').toUpperCase() === 'WOS');
        counts.push(Number(c?.count ?? 0) || 0);
      }
      if (!hits.length || counts.length >= total) break;
    }
    return {
      documents: total,
      citations: counts.reduce((t, n) => t + n, 0),
      hIndex: hIndexOf(counts),
      coverageNote: `Web of Science Starter API, Core Collection. Citations and h-index worked out from ${counts.length} documents${counts.length < total ? ` of ${total} (the rest were beyond the page limit)` : ''}.`,
    };
  }

  /** Adds a dated snapshot to every profile of the source (or one faculty member's) from the licensed API */
  async syncCitations(provider: 'SCOPUS' | 'WOS', opts: { facultyId?: string }, user: Actor | null, req?: Request) {
    if (user) this.assertEditor(user);
    const apiKey = await this.key(provider);
    const q: Record<string, unknown> = { source: provider };
    if (opts.facultyId) {
      if (!Types.ObjectId.isValid(opts.facultyId)) throw AppError.badRequest('Invalid faculty.');
      q.facultyId = new Types.ObjectId(opts.facultyId);
    }
    const profiles = await CitationProfile.find(q as never);
    const names = new Map((await Faculty.find({ _id: { $in: profiles.map((p) => p.facultyId) } }).select('name').lean()).map((f) => [String(f._id), f.name]));
    const label = PROVIDER_INFO[provider].label;
    const summary = { checked: 0, added: 0, unchanged: 0, failed: [] as Array<{ faculty: string; error: string }> };
    let stopped = '';
    for (const p of profiles) {
      if (!p.authorIdentifier) continue;
      summary.checked++;
      try {
        const m = provider === 'SCOPUS' ? await this.scopusMetrics(p.authorIdentifier, apiKey) : await this.wosMetrics(p.authorIdentifier, apiKey);
        const last = [...p.snapshots].sort((x, y) => +new Date(y.asOf) - +new Date(x.asOf))[0];
        if (last && last.method === 'API' && last.documents === m.documents && last.citations === m.citations && last.hIndex === m.hIndex) {
          summary.unchanged++;
          continue;
        }
        p.snapshots.push({
          asOf: new Date(),
          documents: m.documents,
          citations: m.citations,
          hIndex: m.hIndex,
          byYear: [],
          method: 'API',
          evidenceUrl: p.profileUrl,
          coverageNote: m.coverageNote,
          enteredBy: new Types.ObjectId(user?.id ?? p.facultyId),
          enteredByName: user ? `${user.name ?? 'Administrator'} via ${label} sync` : `Scheduled ${label} sync`,
          enteredAt: new Date(),
          // Figures taken straight from the licensed source count as verified; corrections stay possible
          verification: 'VERIFIED',
          verifiedByName: `${label} (licensed API)`,
          verifiedAt: new Date(),
        } as never);
        await p.save();
        summary.added++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (e instanceof AppError && (e.code === 'INTEGRATION_LIMIT' || e.code === 'INTEGRATION_DISABLED')) {
          stopped = msg;
          break;
        }
        summary.failed.push({ faculty: names.get(String(p.facultyId)) ?? String(p.facultyId), error: msg });
      }
    }
    const text = `${summary.checked} profile${summary.checked === 1 ? '' : 's'} checked, ${summary.added} updated, ${summary.unchanged} unchanged, ${summary.failed.length} failed${stopped ? `; stopped: ${stopped}` : ''}`;
    await IntegrationSetting.updateOne({ provider }, { $set: { lastSyncAt: new Date(), lastSyncSummary: text, lastError: summary.failed[0]?.error ?? (stopped || undefined) } });
    await recordAudit({ userId: user?.id, action: 'CITATION_SYNC_RUN', module: 'INTEGRATIONS', resource: 'CitationProfile', details: { provider, ...summary, stopped, scheduled: !user }, req } as any);
    if (!user) logger.info(`${label} sync: ${text}`);
    return { ...summary, stopped: stopped || undefined, summary: text };
  }

  /** Scheduled syncs that are due (called once a day per institution) */
  async runDueSyncs(now = new Date()) {
    const due = await IntegrationSetting.find({ provider: { $in: ['SCOPUS', 'WOS'] }, enabled: true, autoSyncDays: { $gt: 0 } }).lean();
    const out: string[] = [];
    for (const s of due) {
      if (s.lastSyncAt && now.getTime() - new Date(s.lastSyncAt).getTime() < s.autoSyncDays * 86_400_000 - 3_600_000) continue;
      try {
        const r = await this.syncCitations(s.provider as 'SCOPUS' | 'WOS', {}, null);
        out.push(`${s.provider}: ${r.summary}`);
      } catch (e) {
        await IntegrationSetting.updateOne({ provider: s.provider }, { $set: { lastError: e instanceof Error ? e.message : String(e) } });
        out.push(`${s.provider}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return out;
  }

  /**
   * QS rankings from the institution's licensed export: columns for institution name, rank and/or band,
   * and optionally country. Matched to partner institutions by name or alias; other editions are kept.
   */
  async importQs(input: z.infer<typeof qsImportInput>, user: Actor, req?: Request) {
    this.assertEditor(user);
    const s = await IntegrationSetting.findOne({ provider: 'QS' }).lean();
    if (!s?.enabled) throw new AppError('Switch on QS under Integrations before importing.', 409, 'INTEGRATION_DISABLED');
    const rows = parseCsv(input.csv);
    if (rows.length < 2) throw AppError.badRequest('The file has no rows under its header.');
    const header = rows[0].map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
    const col = (...names: string[]) => header.findIndex((h) => names.some((n) => h === n || h.includes(n)));
    const nameCol = col('institution', 'university', 'name');
    const rankCol = col('rank', 'position');
    const countryCol = col('country', 'location');
    if (nameCol < 0 || rankCol < 0) throw AppError.badRequest('The file needs an institution name column and a rank column.');
    if (rows.length > 20_001) throw AppError.badRequest('At most 20,000 rows can be imported at once.');

    const partners = await PartnerInstitution.find().select('name normalizedName normalizedAliases country qsRankings').lean();
    const byName = new Map<string, (typeof partners)[number]>();
    for (const p of partners) {
      byName.set(p.normalizedName, p);
      for (const a of p.normalizedAliases ?? []) if (!byName.has(a)) byName.set(a, p);
    }
    const matched: Array<{ partnerId: string; partner: string; sourceName: string; rank?: number; band?: string; previous?: string }> = [];
    const problems: Array<{ row: number; name: string; problem: string }> = [];
    let unmatched = 0;
    const seen = new Set<string>();
    rows.slice(1).forEach((r, i) => {
      const name = r[nameCol] ?? '';
      const raw = (r[rankCol] ?? '').replace(/^=/, '').replace(/\s/g, '');
      if (!name) return;
      const p = byName.get(normalizeInstitutionName(name));
      if (!p) {
        unmatched++;
        return;
      }
      let rank: number | undefined;
      let band: string | undefined;
      if (/^\d{1,4}$/.test(raw)) rank = Number(raw);
      else if (/^\d{1,4}(-\d{1,4}|\+)$/.test(raw)) band = raw;
      else {
        problems.push({ row: i + 2, name, problem: `"${r[rankCol] ?? ''}" is not a rank or band` });
        return;
      }
      // Partners store ISO two-letter codes; compare only when the file uses them too
      const fileCountry = countryCol >= 0 ? (r[countryCol] ?? '') : '';
      if (/^[A-Za-z]{2}$/.test(fileCountry) && p.country && fileCountry.toUpperCase() !== String(p.country).toUpperCase()) {
        problems.push({ row: i + 2, name, problem: `country ${r[countryCol]} does not match ${p.country}; not imported` });
        return;
      }
      if (seen.has(String(p._id))) return;
      seen.add(String(p._id));
      const prev = (p.qsRankings ?? []).find((q) => q.edition === input.edition);
      matched.push({ partnerId: String(p._id), partner: p.name, sourceName: name, rank, band, previous: prev ? String(prev.rank ?? prev.band) : undefined });
    });

    if (input.apply) {
      for (const m of matched) {
        await PartnerInstitution.updateOne({ _id: new Types.ObjectId(m.partnerId) }, { $pull: { qsRankings: { edition: input.edition } } } as never);
        await PartnerInstitution.updateOne({ _id: new Types.ObjectId(m.partnerId) }, { $push: { qsRankings: { edition: input.edition, ...(m.rank ? { rank: m.rank } : { band: m.band }) } } } as never);
      }
      await this.consume('QS');
      await IntegrationSetting.updateOne({ provider: 'QS' }, { $set: { lastSyncAt: new Date(), lastSyncSummary: `QS ${input.edition}: ${matched.length} partner institutions updated from ${rows.length - 1} rows` } });
      await recordAudit({ userId: user.id, action: 'QS_RANKINGS_IMPORTED', module: 'INTEGRATIONS', resource: 'PartnerInstitution', details: { edition: input.edition, rows: rows.length - 1, updated: matched.length, problems: problems.length }, req } as any);
    }
    return { edition: input.edition, rows: rows.length - 1, matched, unmatched, problems: problems.slice(0, 200), applied: input.apply };
  }
}

export const integrationService = new IntegrationService();
