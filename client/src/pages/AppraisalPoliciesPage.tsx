import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, EmptyState, Modal, PageHeader, useToast } from '../components';
import { PersonPicker, type PickedPerson } from '../components/research/PersonPicker';
import {
  FILTER_LABELS,
  MEASURE_LABELS,
  METRIC_LABELS,
  MODE_LABELS,
  POLICY_STATUS_LABELS,
  fmt,
  human,
  policyService,
  type AppraisalPolicy,
  type Metric,
  type PolicyDetail,
  type PolicyInput,
  type PolicyOptions,
  type PolicyRule,
  type PolicyStatus,
  type Scope,
  type ScoreResult,
  LONG_FILTERS,
  filterValueLabel,
} from '../services/appraisal-engine.service';
import { departmentService, type DepartmentListItem } from '../services/department.service';
import { useAcademicYears } from '../hooks/useAcademicYears';
import { useAuthStore } from '../stores/authStore';
import { formatErrorMessage } from '../utils/errorHandler';
import { ScoreBreakdown } from './ScorecardPage';

/**
 * The institution's own appraisal policies (FPI, PBAS, API or other). There are no built-in marks:
 * categories, rules, caps, credit, bonuses, deductions, eligibility and targets all come from the
 * institution. Administrators, HODs and Deans draft and recommend; the Principal approves. An
 * approved version is never edited: a change is a new version with its own effective date.
 */

const STATUS_VARIANT: Record<PolicyStatus, 'neutral' | 'warning' | 'success' | 'info'> = { DRAFT: 'neutral', RECOMMENDED: 'warning', APPROVED: 'success', SUPERSEDED: 'info' };
const ACTION_LABELS: Record<string, string> = { CREATED: 'Created', UPDATED: 'Edited', RECOMMENDED: 'Recommended', APPROVED: 'Approved', RETURNED: 'Returned', SUPERSEDED: 'Superseded' };
const day = (d?: string) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
/** Today as yyyy-mm-dd in the user's own time zone */
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const toKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
const numOrUndef = (v: string) => (v.trim() === '' ? undefined : Number(v));
const list = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** The rule in words; the server shows the same text next to the marks */
export function describe(rule: Pick<PolicyRule, 'measure' | 'scoring' | 'cap' | 'sign' | 'roleCredit' | 'bonusGroup' | 'bonusMode'>) {
  const words: Record<string, [string, string]> = { COUNT: ['record', 'records'], AMOUNT: ['rupee', 'rupees'], HOURS: ['hour', 'hours'], VALUE: ['point', 'points'] };
  const [one, many] = words[rule.measure];
  const sc = rule.scoring;
  const n = (x?: number) => (x == null ? '?' : x.toLocaleString('en-IN'));
  const mk = (x?: number) => `${n(x)} mark${x === 1 ? '' : 's'}`;
  const roleWord = (r: string) => ({ PI: 'PI', CO_PI: 'co-PI', CO_AUTHOR: 'co-author', CO_SUPERVISOR: 'co-supervisor' })[r] ?? r.replace(/_/g, ' ').toLowerCase();
  const per = (sc.unitSize ?? 1) > 1 ? `every ${sc.wholeUnits ? 'full ' : ''}${n(sc.unitSize)} ${many}` : `each ${one}`;
  let text = '';
  if (sc.mode === 'FIXED') text = `${mk(sc.baseMarks)} for ${n(sc.threshold ?? 1)} or more ${many}`;
  if (sc.mode === 'PROPORTIONAL') text = `${mk(sc.perUnit)} for ${per}`;
  if (sc.mode === 'INCREMENTAL')
    text = `${mk(sc.baseMarks)} at ${n(sc.threshold)} ${many}, then ${n(sc.perUnit)} for ${per.replace('each', 'each further').replace('every', 'every further')}${sc.belowThreshold === 'PROPORTIONAL' ? '; a proportional share below that' : '; nothing below that'}`;
  if (sc.mode === 'SLAB') text = (sc.slabs ?? []).map((s) => `${n(s.from)}${s.to == null ? '+' : `–${n(s.to)}`}: ${n(s.marks)}`).join(', ');
  const parts = [text];
  if (rule.roleCredit && Object.keys(rule.roleCredit).length) parts.push(`credit by role: ${Object.entries(rule.roleCredit).map(([r, c]) => `${roleWord(r)} ${c}`).join(', ')}`);
  if (rule.cap != null) parts.push(`at most ${n(rule.cap)}`);
  if (rule.bonusGroup) parts.push(rule.bonusMode === 'EXCLUSIVE' ? `only the best rule in "${rule.bonusGroup}" counts` : `adds to the others in "${rule.bonusGroup}"`);
  if (rule.sign === 'DEDUCT') parts.push('deducted');
  return parts.join('; ');
}

const scopeText = (s?: Scope, depts: DepartmentListItem[] = []) => {
  if (!s) return 'Everyone';
  const bits: string[] = [];
  if (s.designations?.length) bits.push(s.designations.join(' / '));
  if (s.departmentIds?.length) bits.push(s.departmentIds.map((id) => depts.find((d) => d._id === id)?.code ?? 'a department').join(', '));
  if (s.minExperienceYears != null || s.maxExperienceYears != null) bits.push(`${s.minExperienceYears ?? 0}–${s.maxExperienceYears ?? '∞'} years’ experience`);
  return bits.length ? bits.join(' · ') : 'Everyone';
};
const filterText = (r: PolicyRule) =>
  Object.entries(r.filter ?? {})
    .filter(([, v]) => (Array.isArray(v) ? v.length : !!v))
    .map(([k, v]) => `${FILTER_LABELS[k] ?? k}: ${Array.isArray(v) ? v.map(human).join(', ') : human(String(v))}`)
    .join(' · ');

