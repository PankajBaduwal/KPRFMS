/**
 * The appraisal calculation: turns a faculty member's linked records into marks under an
 * institution's own policy. Pure functions only (no database), so the rules can be tested on
 * their own and the same code serves live self-evaluation, previews of draft policies and the
 * signed-off result.
 *
 * Each rule reads one metric (publications, citations, funding, feedback, ...), keeps the records
 * that pass its filter, gives each its credit for the faculty member's role, and scores the
 * total by one of four methods:
 *   FIXED         baseMarks once the value reaches the threshold (default 1)
 *   PROPORTIONAL  perUnit marks for every unitSize
 *   INCREMENTAL   baseMarks at the threshold, then perUnit for each further unitSize;
 *                 below the threshold nothing, or a proportional share of baseMarks
 *   SLAB          the marks of the highest slab the value falls in (from ≤ value ≤ to)
 * then applies the rule cap, the sign (deductions), mutually exclusive bonus groups (only the
 * best rule in an EXCLUSIVE group counts), category caps, reviewers' adjustments and the total
 * cap. "Verified" uses verified records only; "provisional" adds records still awaiting approval.
 */
import type { IAppraisalPolicy, IRule, IScoring, ITarget, Measure } from '../models/AppraisalPolicy.js';

export interface SourceRecord {
  type: string;
  id: string;
  title: string;
  date?: Date | string;
  verified: boolean;
  /** The record's own status, shown to the reader */
  status: string;
  /** The faculty member's role on the record, for role credit */
  role?: string;
  attrs: Record<string, unknown>;
  amount?: number;
  hours?: number;
  /** For single-figure metrics (citations, h-index, feedback percent) */
  value?: number;
  /** "TYPE:id" of the record this work is part of; scored there when a rule counts that record */
  partOf?: string;
}

export interface Profile {
  designation?: string;
  departmentId?: string;
  experienceYears?: number;
}

export interface Adjustment {
  categoryKey: string;
  ruleKey?: string;
  delta: number;
  reason?: string;
}

type PolicyLike = Pick<IAppraisalPolicy, 'rules' | 'categories' | 'targets' | 'rounding' | 'totalCap'>;
type Scope = { designations?: string[]; departmentIds?: unknown[]; minExperienceYears?: number; maxExperienceYears?: number };

/** Which record attribute each filter looks at */
const FILTER_ATTRS: Record<string, string> = {
  publicationTypes: 'publicationType',
  indexing: 'indexing',
  quartiles: 'quartile',
  collaborationTags: 'collaborationTags',
  activityTypes: 'activityType',
  participationRoles: 'participationRole',
  levels: 'level',
  patentStatuses: 'patentStatus',
  committeeRoles: 'committeeRole',
  achievementCategories: 'category',
  grantCategories: 'grantCategory',
  projectRoles: 'projectRole',
  fundingStatuses: 'fundingStatus',
  courseKinds: 'kind',
  phdStatus: 'phdStatus',
  prototypeStages: 'stage',
  fundingClasses: 'fundingClasses',
  partnerTypes: 'partnerTypes',
  qsBands: 'qsBands',
  partnerCountries: 'partnerCountries',
  partnerIds: 'partnerIds',
  activityForms: 'activityForm',
  contributionCategories: 'contributionCategory',
  contributionRoles: 'contributionRole',
};
export const FILTER_KEYS = Object.keys(FILTER_ATTRS);

export function roundTo(n: number, decimals = 2, mode: 'ROUND' | 'FLOOR' | 'CEIL' = 'ROUND') {
  const f = 10 ** decimals;
  // The small nudge keeps 20.6000000004 and 2.675 from rounding the wrong way
  const x = n * f;
  const v = mode === 'FLOOR' ? Math.floor(x + 1e-9) : mode === 'CEIL' ? Math.ceil(x - 1e-9) : Math.round(x + Math.sign(x) * 1e-9);
  return v / f + 0;
}

