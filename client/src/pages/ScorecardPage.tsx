import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Badge, Button, EmptyState, Modal, PageHeader, useToast } from '../components';
import {
  SCORECARD_STATUS_LABELS,
  fmt,
  policyService,
  scorecardService,
  type AppraisalPolicy,
  type ResultItem,
  type ScoreResult,
  type ScorecardRow,
  type ScorecardView,
} from '../services/appraisal-engine.service';
import { useAcademicYears } from '../hooks/useAcademicYears';
import { useAuthStore } from '../stores/authStore';
import { formatErrorMessage } from '../utils/errorHandler';
import { ROUTES } from '../constants/routes';

/**
 * The appraisal scorecard: marks worked out live from the faculty member's linked records under the
 * institution's approved policy. Verified counts verified records only; provisional adds records
 * awaiting approval. Each item shows its rule in words and the records behind it.
 */

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'primary'> = {
  NOT_SUBMITTED: 'neutral',
  SUBMITTED: 'info',
  RETURNED: 'warning',
  REVIEWED: 'primary',
  SIGNED_OFF: 'success',
  APPEALED: 'danger',
};
const SOURCE_LABELS: Record<string, string> = {
  PUBLICATION: 'Publication',
  CITATION_SNAPSHOT: 'Citation snapshot',
  PATENT: 'Patent',
  COPYRIGHT: 'Copyright',
  PROJECT: 'Project',
  CONSULTANCY: 'Consultancy',
  ACTIVITY: 'Event',
  COMMITTEE: 'Committee',
  COURSE: 'Course',
  ACHIEVEMENT: 'Achievement',
  PHD_SCHOLAR: 'PhD scholar',
  STUDENT_PROJECT: 'Student project',
  PROTOTYPE: 'Prototype',
  STUDENT_FEEDBACK: 'Student feedback',
};
const ACTION_LABELS: Record<string, string> = {
  SUBMITTED: 'Submitted',
  RESUBMITTED: 'Resubmitted',
  RETURNED: 'Returned for correction',
  REVIEWED: 'Reviewed',
  ADJUSTED: 'Adjusted',
  ADJUSTMENT_WITHDRAWN: 'Adjustment withdrawn',
  SIGNED_OFF: 'Signed off',
  APPEALED: 'Appealed',
  APPEAL_UPHELD: 'Appeal upheld',
  APPEAL_DISMISSED: 'Appeal dismissed',
};
const when = (d?: string) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const valueText = (it: ResultItem, v: number) => (it.measure === 'AMOUNT' ? `₹${fmt(v, 0)}` : it.measure === 'HOURS' ? `${fmt(v)} h` : fmt(v));