const blankPolicy = (): PolicyInput => ({
  name: '',
  scheme: 'FPI',
  effectiveFrom: localDate(),
  description: '',
  changeSummary: '',
  rounding: { decimals: 2, mode: 'ROUND' },
  totalCap: undefined,
  categories: [
    { key: 'TEACHING', label: 'Teaching', order: 1 },
    { key: 'RESEARCH', label: 'Research', order: 2 },
    { key: 'SERVICE', label: 'Service and administration', order: 3 },
  ],
  rules: [],
  targets: [],
});
const fromPolicy = (p: AppraisalPolicy): PolicyInput => ({
  name: p.name,
  scheme: p.scheme,
  effectiveFrom: p.effectiveFrom.slice(0, 10),
  description: p.description ?? '',
  changeSummary: p.changeSummary ?? '',
  rounding: p.rounding,
  totalCap: p.totalCap ?? undefined,
  categories: p.categories.map((c) => ({ key: c.key, label: c.label, cap: c.cap ?? undefined, order: c.order })),
  rules: p.rules,
  targets: p.targets.map((t) => ({ ...t, scope: t.scope ?? {} })),
});

// ---------------- Scope fields ----------------
const ScopeFields: React.FC<{ id: string; scope: Scope; depts: DepartmentListItem[]; onChange: (s: Scope) => void }> = ({ id, scope, depts, onChange }) => (
  <>
    <div className="col-md-5">
      <label className="form-label mb-1" htmlFor={`${id}-des`}>
        Designations (comma-separated)
      </label>
      <input id={`${id}-des`} className="form-control form-control-sm" value={(scope.designations ?? []).join(', ')} placeholder="Everyone" onChange={(e) => onChange({ ...scope, designations: list(e.target.value) })} />
    </div>
    <div className="col-md-3">
      <label className="form-label mb-1" htmlFor={`${id}-dept`}>
        Department
      </label>
      <select id={`${id}-dept`} className="form-select form-select-sm" value={scope.departmentIds?.[0] ?? ''} onChange={(e) => onChange({ ...scope, departmentIds: e.target.value ? [e.target.value] : [] })}>
        <option value="">All</option>
        {depts.map((d) => (
          <option key={d._id} value={d._id}>
            {d.code}
          </option>
        ))}
      </select>
    </div>
    <div className="col-md-2">
      <label className="form-label mb-1" htmlFor={`${id}-min`}>
        Min. years
      </label>
      <input id={`${id}-min`} type="number" min={0} className="form-control form-control-sm" value={scope.minExperienceYears ?? ''} onChange={(e) => onChange({ ...scope, minExperienceYears: numOrUndef(e.target.value) })} />
    </div>
    <div className="col-md-2">
      <label className="form-label mb-1" htmlFor={`${id}-max`}>
        Max. years
      </label>
      <input id={`${id}-max`} type="number" min={0} className="form-control form-control-sm" value={scope.maxExperienceYears ?? ''} onChange={(e) => onChange({ ...scope, maxExperienceYears: numOrUndef(e.target.value) })} />
    </div>
  </>
);

// ---------------- Rule editor ----------------
const blankRule = (categoryKey: string): PolicyRule => ({ key: '', label: '', categoryKey, metric: 'PUBLICATIONS', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 1 }, sign: 'ADD' });

