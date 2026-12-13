import { Types } from 'mongoose';
import { integrationService } from './integration.service.js';
import type { Request } from 'express';
import {
  PartnerInstitution,
  normalizeInstitutionName,
  type IPartnerInstitution,
  type IQsRanking,
  type PartnerType,
} from '../models/PartnerInstitution.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from '../audit/auditLogger.js';
import { logger } from '../utils/logger.js';

export const QS_TIERS = ['TOP_50', 'TOP_100', 'TOP_200', 'TOP_500', 'TOP_1000', 'RANKED', 'UNRANKED'] as const;
export type QsTier = (typeof QS_TIERS)[number];

export interface PartnerInput {
  name: string;
  aliases?: string[];
  type: PartnerType;
  country: string;
  city?: string;
  state?: string;
  rorId?: string | null;
  website?: string;
  qsRankings?: IQsRanking[];
  mou?: { hasMou: boolean; reference?: string; validFrom?: Date | null; validTo?: Date | null };
  notes?: string;
  isActive?: boolean;
}

/** Worst position a ranking entry can stand for: a band "151-200" counts as 200, "1401+" as unbounded. */
function worstPosition(r: IQsRanking): number {
  if (r.rank) return r.rank;
  if (!r.band) return Infinity;
  if (r.band.endsWith('+')) return Infinity;
  const [, hi] = r.band.split('-').map(Number);
  return hi || Infinity;
}

export function latestQs(rankings: IQsRanking[] = []): IQsRanking | null {
  return rankings.length ? [...rankings].sort((a, b) => b.edition - a.edition)[0] : null;
}

/** The tier the latest QS edition places an institution in ("Top 100" only when the whole band is within 100). */
export function qsTier(rankings: IQsRanking[] = []): QsTier {
  const latest = latestQs(rankings);
  if (!latest) return 'UNRANKED';
  const pos = worstPosition(latest);
  if (pos <= 50) return 'TOP_50';
  if (pos <= 100) return 'TOP_100';
  if (pos <= 200) return 'TOP_200';
  if (pos <= 500) return 'TOP_500';
  if (pos <= 1000) return 'TOP_1000';
  return 'RANKED';
}

function present(p: IPartnerInstitution | Record<string, any>) {
  const o = typeof (p as any).toJSON === 'function' ? (p as any).toJSON() : { ...p };
  delete o.normalizedName;
  delete o.normalizedAliases;
  delete o.__v;
  return { ...o, latestQs: latestQs(o.qsRankings), qsTier: qsTier(o.qsRankings) };
}