// ---------------- Shared breakdown ----------------
const ItemRow: React.FC<{ it: ResultItem }> = ({ it }) => {
  const [open, setOpen] = useState(false);
  const off = !it.eligible || !it.verified.counted;
  return (
    <>
      <tr className={off ? 'text-muted' : undefined}>
        <td>
          <div className="fw-semibold">{it.label}</div>
          <div className="text-muted">{it.formula}</div>
          {it.note && <div className="text-warning-emphasis">{it.note}</div>}
        </td>
        <td className="text-end text-nowrap">{valueText(it, it.verified.value)}</td>
        <td className="text-end fw-semibold">{it.eligible ? fmt(it.verified.marks) : '—'}</td>
        <td className="text-end text-nowrap">
          {it.pending > 0 ? (
            <>
              {fmt(it.provisional.marks)}
              <div>
                <Badge variant="warning">{it.pending} awaiting approval</Badge>
              </div>
            </>
          ) : (
            <span className="text-muted">same</span>
          )}
        </td>
        <td className="text-end">
          {it.sources.length > 0 && (
            <button type="button" className="btn btn-link btn-sm p-0 text-nowrap" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Hide' : `${it.sources.length} record${it.sources.length === 1 ? '' : 's'}`}
            </button>
          )}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} className="bg-body-tertiary">
            <ul className="list-unstyled mb-0">
              {it.sources.map((s) => (
                <li key={`${s.type}:${s.id}`} className="d-flex flex-wrap gap-2 align-items-baseline py-1">
                  <Badge variant={s.verified ? 'success' : 'warning'}>{s.verified ? 'Verified' : 'Awaiting approval'}</Badge>
                  <span className="text-muted">{SOURCE_LABELS[s.type] ?? s.type}</span>
                  <span>{s.title}</span>
                  {s.date && <span className="text-muted">{when(s.date)}</span>}
                  {s.role && <span className="text-muted">· {s.role.replace(/_/g, ' ').toLowerCase()}</span>}
                  {s.credit !== 1 && <span className="text-muted">· credit {s.credit}</span>}
                  {s.amount != null && <span className="text-muted">· ₹{fmt(s.amount, 0)}</span>}
                  {s.hours != null && s.hours > 0 && <span className="text-muted">· {s.hours} h</span>}
                  {s.value != null && <span className="text-muted">· {fmt(s.value)}</span>}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
};

export const ScoreBreakdown: React.FC<{ result: ScoreResult }> = ({ result }) => (
  <>
    {result.categories.map((c) => {
      const items = result.items.filter((i) => i.categoryKey === c.key);
      return (
        <section key={c.key} className="card mb-3">
          <div className="card-header d-flex flex-wrap justify-content-between align-items-baseline gap-2">
            <h3 className="h6 mb-0">{c.label}</h3>
            <span className="small">
              <strong>{fmt(c.verified)}</strong> verified
              {c.provisional !== c.verified && <span className="text-muted"> · {fmt(c.provisional)} provisional</span>}
              {c.adjustments !== 0 && (
                <span className="text-muted">
                  {' '}
                  · {c.adjustments > 0 ? '+' : ''}
                  {fmt(c.adjustments)} adjusted
                </span>
              )}
              {c.cap != null && <span className="text-muted"> · at most {fmt(c.cap)}</span>}
            </span>
          </div>
          {items.length === 0 ? (
            <p className="text-muted small m-3">No rules in this category.</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle small mb-0">
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th className="text-end">Value</th>
                    <th className="text-end">Marks</th>
                    <th className="text-end">With pending</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <ItemRow key={it.ruleKey} it={it} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      );
    })}
  </>
);

const Totals: React.FC<{ result: ScoreResult; frozen?: number; frozenLabel?: string }> = ({ result, frozen, frozenLabel }) => {
  const t = result.totals;
  const box = (label: string, value: string, hint?: string, strong = false) => (
    <div className="col-6 col-xl-3">
      <div className={`card h-100 ${strong ? 'border-primary' : ''}`}>
        <div className="card-body py-2">
          <div className="text-muted small">{label}</div>
          <div className={`fs-4 ${strong ? 'fw-bold text-primary' : 'fw-semibold'}`}>{value}</div>
          {hint && <div className="text-muted small">{hint}</div>}
        </div>
      </div>
    </div>
  );
  return (
    <div className="row g-2 mb-3">
      {box('Verified', fmt(t.verified), 'From verified records only')}
      {box('Provisional', fmt(t.provisional), result.pendingRecords ? `Includes ${result.pendingRecords} record(s) awaiting approval` : 'Nothing awaiting approval')}
      {box('Adjustments', `${t.adjustments > 0 ? '+' : ''}${fmt(t.adjustments)}`, 'Reasoned changes by reviewers')}
      {frozen != null ? box(frozenLabel ?? 'Signed-off result', fmt(frozen), 'Frozen at sign-off', true) : box('Result', fmt(t.final), t.cap != null ? `Out of at most ${fmt(t.cap)}` : 'Verified + adjustments', true)}
    </div>
  );
};

const Targets: React.FC<{ result: ScoreResult }> = ({ result }) =>
  result.targets.length === 0 ? null : (
    <section className="card mb-3">
      <div className="card-header">
        <h3 className="h6 mb-0">Targets</h3>
      </div>
      <ul className="list-group list-group-flush small">
        {result.targets.map((t) => {
          const pct = t.minMarks > 0 ? Math.min(100, (t.achieved / t.minMarks) * 100) : 100;
          return (
            <li key={t.key} className="list-group-item">
              <div className="d-flex justify-content-between flex-wrap gap-2">
                <span>{t.label}</span>
                <span>
                  {fmt(t.achieved)} of {fmt(t.minMarks)}{' '}
                  {t.met ? <Badge variant="success">Met</Badge> : <Badge variant="warning">{fmt(t.remaining)} to go</Badge>}
                </span>
              </div>
              <div className="progress mt-1" style={{ height: 6 }} role="progressbar" aria-label={t.label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                <div className={`progress-bar ${t.met ? 'bg-success' : ''}`} style={{ width: `${pct}%` }} />
              </div>
              {!t.met && t.provisional >= t.minMarks && <div className="text-muted mt-1">Met once the records awaiting approval are verified.</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );

// ---------------- Text prompt modal ----------------
interface Ask {
  title: string;
  label: string;
  confirm: string;
  minLength?: number;
  optional?: boolean;
  run: (text: string) => Promise<unknown>;
}
const AskModal: React.FC<{ ask: Ask | null; onClose: () => void; onDone: () => void }> = ({ ask, onClose, onDone }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText('');
    setError(null);
  }, [ask]);
  if (!ask) return null;
  const tooShort = !ask.optional && text.trim().length < (ask.minLength ?? 1);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await ask.run(text.trim());
      onDone();
    } catch (e) {
      setError(formatErrorMessage(e, 'That could not be done.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={ask.title}
      footer={
        <div className="d-flex justify-content-end gap-2 w-100">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void go()} disabled={busy || tooShort}>
            {busy ? 'Working…' : ask.confirm}
          </Button>
        </div>
      }
    >
      <label className="form-label small" htmlFor="ask-text">
        {ask.label}
      </label>
      <textarea id="ask-text" className="form-control form-control-sm" rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={3000} />
      {ask.minLength && !ask.optional && <div className="form-text">At least {ask.minLength} characters.</div>}
      {error && (
        <div className="alert alert-danger py-2 mt-2 mb-0" role="alert">
          {error}
        </div>
      )}
    </Modal>
  );
};

const AdjustModal: React.FC<{ open: boolean; view: ScorecardView; onClose: () => void; onDone: () => void }> = ({ open, view, onClose, onDone }) => {
  const cats = view.policy?.categories ?? [];
  const [d, setD] = useState({ categoryKey: cats[0]?.key ?? '', ruleKey: '', delta: '', reason: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setD({ categoryKey: cats[0]?.key ?? '', ruleKey: '', delta: '', reason: '' });
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const rules = (view.live?.items ?? []).filter((i) => i.categoryKey === d.categoryKey);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await scorecardService.adjust(view.scorecard!._id, { categoryKey: d.categoryKey, ruleKey: d.ruleKey || undefined, delta: Number(d.delta), reason: d.reason.trim() });
      onDone();
    } catch (e) {
      setError(formatErrorMessage(e, 'The adjustment could not be saved.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title="Adjust marks"
      footer={
        <div className="d-flex justify-content-end gap-2 w-100">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void go()} disabled={busy || !d.delta || Number(d.delta) === 0 || d.reason.trim().length < 10}>
            {busy ? 'Saving…' : 'Record adjustment'}
          </Button>
        </div>
      }
    >
      <div className="row g-2 small">
        <div className="col-md-6">
          <label className="form-label mb-1" htmlFor="adj-cat">
            Category
          </label>
          <select id="adj-cat" className="form-select form-select-sm" value={d.categoryKey} onChange={(e) => setD({ ...d, categoryKey: e.target.value, ruleKey: '' })}>
            {cats.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="col-md-6">
          <label className="form-label mb-1" htmlFor="adj-rule">
            Rule (optional)
          </label>
          <select id="adj-rule" className="form-select form-select-sm" value={d.ruleKey} onChange={(e) => setD({ ...d, ruleKey: e.target.value })}>
            <option value="">The category as a whole</option>
            {rules.map((r) => (
              <option key={r.ruleKey} value={r.ruleKey}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <div className="col-md-4">
          <label className="form-label mb-1" htmlFor="adj-delta">
            Marks (+ or −)
          </label>
          <input id="adj-delta" type="number" step="0.01" className="form-control form-control-sm" value={d.delta} onChange={(e) => setD({ ...d, delta: e.target.value })} />
        </div>
        <div className="col-12">
          <label className="form-label mb-1" htmlFor="adj-reason">
            Reason (the faculty member sees it)
          </label>
          <textarea id="adj-reason" className="form-control form-control-sm" rows={3} value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })} maxLength={1000} />
          <div className="form-text">At least 10 characters. Adjustments are added after category caps and recorded in the audit log.</div>
        </div>
        {error && (
          <div className="col-12">
            <div className="alert alert-danger py-2 mb-0" role="alert">
              {error}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

// ---------------- Scorecard page ----------------
const ScorecardPage: React.FC = () => {
  const { facultyId } = useParams();
  const [params, setParams] = useSearchParams();
  const { currentYear, options: yearOptions } = useAcademicYears();
  const academicYear = params.get('academicYear') || currentYear;
  const lineageId = params.get('lineageId') || undefined;
  const me = useAuthStore((s) => s.user);
  const [view, setView] = useState<ScorecardView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLive, setShowLive] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [comment, setComment] = useState('');
  const toast = useToast();

  const setParam = (k: string, v?: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === 'academicYear') next.delete('lineageId');
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    if (!academicYear) return;
    setError(null);
    try {
      setView(facultyId ? await scorecardService.forFaculty(facultyId, academicYear, lineageId) : await scorecardService.mine(academicYear, lineageId));
    } catch (e) {
      setError(formatErrorMessage(e, 'The appraisal could not be loaded.'));
      setView(null);
    }
  }, [academicYear, lineageId, facultyId]);
  useEffect(() => {
    void load();
  }, [load]);

  const done = (msg: string) => () => {
    setAsk(null);
    setAdjusting(false);
    toast.addToast(msg, 'success');
    void load();
  };
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast.addToast(msg, 'success');
      void load();
    } catch (e) {
      setError(formatErrorMessage(e, 'That could not be done.'));
    }
  };

  const card = view?.scorecard;
  const acc = view?.access ?? {};
  const signed = card?.final;
  const shown: ScoreResult | null = signed && !showLive ? signed : view?.live ?? null;
  const status = card?.status ?? 'NOT_SUBMITTED';
  const title = facultyId ? view?.faculty.name ?? 'Appraisal' : 'My Scorecard';

  return (
    <div className="container-fluid py-3">
      <PageHeader
        title={title}
        subtitle={facultyId ? `${view?.faculty.designation ?? ''}${view?.faculty.employeeId ? ` · ${view.faculty.employeeId}` : ''}` : 'Your appraisal marks, worked out from your verified records under the institution’s approved policy.'}
        actions={
          facultyId ? (
            <Link className="btn btn-outline-secondary btn-sm" to={`${ROUTES.SCORECARDS}?academicYear=${academicYear}`}>
              Back to the list
            </Link>
          ) : undefined
        }
      />
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <select aria-label="Academic year" className="form-select form-select-sm w-auto" value={academicYear} onChange={(e) => setParam('academicYear', e.target.value)}>
          {yearOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {view && view.available.length > 1 && (
          <select aria-label="Appraisal policy" className="form-select form-select-sm w-auto" value={view.policy?.lineageId ?? ''} onChange={(e) => setParam('lineageId', e.target.value)}>
            {view.available.map((p) => (
              <option key={p.lineageId} value={p.lineageId}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {view?.policy && (
          <span className="small text-muted">
            {view.policy.name}, version {view.policy.version}
            {view.policy.status === 'SUPERSEDED' ? ' (the version this appraisal was submitted under)' : ''} ·{' '}
            <Link to={`${ROUTES.APPRAISAL_POLICIES}?id=${view.policy._id}`}>read the rules</Link>
          </span>
        )}
      </div>
      {error && (
        <div className="alert alert-danger py-2" role="alert">
          {error}
        </div>
      )}
      {!view && !error && <p className="text-muted">Loading…</p>}
      {view && !view.policy && <EmptyState title="No appraisal policy in force" message={`No approved appraisal policy covers ${view.academicYear}. Once the Principal approves one, the scores appear here.`} />}

      {view?.policy && shown && (
        <div className="row g-3">
          <div className="col-lg-8">
            <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
              <Badge variant={STATUS_VARIANT[status]}>{SCORECARD_STATUS_LABELS[status]}</Badge>
              {card?.submittedAt && <span className="small text-muted">Submitted {when(card.submittedAt)}</span>}
              {card?.signedOffAt && (
                <span className="small text-muted">
                  · Signed off by {card.signedOffByName} on {when(card.signedOffAt)}
                </span>
              )}
              {signed && (
                <div className="btn-group btn-group-sm ms-auto" role="group" aria-label="Which result to show">
                  <button type="button" className={`btn ${!showLive ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setShowLive(false)}>
                    Signed-off result
                  </button>
                  <button type="button" className={`btn ${showLive ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setShowLive(true)}>
                    Live now
                  </button>
                </div>
              )}
            </div>
            {signed && showLive && view.live && view.live.totals.final !== signed.totals.final && (
              <div className="alert alert-info py-2 small">
                Records have changed since the sign-off: live now {fmt(view.live.totals.final)}, signed off at {fmt(signed.totals.final)}. The signed-off result stands unless an appeal is upheld.
              </div>
            )}
            <Totals result={shown} frozen={signed && !showLive ? signed.totals.final : undefined} />
            <Targets result={shown} />
            <ScoreBreakdown result={shown} />
          </div>

          <div className="col-lg-4">
            <section className="card mb-3">
              <div className="card-header">
                <h3 className="h6 mb-0">{acc.isOwner ? 'Self-evaluation' : 'Review'}</h3>
              </div>
              <div className="card-body small">
                {acc.isOwner && acc.canSubmit && (
                  <>
                    <p className="mb-2">{status === 'RETURNED' ? 'Your reviewer returned this appraisal. Correct your records, then submit again.' : 'Check the marks and the records behind them. Records still awaiting approval count only once verified.'}</p>
                    <label className="form-label mb-1" htmlFor="sc-remarks">
                      Your remarks (optional)
                    </label>
                    <textarea id="sc-remarks" className="form-control form-control-sm mb-2" rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={3000} />
                    <Button onClick={() => void run(() => scorecardService.submit(academicYear, view.policy!.lineageId, remarks.trim() || undefined), 'Self-evaluation submitted')}>
                      {status === 'RETURNED' ? 'Submit again' : 'Submit self-evaluation'}
                    </Button>
                  </>
                )}
                {acc.isOwner && !acc.canSubmit && status !== 'SIGNED_OFF' && status !== 'APPEALED' && <p className="mb-0">Submitted. Your HOD reviews it, then a Dean or the Principal signs it off.</p>}
                {acc.canAppeal && (
                  <Button
                    variant="secondary"
                    onClick={() => setAsk({ title: 'Appeal this appraisal', label: 'What is wrong, and which records support your case?', confirm: 'Raise appeal', minLength: 20, run: (t) => scorecardService.appeal(card!._id, t) })}
                  >
                    Appeal
                  </Button>
                )}
                {acc.isOwner && status === 'APPEALED' && <p className="mb-0">Your appeal is with the Dean or Principal.</p>}
                {!acc.isOwner && !card && <p className="mb-0">Not submitted yet. The marks shown are live.</p>}
                {acc.canReview && (
                  <div className="d-flex flex-wrap gap-2 mb-2">
                    <Button onClick={() => setAsk({ title: 'Mark as reviewed', label: 'Comment (optional)', confirm: 'Reviewed', optional: true, run: (t) => scorecardService.review(card!._id, 'RECOMMEND', t || undefined) })}>Mark reviewed</Button>
                    <Button variant="secondary" onClick={() => setAsk({ title: 'Return for correction', label: 'What should the faculty member correct?', confirm: 'Return', minLength: 3, run: (t) => scorecardService.review(card!._id, 'RETURN', t) })}>
                      Return
                    </Button>
                  </div>
                )}
                {acc.canAdjust && (
                  <Button variant="secondary" onClick={() => setAdjusting(true)}>
                    Adjust marks
                  </Button>
                )}
                {acc.canSignOff && (
                  <div className="mt-2">
                    <Button onClick={() => setAsk({ title: 'Sign off', label: 'Comment (optional). The verified result is frozen at this moment.', confirm: 'Sign off', optional: true, run: (t) => scorecardService.signOff(card!._id, t || undefined) })}>Sign off</Button>
                  </div>
                )}
                {acc.canDecideAppeal && (
                  <div className="d-flex flex-wrap gap-2 mt-2">
                    <Button onClick={() => setAsk({ title: 'Uphold the appeal', label: 'Decision (the appraisal reopens for adjustment and a new sign-off)', confirm: 'Uphold', minLength: 3, run: (t) => scorecardService.decideAppeal(card!._id, 'UPHOLD', t) })}>Uphold appeal</Button>
                    <Button variant="secondary" onClick={() => setAsk({ title: 'Dismiss the appeal', label: 'Reason (the signed-off result stands)', confirm: 'Dismiss', minLength: 3, run: (t) => scorecardService.decideAppeal(card!._id, 'DISMISS', t) })}>
                      Dismiss appeal
                    </Button>
                  </div>
                )}
                {card?.selfRemarks && (
                  <p className="mt-3 mb-0">
                    <span className="text-muted">Faculty remarks:</span> {card.selfRemarks}
                  </p>
                )}
              </div>
            </section>

            {card && card.adjustments.length > 0 && (
              <section className="card mb-3">
                <div className="card-header">
                  <h3 className="h6 mb-0">Adjustments</h3>
                </div>
                <ul className="list-group list-group-flush small">
                  {card.adjustments.map((a) => (
                    <li key={a._id} className="list-group-item">
                      <strong>
                        {a.delta > 0 ? '+' : ''}
                        {fmt(a.delta)}
                      </strong>{' '}
                      in {view.policy?.categories.find((c) => c.key === a.categoryKey)?.label ?? a.categoryKey}
                      {a.ruleKey ? ` (${view.live?.items.find((i) => i.ruleKey === a.ruleKey)?.label ?? a.ruleKey})` : ''}
                      <div>{a.reason}</div>
                      <div className="text-muted">
                        {a.byName} · {when(a.at)}
                        {acc.canAdjust && String(a.by) === me?.id && (
                          <>
                            {' '}
                            ·{' '}
                            <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => void run(() => scorecardService.withdrawAdjustment(card._id, a._id), 'Adjustment withdrawn')}>
                              withdraw
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {card && card.appeals.length > 0 && (
              <section className="card mb-3">
                <div className="card-header">
                  <h3 className="h6 mb-0">Appeals</h3>
                </div>
                <ul className="list-group list-group-flush small">
                  {card.appeals.map((a) => (
                    <li key={a._id} className="list-group-item">
                      <Badge variant={a.status === 'OPEN' ? 'warning' : a.status === 'UPHELD' ? 'success' : 'neutral'}>{a.status === 'OPEN' ? 'Open' : a.status === 'UPHELD' ? 'Upheld' : 'Dismissed'}</Badge> <span className="text-muted">{when(a.raisedAt)}</span>
                      <div>{a.reason}</div>
                      {a.decision && (
                        <div className="text-muted">
                          {a.decidedByName}: {a.decision}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {card && (
              <section className="card mb-3">
                <div className="card-header">
                  <h3 className="h6 mb-0">Comments</h3>
                </div>
                <div className="card-body small">
                  {card.comments.length === 0 && <p className="text-muted">No comments yet.</p>}
                  {card.comments.map((c, i) => (
                    <div key={i} className="mb-2">
                      <div>{c.text}</div>
                      <div className="text-muted">
                        {c.byName} · {when(c.at)}
                      </div>
                    </div>
                  ))}
                  {acc.canComment && (
                    <div className="d-flex gap-2">
                      <input aria-label="Add a comment" className="form-control form-control-sm" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder="Add a comment" />
                      <Button
                        size="sm"
                        disabled={!comment.trim()}
                        onClick={() =>
                          void run(async () => {
                            await scorecardService.comment(card._id, comment);
                            setComment('');
                          }, 'Comment added')
                        }
                      >
                        Add
                      </Button>
                    </div>
                  )}
                </div>
              </section>
            )}

            {card && (
              <section className="card mb-3">
                <div className="card-header">
                  <h3 className="h6 mb-0">History</h3>
                </div>
                <ul className="list-group list-group-flush small">
                  {[...card.history].reverse().map((h, i) => (
                    <li key={i} className="list-group-item">
                      <strong>{ACTION_LABELS[h.action] ?? h.action}</strong>
                      {h.total != null && <span className="text-muted"> · {fmt(h.total)}</span>}
                      <div className="text-muted">
                        {h.byName} ({h.role.toLowerCase()}) · {when(h.at)}
                      </div>
                      {h.comment && <div>{h.comment}</div>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}
      <AskModal ask={ask} onClose={() => setAsk(null)} onDone={done('Done')} />
      {view?.scorecard && <AdjustModal open={adjusting} view={view} onClose={() => setAdjusting(false)} onDone={done('Adjustment recorded')} />}
    </div>
  );
};

export default ScorecardPage;

// ---------------- Reviewers' list ----------------
export const ScorecardReviewPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const { currentYear, options: yearOptions } = useAcademicYears();
  const academicYear = params.get('academicYear') || currentYear;
  const [lineageId, setLineageId] = useState('');
  const [status, setStatus] = useState('');
  const [policies, setPolicies] = useState<AppraisalPolicy[]>([]);
  const [data, setData] = useState<{ policy: { name: string; version: number } | null; items: ScorecardRow[]; counts: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    policyService
      .list()
      .then((r) => setPolicies(r.items.filter((p) => p.status === 'APPROVED')))
      .catch(() => setPolicies([]));
  }, []);
  const load = useCallback(async () => {
    if (!academicYear) return;
    setError(null);
    try {
      setData(await scorecardService.list({ academicYear, lineageId: lineageId || undefined, status: status || undefined }));
    } catch (e) {
      setError(formatErrorMessage(e, 'The list could not be loaded.'));
      setData(null);
    }
  }, [academicYear, lineageId, status]);
  useEffect(() => {
    void load();
  }, [load]);

  const counts = data?.counts ?? {};
  return (
    <div className="container-fluid py-3">
      <PageHeader title="Review Scorecards" subtitle="Appraisals in your scope for the year. Open one to see the marks, the records behind them, and to review, adjust or sign off." />
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <select aria-label="Academic year" className="form-select form-select-sm w-auto" value={academicYear} onChange={(e) => setParams({ academicYear: e.target.value }, { replace: true })}>
          {yearOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {policies.length > 1 && (
          <select aria-label="Appraisal policy" className="form-select form-select-sm w-auto" value={lineageId} onChange={(e) => setLineageId(e.target.value)}>
            <option value="">Policy in force</option>
            {policies.map((p) => (
              <option key={p.lineageId} value={p.lineageId}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Status" className="form-select form-select-sm w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {Object.entries(SCORECARD_STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
              {counts[k] ? ` (${counts[k]})` : ''}
            </option>
          ))}
        </select>
        {data?.policy && (
          <span className="small text-muted">
            {data.policy.name}, version {data.policy.version}
          </span>
        )}
      </div>
      {error && (
        <div className="alert alert-danger py-2" role="alert">
          {error}
        </div>
      )}
      {data && !data.policy && <EmptyState title="No appraisal policy in force" message={`No approved appraisal policy covers ${academicYear}.`} />}
      {data?.policy &&
        (data.items.length === 0 ? (
          <EmptyState title="Nobody here" message="No faculty match these filters." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle small">
              <thead>
                <tr>
                  <th>Faculty</th>
                  <th>Department</th>
                  <th>Status</th>
                  <th className="text-end">Verified</th>
                  <th className="text-end">Result</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.facultyId}>
                    <td>
                      {r.name}
                      <div className="text-muted">
                        {r.designation}
                        {r.employeeId ? ` · ${r.employeeId}` : ''}
                      </div>
                    </td>
                    <td>{r.department?.code ?? r.department?.name ?? ''}</td>
                    <td>
                      <Badge variant={STATUS_VARIANT[r.status] ?? 'neutral'}>{SCORECARD_STATUS_LABELS[r.status] ?? r.status}</Badge>
                    </td>
                    <td className="text-end">{fmt(r.totals?.verified)}</td>
                    <td className="text-end fw-semibold">{fmt(r.totals?.final)}</td>
                    <td className="text-end">
                      <Link to={`${ROUTES.SCORECARDS}/${r.facultyId}?academicYear=${academicYear}${lineageId ? `&lineageId=${lineageId}` : ''}`}>Open</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
};