const RuleEditor: React.FC<{ rule: PolicyRule | null; isNew: boolean; categories: PolicyInput['categories']; options: PolicyOptions; depts: DepartmentListItem[]; onClose: () => void; onSave: (r: PolicyRule) => void }> = ({ rule, isNew, categories, options, depts, onClose, onSave }) => {
  const [r, setR] = useState<PolicyRule | null>(rule);
  useEffect(() => setR(rule), [rule]);
  if (!r) return null;
  const sc = r.scoring;
  const setSc = (patch: Partial<PolicyRule['scoring']>) => setR({ ...r, scoring: { ...sc, ...patch } });
  const filters = options.metricFilters[r.metric] ?? [];
  const roles = options.metricRoles[r.metric] ?? [];
  const setMetric = (m: Metric) => setR({ ...r, metric: m, measure: options.measures[m][0], filter: {}, roleCredit: undefined });
  const toggle = (k: string, v: string) => {
    const cur = (r.filter[k] as string[] | undefined) ?? [];
    setR({ ...r, filter: { ...r.filter, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] } });
  };
  const num = (label: string, value: number | undefined, set: (n?: number) => void, id: string, cls = 'col-md-3', step = 'any') => (
    <div className={cls}>
      <label className="form-label mb-1" htmlFor={id}>
        {label}
      </label>
      <input id={id} type="number" step={step} min={0} className="form-control form-control-sm" value={value ?? ''} onChange={(e) => set(numOrUndef(e.target.value))} />
    </div>
  );
  const ok = r.label.trim().length >= 2;
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={isNew ? 'Add a rule' : 'Edit rule'}
      size="xl"
      footer={
        <div className="d-flex justify-content-between align-items-center gap-2 w-100">
          <span className="small text-muted text-truncate">{describe(r)}</span>
          <div className="d-flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!ok} onClick={() => onSave({ ...r, key: r.key || toKey(r.label) })}>
              Keep rule
            </Button>
          </div>
        </div>
      }
    >
      <div className="row g-2 small">
        <div className="col-md-6">
          <label className="form-label mb-1" htmlFor="rule-label">
            Rule
          </label>
          <input id="rule-label" className="form-control form-control-sm" value={r.label} maxLength={200} placeholder="e.g. Scopus-indexed journal papers" onChange={(e) => setR({ ...r, label: e.target.value, key: isNew ? toKey(e.target.value) : r.key })} />
        </div>
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="rule-key">
            Key
          </label>
          <input id="rule-key" className="form-control form-control-sm font-monospace" value={r.key} maxLength={60} onChange={(e) => setR({ ...r, key: toKey(e.target.value) })} />
        </div>
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="rule-cat">
            Category
          </label>
          <select id="rule-cat" className="form-select form-select-sm" value={r.categoryKey} onChange={(e) => setR({ ...r, categoryKey: e.target.value })}>
            {categories.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1" htmlFor="rule-metric">
            Counts
          </label>
          <select id="rule-metric" className="form-select form-select-sm" value={r.metric} onChange={(e) => setMetric(e.target.value as Metric)}>
            {options.metrics.map((m) => (
              <option key={m} value={m}>
                {METRIC_LABELS[m]}
              </option>
            ))}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1" htmlFor="rule-measure">
            Measured by
          </label>
          <select id="rule-measure" className="form-select form-select-sm" value={r.measure} onChange={(e) => setR({ ...r, measure: e.target.value as PolicyRule['measure'] })}>
            {options.measures[r.metric].map((m) => (
              <option key={m} value={m}>
                {MEASURE_LABELS[m]}
              </option>
            ))}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1" htmlFor="rule-sign">
            Effect
          </label>
          <select id="rule-sign" className="form-select form-select-sm" value={r.sign} onChange={(e) => setR({ ...r, sign: e.target.value as 'ADD' | 'DEDUCT' })}>
            <option value="ADD">Adds marks</option>
            <option value="DEDUCT">Deducts marks</option>
          </select>
        </div>

        {filters.length > 0 && (
          <fieldset className="col-12 border rounded p-2">
            <legend className="float-none w-auto px-1 fs-6 mb-0">Which records count (leave a group empty for all)</legend>
            {filters.map((k) =>
              k === 'citationSource' ? (
                <div key={k} className="mb-2">
                  <label className="form-label mb-1" htmlFor="rule-citesrc">
                    {FILTER_LABELS[k]}
                  </label>
                  <select id="rule-citesrc" className="form-select form-select-sm w-auto" value={(r.filter.citationSource as string) ?? 'SCOPUS'} onChange={(e) => setR({ ...r, filter: { ...r.filter, citationSource: e.target.value } })}>
                    {options.citationSources.map((s) => (
                      <option key={s} value={s}>
                        {human(s)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div key={k} className="mb-2">
                  <div className="fw-semibold">{FILTER_LABELS[k] ?? k}</div>
                  {(options.filters[k] ?? []).length === 0 && <div className="text-muted">None on record yet.</div>}
                  <div className="d-flex flex-wrap gap-3" style={LONG_FILTERS.has(k) ? { maxHeight: 140, overflowY: 'auto' } : undefined}>
                    {(options.filters[k] ?? []).map((v) => (
                      <label key={v} className="form-check-label d-flex align-items-center gap-1">
                        <input type="checkbox" className="form-check-input mt-0" checked={((r.filter[k] as string[] | undefined) ?? []).includes(v)} onChange={() => toggle(k, v)} />
                        {filterValueLabel(k, v, options.filterValueLabels)}
                      </label>
                    ))}
                  </div>
                </div>
              )
            )}
          </fieldset>
        )}

        <fieldset className="col-12 border rounded p-2">
          <legend className="float-none w-auto px-1 fs-6 mb-0">Scoring</legend>
          <div className="row g-2">
            <div className="col-md-5">
              <label className="form-label mb-1" htmlFor="rule-mode">
                Method
              </label>
              <select id="rule-mode" className="form-select form-select-sm" value={sc.mode} onChange={(e) => setSc({ mode: e.target.value as PolicyRule['scoring']['mode'] })}>
                {options.modes.map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            {(sc.mode === 'FIXED' || sc.mode === 'INCREMENTAL') && num(sc.mode === 'FIXED' ? 'Threshold (default 1)' : 'Threshold', sc.threshold, (v) => setSc({ threshold: v }), 'rule-thr')}
            {(sc.mode === 'FIXED' || sc.mode === 'INCREMENTAL') && num(sc.mode === 'FIXED' ? 'Marks' : 'Marks at the threshold', sc.baseMarks, (v) => setSc({ baseMarks: v }), 'rule-base', 'col-md-4')}
            {(sc.mode === 'PROPORTIONAL' || sc.mode === 'INCREMENTAL') && num(sc.mode === 'PROPORTIONAL' ? 'Marks per unit' : 'Marks per further unit', sc.perUnit, (v) => setSc({ perUnit: v }), 'rule-per')}
            {(sc.mode === 'PROPORTIONAL' || sc.mode === 'INCREMENTAL') && num('Unit size (default 1)', sc.unitSize, (v) => setSc({ unitSize: v }), 'rule-unit')}
            {(sc.mode === 'PROPORTIONAL' || sc.mode === 'INCREMENTAL') && (
              <div className="col-md-3 d-flex align-items-end">
                <label className="form-check-label d-flex gap-1 align-items-center">
                  <input type="checkbox" className="form-check-input mt-0" checked={!!sc.wholeUnits} onChange={(e) => setSc({ wholeUnits: e.target.checked })} />
                  Whole units only
                </label>
              </div>
            )}
            {sc.mode === 'INCREMENTAL' && (
              <div className="col-md-5">
                <label className="form-label mb-1" htmlFor="rule-below">
                  Below the threshold
                </label>
                <select id="rule-below" className="form-select form-select-sm" value={sc.belowThreshold ?? 'ZERO'} onChange={(e) => setSc({ belowThreshold: e.target.value as 'ZERO' | 'PROPORTIONAL' })}>
                  <option value="ZERO">Nothing</option>
                  <option value="PROPORTIONAL">A proportional share of the threshold marks</option>
                </select>
              </div>
            )}
            {sc.mode === 'SLAB' && (
              <div className="col-12">
                <table className="table table-sm mb-1">
                  <thead>
                    <tr>
                      <th>From</th>
                      <th>To (blank: no upper limit)</th>
                      <th>Marks</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {(sc.slabs ?? []).map((s, i) => {
                      const set = (patch: Partial<typeof s>) => setSc({ slabs: (sc.slabs ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                      return (
                        <tr key={i}>
                          <td>
                            <input aria-label={`Slab ${i + 1} from`} type="number" className="form-control form-control-sm" value={s.from} onChange={(e) => set({ from: Number(e.target.value) })} />
                          </td>
                          <td>
                            <input aria-label={`Slab ${i + 1} to`} type="number" className="form-control form-control-sm" value={s.to ?? ''} onChange={(e) => set({ to: numOrUndef(e.target.value) })} />
                          </td>
                          <td>
                            <input aria-label={`Slab ${i + 1} marks`} type="number" className="form-control form-control-sm" value={s.marks} onChange={(e) => set({ marks: Number(e.target.value) })} />
                          </td>
                          <td>
                            <button type="button" className="btn btn-link btn-sm text-danger" onClick={() => setSc({ slabs: (sc.slabs ?? []).filter((_, j) => j !== i) })}>
                              Remove
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setSc({ slabs: [...(sc.slabs ?? []), { from: 0, marks: 0 }] })}>
                  Add slab
                </button>
              </div>
            )}
            {num('Cap for this rule', r.cap, (v) => setR({ ...r, cap: v }), 'rule-cap')}
          </div>
        </fieldset>

        {roles.length > 0 && (
          <fieldset className="col-12 border rounded p-2">
            <legend className="float-none w-auto px-1 fs-6 mb-0">Credit by role (0 to 1; blank = full credit)</legend>
            <div className="row g-2">
              {roles.map((role) => (
                <React.Fragment key={role}>
                  {num(
                  human(role),
                  r.roleCredit?.[role],
                  (v) => {
                    const next = { ...(r.roleCredit ?? {}) };
                    if (v == null) delete next[role];
                    else next[role] = v;
                    setR({ ...r, roleCredit: Object.keys(next).length ? next : undefined });
                  },
                  `rule-credit-${role}`,
                  'col-md-3',
                  '0.05'
                  )}
                </React.Fragment>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className="col-12 border rounded p-2">
          <legend className="float-none w-auto px-1 fs-6 mb-0">Bonus group and eligibility (optional)</legend>
          <div className="row g-2">
            <div className="col-md-4">
              <label className="form-label mb-1" htmlFor="rule-group">
                Bonus group
              </label>
              <input id="rule-group" className="form-control form-control-sm font-monospace" value={r.bonusGroup ?? ''} onChange={(e) => setR({ ...r, bonusGroup: e.target.value ? toKey(e.target.value) : undefined, bonusMode: e.target.value ? r.bonusMode ?? 'EXCLUSIVE' : undefined })} />
            </div>
            <div className="col-md-4">
              <label className="form-label mb-1" htmlFor="rule-gmode">
                Rules in the group
              </label>
              <select id="rule-gmode" className="form-select form-select-sm" disabled={!r.bonusGroup} value={r.bonusMode ?? 'EXCLUSIVE'} onChange={(e) => setR({ ...r, bonusMode: e.target.value as 'EXCLUSIVE' | 'CUMULATIVE' })}>
                <option value="EXCLUSIVE">Mutually exclusive: only the best counts</option>
                <option value="CUMULATIVE">Cumulative: all count</option>
              </select>
            </div>
            <div className="col-12 text-muted">Applies only to:</div>
            <ScopeFields id="rule-elig" scope={r.eligibility ?? {}} depts={depts} onChange={(s) => setR({ ...r, eligibility: s })} />
          </div>
        </fieldset>
        <div className="col-12">
          <label className="form-label mb-1" htmlFor="rule-desc">
            Notes for faculty (optional)
          </label>
          <input id="rule-desc" className="form-control form-control-sm" value={r.description ?? ''} maxLength={1000} onChange={(e) => setR({ ...r, description: e.target.value })} />
        </div>
      </div>
    </Modal>
  );
};

// ---------------- Policy editor ----------------
const PolicyEditor: React.FC<{ initial: PolicyInput; id?: string; options: PolicyOptions; depts: DepartmentListItem[]; onCancel: () => void; onSaved: (p: AppraisalPolicy) => void }> = ({ initial, id, options, depts, onCancel, onSaved }) => {
  const [p, setP] = useState<PolicyInput>(initial);
  const [editing, setEditing] = useState<{ rule: PolicyRule; index: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const setCat = (i: number, patch: Partial<PolicyInput['categories'][number]>) => setP({ ...p, categories: p.categories.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const setTarget = (i: number, patch: Partial<PolicyInput['targets'][number]>) => setP({ ...p, targets: p.targets.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const save = async () => {
    setSaving(true);
    setError(null);
    const body: PolicyInput = {
      ...p,
      description: p.description?.trim() || undefined,
      changeSummary: p.changeSummary?.trim() || undefined,
      categories: p.categories.map((c, i) => ({ ...c, key: c.key || toKey(c.label), order: i + 1 })),
      targets: p.targets.map((t) => ({ ...t, key: t.key || toKey(t.label), categoryKey: t.categoryKey || undefined })),
    };
    try {
      onSaved(id ? await policyService.update(id, body) : await policyService.create(body));
    } catch (e) {
      setError(formatErrorMessage(e, 'The policy could not be saved.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="card">
      <div className="card-header d-flex justify-content-between align-items-center">
        <h2 className="h6 mb-0">{id ? 'Edit draft' : 'New appraisal policy'}</h2>
        <div className="d-flex gap-2">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={saving || p.name.trim().length < 3}>
            {saving ? 'Saving…' : 'Save draft'}
          </Button>
        </div>
      </div>
      <div className="card-body small">
        {error && (
          <div className="alert alert-danger py-2" role="alert">
            {error}
          </div>
        )}
        <div className="row g-2 mb-3">
          <div className="col-md-5">
            <label className="form-label mb-1" htmlFor="pol-name">
              Name
            </label>
            <input id="pol-name" className="form-control form-control-sm" value={p.name} maxLength={150} placeholder="e.g. Faculty Performance Index" onChange={(e) => setP({ ...p, name: e.target.value })} />
          </div>
          <div className="col-md-2">
            <label className="form-label mb-1" htmlFor="pol-scheme">
              Scheme
            </label>
            <select id="pol-scheme" className="form-select form-select-sm" value={p.scheme} onChange={(e) => setP({ ...p, scheme: e.target.value as PolicyInput['scheme'] })}>
              {options.schemes.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="col-md-2">
            <label className="form-label mb-1" htmlFor="pol-from">
              Effective from
            </label>
            <input id="pol-from" type="date" className="form-control form-control-sm" value={p.effectiveFrom} onChange={(e) => setP({ ...p, effectiveFrom: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label mb-1" htmlFor="pol-cap">
              Total out of (optional cap)
            </label>
            <input id="pol-cap" type="number" min={1} className="form-control form-control-sm" value={p.totalCap ?? ''} onChange={(e) => setP({ ...p, totalCap: numOrUndef(e.target.value) })} />
          </div>
          <div className="col-md-2">
            <label className="form-label mb-1" htmlFor="pol-dec">
              Decimals
            </label>
            <input id="pol-dec" type="number" min={0} max={3} className="form-control form-control-sm" value={p.rounding.decimals} onChange={(e) => setP({ ...p, rounding: { ...p.rounding, decimals: Number(e.target.value) } })} />
          </div>
          <div className="col-md-3">
            <label className="form-label mb-1" htmlFor="pol-round">
              Rounding
            </label>
            <select id="pol-round" className="form-select form-select-sm" value={p.rounding.mode} onChange={(e) => setP({ ...p, rounding: { ...p.rounding, mode: e.target.value as PolicyInput['rounding']['mode'] } })}>
              <option value="ROUND">To the nearest</option>
              <option value="FLOOR">Down</option>
              <option value="CEIL">Up</option>
            </select>
          </div>
          <div className="col-md-7">
            <label className="form-label mb-1" htmlFor="pol-desc">
              Description
            </label>
            <input id="pol-desc" className="form-control form-control-sm" value={p.description ?? ''} maxLength={3000} onChange={(e) => setP({ ...p, description: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label mb-1" htmlFor="pol-change">
              What changed in this version
            </label>
            <input id="pol-change" className="form-control form-control-sm" value={p.changeSummary ?? ''} maxLength={2000} onChange={(e) => setP({ ...p, changeSummary: e.target.value })} />
          </div>
        </div>

        <h3 className="h6">Categories</h3>
        <table className="table table-sm align-middle">
          <thead>
            <tr>
              <th>Category</th>
              <th>Key</th>
              <th>Cap (optional)</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {p.categories.map((c, i) => (
              <tr key={i}>
                <td>
                  <input aria-label={`Category ${i + 1}`} className="form-control form-control-sm" value={c.label} onChange={(e) => setCat(i, { label: e.target.value })} />
                </td>
                <td>
                  <input aria-label={`Category ${i + 1} key`} className="form-control form-control-sm font-monospace" value={c.key} onChange={(e) => setCat(i, { key: toKey(e.target.value) })} />
                </td>
                <td>
                  <input aria-label={`Category ${i + 1} cap`} type="number" min={0} className="form-control form-control-sm" value={c.cap ?? ''} onChange={(e) => setCat(i, { cap: numOrUndef(e.target.value) })} />
                </td>
                <td className="text-end">
                  <button type="button" className="btn btn-link btn-sm text-danger" disabled={p.rules.some((r) => r.categoryKey === c.key)} title={p.rules.some((r) => r.categoryKey === c.key) ? 'Move or remove its rules first' : undefined} onClick={() => setP({ ...p, categories: p.categories.filter((_, j) => j !== i) })}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn btn-outline-secondary btn-sm mb-3" onClick={() => setP({ ...p, categories: [...p.categories, { key: '', label: '' }] })}>
          Add category
        </button>

        <h3 className="h6">Rules</h3>
        {p.rules.length === 0 ? (
          <p className="text-muted">No rules yet. Each rule reads one kind of record and turns it into marks.</p>
        ) : (
          <table className="table table-sm align-middle">
            <thead>
              <tr>
                <th>Rule</th>
                <th>Category</th>
                <th>Scoring</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {p.rules.map((r, i) => (
                <tr key={i}>
                  <td>
                    {r.label}
                    <div className="text-muted">
                      {METRIC_LABELS[r.metric]}
                      {filterText(r) ? ` · ${filterText(r)}` : ''}
                    </div>
                  </td>
                  <td>{p.categories.find((c) => c.key === r.categoryKey)?.label ?? r.categoryKey}</td>
                  <td>{describe(r)}</td>
                  <td className="text-end text-nowrap">
                    <button type="button" className="btn btn-link btn-sm" onClick={() => setEditing({ rule: r, index: i })}>
                      Edit
                    </button>
                    <button type="button" className="btn btn-link btn-sm text-danger" onClick={() => setP({ ...p, rules: p.rules.filter((_, j) => j !== i) })}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <button type="button" className="btn btn-outline-secondary btn-sm mb-3" disabled={p.categories.length === 0} onClick={() => setEditing({ rule: blankRule(p.categories[0]?.key || toKey(p.categories[0]?.label ?? '')), index: -1 })}>
          Add rule
        </button>

        <h3 className="h6">Targets</h3>
        {p.targets.map((t, i) => (
          <div key={i} className="row g-2 border rounded p-2 mb-2">
            <div className="col-md-5">
              <label className="form-label mb-1" htmlFor={`tg-${i}-label`}>
                Target
              </label>
              <input id={`tg-${i}-label`} className="form-control form-control-sm" value={t.label} onChange={(e) => setTarget(i, { label: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label mb-1" htmlFor={`tg-${i}-cat`}>
                For
              </label>
              <select id={`tg-${i}-cat`} className="form-select form-select-sm" value={t.categoryKey ?? ''} onChange={(e) => setTarget(i, { categoryKey: e.target.value || undefined })}>
                <option value="">The total</option>
                {p.categories.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-2">
              <label className="form-label mb-1" htmlFor={`tg-${i}-min`}>
                At least
              </label>
              <input id={`tg-${i}-min`} type="number" min={0} className="form-control form-control-sm" value={t.minMarks} onChange={(e) => setTarget(i, { minMarks: Number(e.target.value) })} />
            </div>
            <div className="col-md-2 d-flex align-items-end justify-content-end">
              <button type="button" className="btn btn-link btn-sm text-danger" onClick={() => setP({ ...p, targets: p.targets.filter((_, j) => j !== i) })}>
                Remove
              </button>
            </div>
            <ScopeFields id={`tg-${i}`} scope={t.scope ?? {}} depts={depts} onChange={(s) => setTarget(i, { scope: s })} />
          </div>
        ))}
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setP({ ...p, targets: [...p.targets, { key: '', label: '', minMarks: 0, scope: {} }] })}>
          Add target
        </button>
      </div>
      <RuleEditor
        rule={editing?.rule ?? null}
        isNew={editing?.index === -1}
        categories={p.categories.map((c) => ({ ...c, key: c.key || toKey(c.label) }))}
        options={options}
        depts={depts}
        onClose={() => setEditing(null)}
        onSave={(r) => {
          setP({ ...p, rules: editing!.index === -1 ? [...p.rules, r] : p.rules.map((x, j) => (j === editing!.index ? r : x)) });
          setEditing(null);
        }}
      />
    </div>
  );
};

// ---------------- Page ----------------
const AppraisalPoliciesPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const selected = params.get('id') ?? '';
  const role = useAuthStore((s) => s.user?.role);
  const { currentYear } = useAcademicYears();
  const [items, setItems] = useState<AppraisalPolicy[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [detail, setDetail] = useState<PolicyDetail | null>(null);
  const [options, setOptions] = useState<PolicyOptions | null>(null);
  const [depts, setDepts] = useState<DepartmentListItem[]>([]);
  const [editor, setEditor] = useState<{ initial: PolicyInput; id?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ who: PickedPerson | null; year: string; result: ScoreResult | null; busy: boolean }>({ who: null, year: '', result: null, busy: false });
  const toast = useToast();

  const loadList = useCallback(async () => {
    try {
      const r = await policyService.list();
      setItems(r.items);
      setCanEdit(r.canEdit);
    } catch (e) {
      setError(formatErrorMessage(e, 'Policies could not be loaded.'));
      setItems([]);
    }
  }, []);
  const loadDetail = useCallback(async () => {
    if (!selected) return setDetail(null);
    try {
      setDetail(await policyService.get(selected));
    } catch (e) {
      setError(formatErrorMessage(e, 'The policy could not be loaded.'));
      setDetail(null);
    }
  }, [selected]);
  useEffect(() => {
    void loadList();
    policyService
      .options()
      .then(setOptions)
      .catch(() => undefined);
    departmentService
      .getDepartments()
      .then(setDepts)
      .catch(() => undefined);
  }, [loadList]);
  useEffect(() => {
    void loadDetail();
    setPreview((p) => ({ ...p, result: null }));
  }, [loadDetail]);
  useEffect(() => {
    if (!selected && items?.length) {
      const pick = items.find((p) => p.status === 'APPROVED') ?? items[0];
      setParams({ id: pick._id }, { replace: true });
    }
  }, [items, selected, setParams]);

  const lineages = useMemo(() => {
    const m = new Map<string, AppraisalPolicy[]>();
    for (const p of items ?? []) {
      if (!m.has(p.lineageId)) m.set(p.lineageId, []);
      m.get(p.lineageId)!.push(p);
    }
    return [...m.values()].map((v) => v.sort((a, b) => b.version - a.version));
  }, [items]);

  const act = async (fn: () => Promise<unknown>, msg: string, then?: (r: unknown) => void) => {
    setError(null);
    try {
      const r = await fn();
      toast.addToast(msg, 'success');
      await loadList();
      if (then) then(r);
      else await loadDetail();
    } catch (e) {
      setError(formatErrorMessage(e, 'That could not be done.'));
    }
  };
  const runPreview = async () => {
    if (!detail || !preview.who) return;
    setPreview({ ...preview, busy: true });
    try {
      const r = await policyService.preview(detail.policy._id, preview.who.id, preview.year || currentYear);
      setPreview({ ...preview, result: r.result, busy: false });
    } catch (e) {
      setError(formatErrorMessage(e, 'The preview could not be worked out.'));
      setPreview({ ...preview, busy: false });
    }
  };

  const pol = detail?.policy;
  const acc = detail?.access;
  const mayPreview = role === 'HOD' || role === 'DEAN' || role === 'PRINCIPAL';

  return (
    <div className="container-fluid py-3">
      <PageHeader
        title="Appraisal Policies"
        subtitle="Your institution’s own appraisal rules. Drafted by administrators, HODs and Deans, approved by the Principal; approved versions never change."
        actions={
          canEdit &&
          options &&
          !editor && (
            <Button onClick={() => setEditor({ initial: blankPolicy() })}>
              <i className="bi bi-plus-lg" aria-hidden /> New policy
            </Button>
          )
        }
      />
      {error && (
        <div className="alert alert-danger py-2" role="alert">
          {error}
        </div>
      )}
      {editor && options ? (
        <PolicyEditor
          initial={editor.initial}
          id={editor.id}
          options={options}
          depts={depts}
          onCancel={() => setEditor(null)}
          onSaved={(p) => {
            setEditor(null);
            toast.addToast('Draft saved', 'success');
            void loadList();
            if (p._id === selected) void loadDetail();
            else setParams({ id: p._id });
          }}
        />
      ) : items === null ? (
        <p className="text-muted">Loading…</p>
      ) : items.length === 0 ? (
        <EmptyState title="No appraisal policy yet" message={canEdit ? 'Create the first policy: its categories, the rules that turn records into marks, and targets. The Principal approves it before it is used.' : 'The institution has not approved an appraisal policy yet.'} />
      ) : (
        <div className="row g-3">
          <div className="col-lg-3">
            <div className="list-group small">
              {lineages.map((versions) => (
                <div key={versions[0].lineageId} className="list-group-item">
                  <div className="fw-semibold">{versions[0].name}</div>
                  <div className="text-muted mb-1">{versions[0].scheme}</div>
                  {versions.map((v) => (
                    <button key={v._id} type="button" className={`btn btn-sm w-100 text-start d-flex justify-content-between align-items-center mb-1 ${v._id === selected ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setParams({ id: v._id })}>
                      <span>Version {v.version}</span>
                      <span className="small">{POLICY_STATUS_LABELS[v.status]}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="col-lg-9">
            {!pol ? (
              <p className="text-muted">Loading…</p>
            ) : (
              <>
                <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                  <h2 className="h5 mb-0">
                    {pol.name} <span className="text-muted">· version {pol.version}</span>
                  </h2>
                  <Badge variant={STATUS_VARIANT[pol.status]}>{POLICY_STATUS_LABELS[pol.status]}</Badge>
                  <div className="ms-auto d-flex flex-wrap gap-2">
                    {acc?.canEdit && options && (
                      <Button size="sm" variant="secondary" onClick={() => setEditor({ initial: fromPolicy(pol), id: pol._id })}>
                        Edit
                      </Button>
                    )}
                    {acc?.canRecommend && (
                      <Button size="sm" onClick={() => void act(() => policyService.recommend(pol._id, window.prompt('Comment for the Principal (optional)') ?? undefined), 'Sent to the Principal')}>
                        Recommend to the Principal
                      </Button>
                    )}
                    {acc?.canApprove && (
                      <Button size="sm" onClick={() => window.confirm(`Approve version ${pol.version}? From ${day(pol.effectiveFrom)} it is used for every appraisal, and it can no longer be changed.`) && void act(() => policyService.approve(pol._id), 'Policy approved')}>
                        Approve
                      </Button>
                    )}
                    {acc?.canReturn && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const c = window.prompt('What needs to change?');
                          if (c?.trim()) void act(() => policyService.returnToDraft(pol._id, c.trim()), 'Returned for changes');
                        }}
                      >
                        Return
                      </Button>
                    )}
                    {acc?.canRevise && (
                      <Button size="sm" variant="secondary" onClick={() => void act(() => policyService.revise(pol._id), 'New version started', (r) => setParams({ id: (r as AppraisalPolicy)._id }))}>
                        Start a new version
                      </Button>
                    )}
                    {acc?.canDelete && (
                      <Button size="sm" variant="secondary" onClick={() => window.confirm('Delete this draft?') && void act(() => policyService.remove(pol._id), 'Draft deleted', () => setParams({}))}>
                        Delete draft
                      </Button>
                    )}
                  </div>
                </div>
                <p className="small text-muted mb-2">
                  {pol.scheme} · effective {day(pol.effectiveFrom)}
                  {pol.effectiveTo ? ` to ${day(pol.effectiveTo)}` : ''}
                  {pol.totalCap != null ? ` · out of ${fmt(pol.totalCap)}` : ''} · rounded {pol.rounding.mode === 'ROUND' ? 'to the nearest' : pol.rounding.mode === 'FLOOR' ? 'down' : 'up'} to {pol.rounding.decimals} decimal{pol.rounding.decimals === 1 ? '' : 's'}
                  {pol.approvedAt && typeof pol.approvedBy === 'object' ? ` · approved by ${pol.approvedBy.name} on ${day(pol.approvedAt)}` : ''}
                </p>
                {pol.status === 'RECOMMENDED' && typeof pol.recommendedBy === 'object' && <div className="alert alert-warning py-2 small">Recommended by {pol.recommendedBy.name}. Waiting for the Principal’s approval.</div>}
                {pol.description && <p className="small">{pol.description}</p>}
                {pol.changeSummary && (
                  <p className="small">
                    <span className="text-muted">Changes in this version:</span> {pol.changeSummary}
                  </p>
                )}

                {pol.categories.map((c) => {
                  const rules = pol.rules.filter((r) => r.categoryKey === c.key);
                  return (
                    <section key={c.key} className="card mb-3">
                      <div className="card-header d-flex justify-content-between">
                        <h3 className="h6 mb-0">{c.label}</h3>
                        {c.cap != null && <span className="small text-muted">at most {fmt(c.cap)}</span>}
                      </div>
                      {rules.length === 0 ? (
                        <p className="small text-muted m-3">No rules.</p>
                      ) : (
                        <ul className="list-group list-group-flush small">
                          {rules.map((r) => (
                            <li key={r.key} className="list-group-item">
                              <div className="fw-semibold">
                                {r.label} {r.sign === 'DEDUCT' && <Badge variant="danger">Deduction</Badge>}
                              </div>
                              <div className="text-muted">
                                {METRIC_LABELS[r.metric]} ({MEASURE_LABELS[r.measure].toLowerCase()}){filterText(r) ? ` · ${filterText(r)}` : ''}
                              </div>
                              <div>{describe(r)}</div>
                              {r.eligibility && scopeText(r.eligibility, depts) !== 'Everyone' && <div className="text-muted">Applies to: {scopeText(r.eligibility, depts)}</div>}
                              {r.description && <div className="text-muted">{r.description}</div>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}

                {pol.targets.length > 0 && (
                  <section className="card mb-3">
                    <div className="card-header">
                      <h3 className="h6 mb-0">Targets</h3>
                    </div>
                    <ul className="list-group list-group-flush small">
                      {pol.targets.map((t) => (
                        <li key={t.key} className="list-group-item d-flex justify-content-between flex-wrap gap-2">
                          <span>
                            {t.label} <span className="text-muted">· {scopeText(t.scope, depts)}</span>
                          </span>
                          <span>
                            at least {fmt(t.minMarks)} in {t.categoryKey ? pol.categories.find((c) => c.key === t.categoryKey)?.label ?? t.categoryKey : 'total'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {mayPreview && (
                  <section className="card mb-3">
                    <div className="card-header">
                      <h3 className="h6 mb-0">Try these rules on a faculty member</h3>
                    </div>
                    <div className="card-body small">
                      <div className="row g-2 align-items-end">
                        <div className="col-md-6">
                          <label className="form-label mb-1" htmlFor="pv-who">
                            Faculty member
                          </label>
                          <PersonPicker kind="FACULTY" id="pv-who" value={preview.who} onChange={(w) => setPreview({ ...preview, who: w, result: null })} />
                        </div>
                        <div className="col-md-3">
                          <label className="form-label mb-1" htmlFor="pv-year">
                            Academic year
                          </label>
                          <input id="pv-year" className="form-control form-control-sm" placeholder={currentYear} value={preview.year} onChange={(e) => setPreview({ ...preview, year: e.target.value })} />
                        </div>
                        <div className="col-md-3">
                          <Button size="sm" disabled={!preview.who || preview.busy} onClick={() => void runPreview()}>
                            {preview.busy ? 'Working…' : 'Work it out'}
                          </Button>
                        </div>
                      </div>
                      <p className="text-muted mt-2 mb-0">Nothing is saved. You can try drafts before recommending them; only faculty you may review can be chosen.</p>
                    </div>
                    {preview.result && (
                      <div className="card-body pt-0">
                        <p className="small mb-2">
                          <strong>{fmt(preview.result.totals.verified)}</strong> verified · {fmt(preview.result.totals.provisional)} provisional
                        </p>
                        <ScoreBreakdown result={preview.result} />
                      </div>
                    )}
                  </section>
                )}

                <section className="card mb-3">
                  <div className="card-header">
                    <h3 className="h6 mb-0">History</h3>
                  </div>
                  <ul className="list-group list-group-flush small">
                    {[...pol.history].reverse().map((h, i) => (
                      <li key={i} className="list-group-item">
                        <strong>{ACTION_LABELS[h.action] ?? h.action}</strong> · {h.byName} ({h.role.toLowerCase()}) · {day(h.at)}
                        {h.comment && <div className="text-muted">{h.comment}</div>}
                      </li>
                    ))}
                  </ul>
                </section>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AppraisalPoliciesPage;