export function matchesScope(scope: Scope | undefined, p: Profile) {
  if (!scope) return true;
  if (scope.designations?.length) {
    const d = (p.designation || '').trim().toLowerCase();
    if (!scope.designations.some((x) => x.trim().toLowerCase() === d)) return false;
  }
  if (scope.departmentIds?.length && !scope.departmentIds.map(String).includes(String(p.departmentId))) return false;
  const exp = p.experienceYears ?? 0;
  if (scope.minExperienceYears != null && exp < scope.minExperienceYears) return false;
  if (scope.maxExperienceYears != null && exp > scope.maxExperienceYears) return false;
  return true;
}

export function passesFilter(rule: Pick<IRule, 'filter'>, s: SourceRecord) {
  for (const [key, attr] of Object.entries(FILTER_ATTRS)) {
    const wanted = (rule.filter as Record<string, unknown> | undefined)?.[key];
    if (!Array.isArray(wanted) || wanted.length === 0) continue;
    const have = s.attrs[attr];
    const list = Array.isArray(have) ? have.map(String) : have == null ? [] : [String(have)];
    if (!list.some((v) => wanted.includes(v))) return false;
  }
  return true;
}

export function creditFor(rule: Pick<IRule, 'roleCredit'>, s: SourceRecord) {
  const c = s.role ? rule.roleCredit?.[s.role] : undefined;
  return typeof c === 'number' && c >= 0 ? c : 1;
}

/** The figure a rule scores, from the records it counts */
export function valueOf(measure: Measure, rule: Pick<IRule, 'roleCredit'>, list: SourceRecord[]) {
  if (measure === 'VALUE') return list.length ? Math.max(...list.map((s) => s.value ?? 0)) : 0;
  return list.reduce((t, s) => {
    const c = creditFor(rule, s);
    if (measure === 'AMOUNT') return t + (s.amount ?? 0) * c;
    if (measure === 'HOURS') return t + (s.hours ?? 0) * c;
    return t + c;
  }, 0);
}

export function scoreValue(sc: IScoring, v: number): number {
  const size = sc.unitSize && sc.unitSize > 0 ? sc.unitSize : 1;
  const units = (x: number) => (sc.wholeUnits ? Math.floor(x / size + 1e-9) : x / size);
  switch (sc.mode) {
    case 'FIXED':
      return v > 0 && v >= (sc.threshold ?? 1) ? (sc.baseMarks ?? 0) : 0;
    case 'PROPORTIONAL':
      return Math.max(0, units(v)) * (sc.perUnit ?? 0);
    case 'INCREMENTAL': {
      const t = sc.threshold ?? 0;
      if (v >= t && v > 0) return (sc.baseMarks ?? 0) + units(v - t) * (sc.perUnit ?? 0);
      if (sc.belowThreshold === 'PROPORTIONAL' && t > 0 && v > 0) return ((sc.baseMarks ?? 0) * v) / t;
      return 0;
    }
    case 'SLAB': {
      const hit = (sc.slabs ?? []).filter((s) => v >= s.from && (s.to == null || v <= s.to)).sort((a, b) => b.from - a.from)[0];
      return hit ? hit.marks : 0;
    }
    default:
      return 0;
  }
}

const UNIT_WORD: Record<Measure, [string, string]> = {
  COUNT: ['record', 'records'],
  AMOUNT: ['rupee', 'rupees'],
  HOURS: ['hour', 'hours'],
  VALUE: ['point', 'points'],
};
const num = (n: number | undefined) => (n == null ? '?' : Number.isInteger(n) ? n.toLocaleString('en-IN') : String(n));
const marksWord = (n: number | undefined) => `${num(n)} mark${n === 1 ? '' : 's'}`;
const ROLE_WORDS: Record<string, string> = { PI: 'PI', CO_PI: 'co-PI', CO_AUTHOR: 'co-author', CO_SUPERVISOR: 'co-supervisor' };
const roleWord = (r: string) => ROLE_WORDS[r] ?? r.replace(/_/g, ' ').toLowerCase();