function cleanMou(mou?: PartnerInput['mou']): IPartnerInstitution['mou'] {
  if (!mou) return { hasMou: false };
  return { hasMou: mou.hasMou, reference: mou.reference || undefined, validFrom: mou.validFrom ?? undefined, validTo: mou.validTo ?? undefined };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function cleanAliases(name: string, aliases: string[] = []) {
  const normName = normalizeInstitutionName(name);
  const seen = new Set<string>([normName]);
  const out: string[] = [];
  for (const a of aliases.map((x) => x.trim()).filter(Boolean)) {
    const n = normalizeInstitutionName(a);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(a);
  }
  return { aliases: out, normalizedAliases: out.map(normalizeInstitutionName), normalizedName: normName };
}

function validateRankings(rankings: IQsRanking[] = []) {
  const editions = new Set<number>();
  for (const r of rankings) {
    if (editions.has(r.edition)) throw AppError.badRequest(`QS edition ${r.edition} is listed twice.`);
    editions.add(r.edition);
    if (!r.rank && !r.band) throw AppError.badRequest(`Give a rank or a band for QS edition ${r.edition}.`);
    if (r.band && !r.band.endsWith('+')) {
      const [lo, hi] = r.band.split('-').map(Number);
      if (!(lo >= 1 && hi > lo)) throw AppError.badRequest(`QS band "${r.band}" must look like 601-650 or 1401+.`);
    }
  }
}

export const partnerInstitutionService = {
  async list(f: { search?: string; type?: PartnerType; country?: string; tier?: QsTier; active?: boolean; page: number; limit: number }) {
    const q: Record<string, unknown> = {};
    if (f.type) q.type = f.type;
    if (f.country) q.country = f.country.toUpperCase();
    if (f.active !== undefined) q.isActive = f.active;
    if (f.search) {
      const rx = new RegExp(escapeRegex(f.search.trim()), 'i');
      const nrx = new RegExp(escapeRegex(normalizeInstitutionName(f.search)), 'i');
      q.$or = [{ name: rx }, { aliases: rx }, { normalizedName: nrx }, { normalizedAliases: nrx }, { rorId: f.search.trim().toLowerCase() }];
    }
    let rows = (await PartnerInstitution.find(q).sort({ name: 1 }).limit(2000).lean()).map(present);
    if (f.tier) rows = rows.filter((r) => r.qsTier === f.tier);
    const total = rows.length;
    const page = rows.slice((f.page - 1) * f.limit, f.page * f.limit);
    const countries = await PartnerInstitution.distinct('country');
    return { data: page, countries: (countries as string[]).sort(), pagination: { page: f.page, limit: f.limit, total, totalPages: Math.max(1, Math.ceil(total / f.limit)) } };
  },

  /** Existing partners whose name, an alias or ROR ID matches — shown before a new one is created. */
  async findMatches(name: string, aliases: string[] = [], rorId?: string | null, excludeId?: string) {
    const norms = [name, ...aliases].map(normalizeInstitutionName).filter(Boolean);
    const or: Record<string, unknown>[] = [{ normalizedName: { $in: norms } }, { normalizedAliases: { $in: norms } }];
    if (rorId) or.push({ rorId: rorId.toLowerCase() });
    const q: Record<string, unknown> = { $or: or };
    if (excludeId) q._id = { $ne: new Types.ObjectId(excludeId) };
    return PartnerInstitution.find(q).select('name aliases country type rorId').limit(10).lean();
  },

  async create(input: PartnerInput, actorId: string, req?: Request) {
    validateRankings(input.qsRankings);
    const names = cleanAliases(input.name, input.aliases);
    const matches = await this.findMatches(input.name, names.aliases, input.rorId);
    if (matches.length) {
      const m = matches[0];
      throw new AppError(`"${m.name}" is already in the partner list (same name, alias or ROR ID). Add this name as an alias there instead.`, 409, 'DUPLICATE_PARTNER', [
        { id: String(m._id), name: m.name },
      ]);
    }
    const partner = new PartnerInstitution({
      ...input,
      ...names,
      mou: cleanMou(input.mou),
      rorId: input.rorId || undefined,
      country: input.country.toUpperCase(),
      createdBy: new Types.ObjectId(actorId),
    }) as IPartnerInstitution;
    await partner.save();
    await recordAudit({ action: 'PARTNER_INSTITUTION_CREATED', module: 'RESEARCH', resource: 'PartnerInstitution', resourceId: partner._id, req, newState: { name: partner.name, type: partner.type, country: partner.country } });
    return present(partner);
  },

  async update(id: string, input: Partial<PartnerInput>, actorId: string, req?: Request) {
    const partner = await this.find(id);
    const before = present(partner);
    if (input.qsRankings) validateRankings(input.qsRankings);
    const name = input.name ?? partner.name;
    const aliases = input.aliases ?? partner.aliases;
    const names = cleanAliases(name, aliases);
    const rorId = input.rorId === undefined ? partner.rorId : input.rorId || undefined;
    const matches = await this.findMatches(name, names.aliases, rorId, id);
    if (matches.length) throw AppError.conflict(`"${matches[0].name}" already uses this name, an alias or the ROR ID.`);

    Object.assign(partner, { ...input, ...names, rorId, updatedBy: new Types.ObjectId(actorId) });
    if (input.mou) partner.mou = cleanMou(input.mou);
    if (input.country) partner.country = input.country.toUpperCase();
    await partner.save();
    await recordAudit({ action: 'PARTNER_INSTITUTION_UPDATED', module: 'RESEARCH', resource: 'PartnerInstitution', resourceId: partner._id, req, previousState: before, newState: present(partner) });
    return present(partner);
  },

  async remove(id: string, req?: Request) {
    const partner = await this.find(id);
    await partner.deleteOne();
    await recordAudit({ action: 'PARTNER_INSTITUTION_DELETED', module: 'RESEARCH', resource: 'PartnerInstitution', resourceId: partner._id, req, previousState: { name: partner.name } });
  },

  async find(id: string) {
    if (!Types.ObjectId.isValid(id)) throw AppError.badRequest('Invalid partner id.');
    const partner = await PartnerInstitution.findById(id);
    if (!partner) throw AppError.notFound('Partner institution not found.');
    return partner;
  },

  /**
   * Looks a name up in the public Research Organization Registry (ror.org) so the standard
   * name, aliases, country and ROR ID can be filled in. Only the search text is sent.
   */
  async rorSearch(query: string) {
    const q = query.trim();
    if (q.length < 3) return [];
    await integrationService.consume('ROR');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(`https://api.ror.org/v2/organizations?query=${encodeURIComponent(q)}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`ROR answered ${res.status}`);
      const body = (await res.json()) as { items?: any[] };
      return (body.items ?? []).slice(0, 10).map((o) => {
        const names: Array<{ value: string; types: string[] }> = o.names ?? [];
        const display = names.find((n) => n.types?.includes('ror_display'))?.value ?? names[0]?.value ?? '';
        const loc = o.locations?.[0]?.geonames_details ?? {};
        return {
          rorId: String(o.id ?? '').replace('https://ror.org/', ''),
          name: display,
          aliases: names.filter((n) => n.value !== display).map((n) => n.value).slice(0, 8),
          country: loc.country_code ?? '',
          city: loc.name ?? '',
          state: loc.country_subdivision_name ?? '',
          website: (o.links ?? []).find((l: any) => l.type === 'website')?.value ?? '',
          rorTypes: o.types ?? [],
          status: o.status,
        };
      });
    } catch (err) {
      logger.warn(`ROR lookup failed: ${(err as Error).message}`);
      throw new AppError('The ROR registry could not be reached. Enter the details by hand, or try again later.', 502, 'ROR_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
    }
  },
};