/** The rule in words, shown next to the marks so anyone can check the arithmetic */
export function describeRule(rule: Pick<IRule, 'measure' | 'scoring' | 'cap' | 'sign' | 'roleCredit' | 'bonusGroup' | 'bonusMode'>) {
  const [one, many] = UNIT_WORD[rule.measure];
  const sc = rule.scoring;
  const per = (sc.unitSize ?? 1) > 1 ? `every ${sc.wholeUnits ? 'full ' : ''}${num(sc.unitSize)} ${many}` : `each ${one}`;
  let text: string;
  switch (sc.mode) {
    case 'FIXED':
      text = `${marksWord(sc.baseMarks)} for ${num(sc.threshold ?? 1)} or more ${many}`;
      break;
    case 'PROPORTIONAL':
      text = `${marksWord(sc.perUnit)} for ${per}`;
      break;
    case 'INCREMENTAL':
      text = `${marksWord(sc.baseMarks)} at ${num(sc.threshold)} ${many}, then ${num(sc.perUnit)} for ${per.replace('each', 'each further').replace('every', 'every further')}`;
      text += sc.belowThreshold === 'PROPORTIONAL' ? '; a proportional share below that' : '; nothing below that';
      break;
    case 'SLAB':
      text = (sc.slabs ?? []).map((s) => `${num(s.from)}${s.to == null ? '+' : `–${num(s.to)}`}: ${num(s.marks)}`).join(', ');
      break;
    default:
      text = '';
  }
  const parts = [text];
  if (rule.roleCredit && Object.keys(rule.roleCredit).length) {
    parts.push(`credit by role: ${Object.entries(rule.roleCredit).map(([r, c]) => `${roleWord(r)} ${c}`).join(', ')}`);
  }
  if (rule.cap != null) parts.push(`at most ${num(rule.cap)}`);
  if (rule.bonusGroup) parts.push(rule.bonusMode === 'EXCLUSIVE' ? `only the best rule in "${rule.bonusGroup}" counts` : `adds to the others in "${rule.bonusGroup}"`);
  if (rule.sign === 'DEDUCT') parts.push('deducted from the category');
  return parts.join('; ');
}

export interface ItemSide {
  value: number;
  marks: number;
  counted: boolean;
  records: number;
}
export interface ResultItem {
  ruleKey: string;
  label: string;
  categoryKey: string;
  metric: string;
  measure: Measure;
  formula: string;
  eligible: boolean;
  note?: string;
  verified: ItemSide;
  provisional: ItemSide;
  pending: number;
  sources: Array<Omit<SourceRecord, 'attrs'> & { credit: number }>;
}
export interface ResultCategory {
  key: string;
  label: string;
  cap?: number;
  verified: number;
  provisional: number;
  adjustments: number;
  /** Verified marks plus adjustments: what the category contributes */
  final: number;
}
export interface Result {
  items: ResultItem[];
  categories: ResultCategory[];
  totals: { verified: number; provisional: number; adjustments: number; final: number; cap?: number };
  targets: Array<{ key: string; label: string; categoryKey?: string; minMarks: number; achieved: number; provisional: number; remaining: number; met: boolean }>;
  pendingRecords: number;
}

/**
 * @param sourcesFor records for a rule (already limited to the faculty member and period); the
 *   engine applies the rule's filter, credit and scoring
 */
export function evaluate(policy: PolicyLike, sourcesFor: (rule: IRule) => SourceRecord[], profile: Profile, adjustments: Adjustment[] = []): Result {
  const r = (n: number) => roundTo(n, policy.rounding?.decimals ?? 2, policy.rounding?.mode ?? 'ROUND');
  const counts = (rule: IRule) => (matchesScope(rule.eligibility as Scope | undefined, profile) ? sourcesFor(rule).filter((s) => passesFilter(rule, s)) : []);
  // A contribution scores once: not again when its committee record is scored, nor under a second rule
  const taken = new Set(policy.rules.some((x) => x.metric === 'CONTRIBUTIONS') ? policy.rules.filter((x) => x.metric === 'COMMITTEES').flatMap((x) => counts(x).map((s) => `${s.type}:${s.id}`)) : []);
  const items: ResultItem[] = policy.rules.map((rule) => {
    const eligible = matchesScope(rule.eligibility as Scope | undefined, profile);
    let all = counts(rule);
    let already = 0;
    if (rule.metric === 'CONTRIBUTIONS') {
      const fresh = all.filter((s) => !taken.has(`${s.type}:${s.id}`) && !(s.partOf && taken.has(s.partOf)));
      already = all.length - fresh.length;
      all = fresh;
      for (const s of all) taken.add(`${s.type}:${s.id}`);
    }
    const ver = all.filter((s) => s.verified);
    // VALUE metrics: the provisional figure is the newest one, verified or not
    const prov = rule.measure === 'VALUE' ? (all.find((s) => !s.verified) ? all.filter((s) => !s.verified) : ver) : all;
    const side = (list: SourceRecord[]): ItemSide => {
      const value = r(valueOf(rule.measure, rule, list));
      let marks = scoreValue(rule.scoring, value);
      if (rule.cap != null) marks = Math.min(marks, rule.cap);
      marks = r(marks) * (rule.sign === 'DEDUCT' ? -1 : 1);
      return { value, marks: marks + 0, counted: true, records: list.length };
    };
    return {
      ruleKey: rule.key,
      label: rule.label,
      categoryKey: rule.categoryKey,
      metric: rule.metric,
      measure: rule.measure,
      formula: describeRule(rule),
      eligible,
      note: !eligible ? 'Does not apply to this faculty member (eligibility)' : already ? `${already} ${already === 1 ? 'record is' : 'records are'} already scored under another rule` : undefined,
      verified: side(ver),
      provisional: side(prov),
      pending: all.filter((s) => !s.verified).length,
      sources: all.map(({ attrs: _a, ...s }) => ({ ...s, credit: creditFor(rule, { ...s, attrs: {} }) })),
    };
  });

  // Mutually exclusive bonus groups: only the best-scoring rule counts, separately for each side
  const groups = new Map<string, ResultItem[]>();
  policy.rules.forEach((rule, i) => {
    if (rule.bonusGroup && rule.bonusMode === 'EXCLUSIVE') {
      const k = `${rule.categoryKey}|${rule.bonusGroup}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(items[i]);
    }
  });
  for (const [k, list] of groups) {
    for (const side of ['verified', 'provisional'] as const) {
      const best = list.reduce((b, it) => (it[side].marks > b[side].marks ? it : b), list[0]);
      for (const it of list) if (it !== best) it[side].counted = false;
    }
    for (const it of list) if (!it.verified.counted) it.note = `Only the best rule in "${k.split('|')[1]}" counts`;
  }

  const categories: ResultCategory[] = [...policy.categories]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((c) => {
      const sum = (side: 'verified' | 'provisional') => {
        const t = items.filter((i) => i.categoryKey === c.key && i[side].counted).reduce((s, i) => s + i[side].marks, 0);
        return r(c.cap != null ? Math.min(t, c.cap) : t);
      };
      const adj = r(adjustments.filter((a) => a.categoryKey === c.key).reduce((s, a) => s + a.delta, 0));
      const verified = sum('verified');
      return { key: c.key, label: c.label, cap: c.cap, verified, provisional: sum('provisional'), adjustments: adj, final: r(verified + adj) };
    });

  const clamp = (n: number) => r(Math.max(0, policy.totalCap != null ? Math.min(n, policy.totalCap) : n));
  const totals = {
    verified: clamp(categories.reduce((s, c) => s + c.verified, 0)),
    provisional: clamp(categories.reduce((s, c) => s + c.provisional, 0)),
    adjustments: r(categories.reduce((s, c) => s + c.adjustments, 0)),
    final: clamp(categories.reduce((s, c) => s + c.final, 0)),
    cap: policy.totalCap,
  };

  const targets = (policy.targets as ITarget[])
    .filter((t) => matchesScope(t.scope as Scope, profile))
    .map((t) => {
      const cat = t.categoryKey ? categories.find((c) => c.key === t.categoryKey) : undefined;
      const achieved = cat ? cat.final : totals.final;
      const provisional = cat ? r(cat.provisional + cat.adjustments) : r(totals.provisional + totals.adjustments);
      return { key: t.key, label: t.label, categoryKey: t.categoryKey, minMarks: t.minMarks, achieved, provisional, remaining: r(Math.max(0, t.minMarks - achieved)), met: achieved >= t.minMarks };
    });

  const pendingIds = new Set(items.flatMap((i) => i.sources.filter((s) => !s.verified).map((s) => `${s.type}:${s.id}`)));
  return { items, categories, totals, targets, pendingRecords: pendingIds.size };
}
