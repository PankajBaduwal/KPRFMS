import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, EmptyState, Modal, PageHeader, useToast } from '../components';
import { PersonPicker, type PickedPerson } from '../components/research/PersonPicker';
import {
  COMPONENT_LABELS,
  FEEDBACK_COMPONENTS,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_TERMS,
  feedbackService,
  type FacultyFeedbackSummary,
  type FeedbackComponent,
  type FeedbackPolicy,
  type FeedbackScale,
  type FeedbackScore,
  type ImportResult,
} from '../services/professional.service';
import { useAcademicYears } from '../hooks/useAcademicYears';
import { useAuthStore } from '../stores/authStore';
import { formatErrorMessage } from '../utils/errorHandler';

/**
 * Student feedback as aggregate scores (average and response count per course or semester), on
 * 5-, 10-, 100-point or custom scales. Scores come from the ERP, an Excel sheet or are typed in,
 * and count once an authorised HOD, Dean or Principal has approved them.
 */

type Tab = 'scores' | 'summary' | 'import' | 'settings';
const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger'> = { APPROVED: 'success', PENDING_APPROVAL: 'warning', REJECTED: 'danger' };
const pct = (n?: number | null) => (n == null ? '—' : `${n.toFixed(1)}%`);

const ScoreEditor: React.FC<{ open: boolean; scales: FeedbackScale[]; academicYear: string; onClose: () => void; onSaved: () => void }> = ({ open, scales, academicYear, onClose, onSaved }) => {
  const active = scales.filter((s) => s.status === 'ACTIVE');
  const blank = () => ({ faculty: null as PickedPerson | null, academicYear, term: 'ODD', semesterNumber: '', courseCode: '', courseName: '', component: 'THEORY' as FeedbackComponent, scaleId: active[0]?._id ?? '', average: '', responseCount: '', source: 'MANUAL', sourceRef: '', reportUrl: '' });
  const [d, setD] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (open) {
      setD(blank());
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const scale = active.find((s) => s._id === d.scaleId);
  const save = async () => {
    setError(null);
    if (!d.faculty) return setError('Choose the faculty member.');
    setSaving(true);
    try {
      await feedbackService.save({
        facultyId: d.faculty.id,
        academicYear: d.academicYear,
        term: d.term,
        semesterNumber: d.semesterNumber ? Number(d.semesterNumber) : undefined,
        courseCode: d.component === 'OVERALL' ? '' : d.courseCode.trim(),
        courseName: d.courseName.trim() || undefined,
        component: d.component,
        scaleId: d.scaleId,
        average: Number(d.average),
        responseCount: Number(d.responseCount),
        source: d.source,
        sourceRef: d.sourceRef.trim() || undefined,
        reportUrl: d.reportUrl.trim() || undefined,
      });
      toast.addToast('Feedback saved', 'success');
      onSaved();
    } catch (e) {
      setError(formatErrorMessage(e, 'The score could not be saved.'));
    } finally {
      setSaving(false);
    }
  };
  const f = (k: keyof typeof d, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, cls = 'col-md-3') => (
    <div className={cls}>
      <label className="form-label mb-1" htmlFor={`fb-${k}`}>
        {label}
      </label>
      <input id={`fb-${k}`} className="form-control form-control-sm" value={d[k] as string} onChange={(e) => setD({ ...d, [k]: e.target.value })} {...props} />
    </div>
  );
  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title="Record a feedback score"
      size="lg"
      footer={
        <div className="d-flex justify-content-end gap-2 w-100">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || !d.average || !d.responseCount}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      }
    >
      <div className="row g-2 small">
        <div className="col-12">
          <label className="form-label mb-1" htmlFor="fb-faculty">Faculty member</label>
          <PersonPicker kind="FACULTY" id="fb-faculty" value={d.faculty} onChange={(p) => setD({ ...d, faculty: p })} />
        </div>
        {f('academicYear', 'Academic year', { placeholder: '2025-2026' })}
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="fb-term">Term</label>
          <select id="fb-term" className="form-select form-select-sm" value={d.term} onChange={(e) => setD({ ...d, term: e.target.value })}>
            {FEEDBACK_TERMS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
        {f('semesterNumber', 'Semester', { type: 'number', min: 1, max: 12 })}
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="fb-component">Component</label>
          <select id="fb-component" className="form-select form-select-sm" value={d.component} onChange={(e) => setD({ ...d, component: e.target.value as FeedbackComponent })}>
            {FEEDBACK_COMPONENTS.map((c) => (
              <option key={c} value={c}>
                {COMPONENT_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        {d.component !== 'OVERALL' && f('courseCode', 'Course code', { maxLength: 30 })}
        {d.component !== 'OVERALL' && f('courseName', 'Course name', {}, 'col-md-5')}
        <div className="col-md-4">
          <label className="form-label mb-1" htmlFor="fb-scale">Scale</label>
          <select id="fb-scale" className="form-select form-select-sm" value={d.scaleId} onChange={(e) => setD({ ...d, scaleId: e.target.value })}>
            {active.map((s) => (
              <option key={s._id} value={s._id}>
                {s.name} ({s.min}–{s.max})
              </option>
            ))}
          </select>
        </div>
        {f('average', `Average${scale ? ` (${scale.min}–${scale.max})` : ''}`, { type: 'number', step: '0.01', min: scale?.min, max: scale?.max })}
        {f('responseCount', 'Responses', { type: 'number', min: 1 })}
        <div className="col-md-3">
          <label className="form-label mb-1" htmlFor="fb-source">Source</label>
          <select id="fb-source" className="form-select form-select-sm" value={d.source} onChange={(e) => setD({ ...d, source: e.target.value })}>
            <option value="MANUAL">Entered by hand</option>
            <option value="ERP">ERP</option>
            <option value="EXCEL">Excel sheet</option>
          </select>
        </div>
        {f('sourceRef', 'Source reference', {}, 'col-md-4')}
        {f('reportUrl', 'Feedback report (link)', { placeholder: 'https://…' }, 'col-md-5')}
        <p className="text-muted col-12 mb-0">Enter the aggregate only — never individual student responses. A score you enter for your department is approved at once; an Administrator’s entry waits for the HOD, Dean or Principal.</p>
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

const ImportPanel: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<'EXCEL' | 'ERP'>('EXCEL');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const run = async (commit: boolean) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await feedbackService.importFile(file, source, commit);
      setResult(r);
      if (commit) {
        toast.addToast(`Imported ${r.summary.valid} score(s)`, 'success');
        onDone();
      }
    } catch (e) {
      setError(formatErrorMessage(e, 'The file could not be checked.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="small">
      <p className="text-muted">Upload the ERP export or an Excel sheet of aggregate scores: one row per faculty member, course and component. Check it first; nothing is saved until you import.</p>
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <Button variant="secondary" size="sm" onClick={() => void feedbackService.downloadTemplate().catch((e) => setError(formatErrorMessage(e, 'The template could not be downloaded.')))}>
          <i className="bi bi-download" aria-hidden /> Template
        </Button>
        <input
          type="file"
          accept=".xlsx,.csv"
          aria-label="Feedback file"
          className="form-control form-control-sm w-auto"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setResult(null);
          }}
        />
        <select aria-label="Source" className="form-select form-select-sm w-auto" value={source} onChange={(e) => setSource(e.target.value as 'EXCEL' | 'ERP')}>
          <option value="EXCEL">Excel sheet</option>
          <option value="ERP">ERP export</option>
        </select>
        <Button size="sm" disabled={!file || busy} onClick={() => void run(false)}>
          Check file
        </Button>
        {result && !result.committed && result.summary.valid > 0 && (
          <Button size="sm" variant="success" disabled={busy} onClick={() => void run(true)}>
            Import {result.summary.valid} valid row{result.summary.valid === 1 ? '' : 's'}
          </Button>
        )}
      </div>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {result && (
        <>
          <p>
            {result.committed ? 'Imported.' : 'Checked; nothing saved yet.'} {result.summary.total} rows: <strong>{result.summary.valid} valid</strong>
            {result.summary.errors ? <span className="text-danger">, {result.summary.errors} with problems</span> : null}
            {result.summary.approvedOnSave ? `, ${result.summary.approvedOnSave} approved on import` : ''}.
          </p>
          <div className="table-responsive">
            <table className="table table-sm small">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Employee</th>
                  <th>Course</th>
                  <th>Component</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.row} className={r.action === 'ERROR' ? 'table-danger' : ''}>
                    <td>{r.row}</td>
                    <td>
                      {r.employeeId}
                      {r.facultyName ? ` · ${r.facultyName}` : ''}
                    </td>
                    <td>{r.courseCode || '—'}</td>
                    <td>{r.component}</td>
                    <td>{r.action === 'ERROR' ? r.errors.join(' ') : r.status === 'APPROVED' ? 'Saved, approved' : 'Saved, awaiting approval'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

const SettingsPanel: React.FC<{ scales: FeedbackScale[]; policy: FeedbackPolicy | null; leader: boolean; hod: boolean; onChanged: () => void }> = ({ scales, policy, leader, hod, onChanged }) => {
  const [w, setW] = useState<FeedbackPolicy | null>(policy);
  const [scale, setScale] = useState({ name: '', min: '1', max: '', description: '' });
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => setW(policy), [policy]);
  const go = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    try {
      await fn();
      toast.addToast(msg, 'success');
      onChanged();
    } catch (e) {
      setError(formatErrorMessage(e, 'That could not be done.'));
    }
  };
  return (
    <div className="row g-4 small">
      <div className="col-lg-7">
        <h6>Rating scales</h6>
        <table className="table table-sm">
          <thead>
            <tr>
              <th>Scale</th>
              <th>Range</th>
              <th>For</th>
              <th>Status</th>
              {leader && <th />}
            </tr>
          </thead>
          <tbody>
            {scales.map((s) => (
              <tr key={s._id}>
                <td>
                  {s.name}
                  {s.description && <div className="text-muted">{s.description}</div>}
                </td>
                <td>
                  {s.min}–{s.max}
                </td>
                <td>{s.departmentId?.code ?? 'Institution'}</td>
                <td>{s.status === 'ACTIVE' ? <Badge variant="success">Active</Badge> : <Badge variant="warning">Proposed</Badge>}</td>
                {leader && (
                  <td className="text-end">
                    {s.status === 'PROPOSED' && (
                      <Button size="sm" onClick={() => void go(() => feedbackService.decideScale(s._id, 'APPROVE'), 'Scale approved')}>
                        Approve
                      </Button>
                    )}{' '}
                    {!s.isDefault && (
                      <Button size="sm" variant="secondary" onClick={() => void go(() => feedbackService.decideScale(s._id, 'RETIRE'), 'Scale retired')}>
                        Retire
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {(leader || hod) && (
          <div className="d-flex flex-wrap gap-2 align-items-end">
            <div>
              <label className="form-label mb-1" htmlFor="sc-name">New scale</label>
              <input id="sc-name" className="form-control form-control-sm" placeholder="e.g. 4-point lab scale" value={scale.name} onChange={(e) => setScale({ ...scale, name: e.target.value })} />
            </div>
            <div style={{ width: 80 }}>
              <label className="form-label mb-1" htmlFor="sc-min">From</label>
              <input id="sc-min" type="number" min={0} className="form-control form-control-sm" value={scale.min} onChange={(e) => setScale({ ...scale, min: e.target.value })} />
            </div>
            <div style={{ width: 80 }}>
              <label className="form-label mb-1" htmlFor="sc-max">To</label>
              <input id="sc-max" type="number" min={1} className="form-control form-control-sm" value={scale.max} onChange={(e) => setScale({ ...scale, max: e.target.value })} />
            </div>
            <Button
              size="sm"
              disabled={!scale.name.trim() || !scale.max}
              onClick={() =>
                void go(async () => {
                  await feedbackService.createScale({ name: scale.name.trim(), min: Number(scale.min), max: Number(scale.max), description: scale.description || undefined });
                  setScale({ name: '', min: '1', max: '', description: '' });
                }, leader ? 'Scale added' : 'Scale proposed to the Dean')
              }
            >
              {leader ? 'Add scale' : 'Propose scale'}
            </Button>
          </div>
        )}
        {hod && !leader && <p className="text-muted mt-2">A scale you propose can be used once the Dean or Principal approves it.</p>}
      </div>
      <div className="col-lg-5">
        <h6>Weightage</h6>
        {w && (
          <>
            <p className="text-muted">How theory, lab and overall scores combine into one verified average, and the fewest responses a score needs to count.</p>
            {FEEDBACK_COMPONENTS.map((c) => (
              <div key={c} className="d-flex align-items-center gap-2 mb-1">
                <label htmlFor={`w-${c}`} style={{ width: 140 }}>
                  {COMPONENT_LABELS[c]}
                </label>
                <input id={`w-${c}`} type="number" min={0} max={100} className="form-control form-control-sm" style={{ width: 90 }} disabled={!leader} value={w.componentWeights[c]} onChange={(e) => setW({ ...w, componentWeights: { ...w.componentWeights, [c]: Number(e.target.value) } })} />
              </div>
            ))}
            <div className="d-flex align-items-center gap-2 mb-2">
              <label htmlFor="w-min" style={{ width: 140 }}>
                Minimum responses
              </label>
              <input id="w-min" type="number" min={0} className="form-control form-control-sm" style={{ width: 90 }} disabled={!leader} value={w.minResponses} onChange={(e) => setW({ ...w, minResponses: Number(e.target.value) })} />
            </div>
            {leader ? (
              <Button size="sm" onClick={() => void go(() => feedbackService.savePolicy({ componentWeights: w.componentWeights, minResponses: w.minResponses }), 'Weightage saved')}>
                Save weightage
              </Button>
            ) : (
              <p className="text-muted">Set by the Dean or Principal.</p>
            )}
          </>
        )}
      </div>
      {error && (
        <div className="col-12">
          <div className="alert alert-danger py-2 mb-0">{error}</div>
        </div>
      )}
    </div>
  );
};

const StudentFeedbackPage: React.FC = () => {
  const role = useAuthStore((st) => st.user?.role) ?? '';
  const leader = ['PRINCIPAL', 'DEAN'].includes(role);
  const hod = role === 'HOD';
  const manager = leader || hod || role === 'ADMIN';
  const { currentYear, options: yearOptions } = useAcademicYears();
  const [tab, setTab] = useState<Tab>('scores');
  const [academicYear, setAcademicYear] = useState('');
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<FeedbackScore[] | null>(null);
  const [summary, setSummary] = useState<FacultyFeedbackSummary[] | null>(null);
  const [scales, setScales] = useState<FeedbackScale[]>([]);
  const [policy, setPolicy] = useState<FeedbackPolicy | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    if (!academicYear && currentYear) setAcademicYear(currentYear);
  }, [currentYear, academicYear]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [list, sum, sc, pol] = await Promise.all([
        feedbackService.list({ academicYear: academicYear || undefined, term: term || undefined, status: status || undefined }),
        feedbackService.summary({ academicYear: academicYear || undefined, term: term || undefined }),
        feedbackService.scales(),
        feedbackService.policy(),
      ]);
      setRows(list);
      setSummary(sum.faculty);
      setScales(sc);
      setPolicy(pol);
    } catch (e) {
      setError(formatErrorMessage(e, 'Feedback could not be loaded.'));
      setRows([]);
    }
  }, [academicYear, term, status]);
  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (r: FeedbackScore, decision: 'APPROVE' | 'REJECT') => {
    const comment = decision === 'REJECT' ? window.prompt('Why is this score rejected?') ?? '' : undefined;
    if (decision === 'REJECT' && !comment?.trim()) return;
    try {
      await feedbackService.decide(r._id, decision, comment);
      toast.addToast(decision === 'APPROVE' ? 'Approved' : 'Rejected', 'success');
      void load();
    } catch (e) {
      setError(formatErrorMessage(e, 'That could not be done.'));
    }
  };
  const pending = (rows ?? []).filter((r) => r.canApprove).length;
  const tabs: Array<[Tab, string]> = [
    ['scores', pending ? `Scores (${pending} to approve)` : 'Scores'],
    ['summary', 'Verified averages'],
    ...(manager ? ([['import', 'Import from ERP / Excel']] as Array<[Tab, string]>) : []),
    ['settings', 'Scales & weightage'],
  ];

  return (
    <div className="container-fluid py-3">
      <PageHeader
        title="Student Feedback"
        subtitle={manager ? 'Aggregate feedback scores per course and semester. Only approved scores with enough responses count in the verified average.' : 'Your student feedback scores. Only approved scores with enough responses count in your verified average.'}
        actions={
          manager && (
            <Button onClick={() => setAdding(true)}>
              <i className="bi bi-plus-lg" aria-hidden /> Record a score
            </Button>
          )
        }
      />
      <ul className="nav nav-tabs mb-3">
        {tabs.map(([k, label]) => (
          <li className="nav-item" key={k}>
            <button type="button" className={`nav-link ${tab === k ? 'active' : ''}`} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
              {label}
            </button>
          </li>
        ))}
      </ul>
      {(tab === 'scores' || tab === 'summary') && (
        <div className="d-flex flex-wrap gap-2 mb-2">
          <select aria-label="Academic year" className="form-select form-select-sm w-auto" value={academicYear} onChange={(e) => setAcademicYear(e.target.value)}>
            <option value="">All years</option>
            {yearOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select aria-label="Term" className="form-select form-select-sm w-auto" value={term} onChange={(e) => setTerm(e.target.value)}>
            <option value="">All terms</option>
            {FEEDBACK_TERMS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          {tab === 'scores' && (
            <select aria-label="Status" className="form-select form-select-sm w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any status</option>
              {Object.entries(FEEDBACK_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {error && <div className="alert alert-danger py-2">{error}</div>}

      {tab === 'scores' &&
        (rows === null ? (
          <p className="text-muted">Loading…</p>
        ) : rows.length === 0 ? (
          <EmptyState title="No feedback scores" message={manager ? 'Import the ERP export or an Excel sheet, or record a score by hand.' : 'Your department has not recorded feedback for this period yet.'} />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle small">
              <thead>
                <tr>
                  {manager && <th>Faculty</th>}
                  <th>Period</th>
                  <th>Course</th>
                  <th>Component</th>
                  <th className="text-end">Average</th>
                  <th className="text-end">%</th>
                  <th className="text-end">Responses</th>
                  <th>Source</th>
                  <th>Status</th>
                  {manager && <th />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id}>
                    {manager && (
                      <td>
                        {r.facultyName}
                        <div className="text-muted">{r.employeeId}</div>
                      </td>
                    )}
                    <td className="text-nowrap">
                      {r.academicYear} {r.term}
                      {r.semesterNumber ? ` · Sem ${r.semesterNumber}` : ''}
                    </td>
                    <td>{r.courseCode ? `${r.courseCode}${r.courseName ? ` · ${r.courseName}` : ''}` : 'Semester'}</td>
                    <td>{COMPONENT_LABELS[r.component]}</td>
                    <td className="text-end text-nowrap">
                      {r.average} / {r.scaleMax}
                    </td>
                    <td className="text-end">{pct(r.percent)}</td>
                    <td className={`text-end ${policy && r.responseCount < policy.minResponses ? 'text-warning' : ''}`} title={policy && r.responseCount < policy.minResponses ? `Fewer than ${policy.minResponses} responses: not counted` : undefined}>
                      {r.responseCount}
                    </td>
                    <td>
                      {r.source === 'MANUAL' ? 'Entered' : r.source}
                      {r.reportUrl && (
                        <>
                          {' '}
                          ·{' '}
                          <a href={r.reportUrl} target="_blank" rel="noreferrer noopener">
                            report
                          </a>
                        </>
                      )}
                    </td>
                    <td>
                      <Badge variant={STATUS_VARIANT[r.status]}>{FEEDBACK_STATUS_LABELS[r.status]}</Badge>
                    </td>
                    {manager && (
                      <td className="text-end text-nowrap">
                        {r.canApprove && (
                          <>
                            <Button size="sm" onClick={() => void decide(r, 'APPROVE')}>
                              Approve
                            </Button>{' '}
                            <Button size="sm" variant="secondary" onClick={() => void decide(r, 'REJECT')}>
                              Reject
                            </Button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {tab === 'summary' &&
        (summary === null ? (
          <p className="text-muted">Loading…</p>
        ) : summary.length === 0 ? (
          <EmptyState title="No verified feedback" message="Averages appear here once scores are approved." />
        ) : (
          <>
            {policy && (
              <p className="text-muted small">
                Weights: theory {policy.componentWeights.THEORY}, lab {policy.componentWeights.LAB}, overall {policy.componentWeights.OVERALL}. Within each component, scores are weighted by responses. Scores on different scales are compared on their 0–100 equivalent. At least {policy.minResponses} responses needed.
              </p>
            )}
            <div className="table-responsive">
              <table className="table table-sm align-middle small">
                <thead>
                  <tr>
                    <th>Faculty</th>
                    <th className="text-end">Verified average</th>
                    <th className="text-end">Theory</th>
                    <th className="text-end">Lab</th>
                    <th className="text-end">Overall</th>
                    <th>By course</th>
                    <th>Not counted</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((f) => (
                    <tr key={f.facultyId}>
                      <td>
                        {f.facultyName}
                        <div className="text-muted">{f.employeeId}</div>
                      </td>
                      <td className="text-end fw-semibold">{pct(f.verifiedPercent)}</td>
                      {FEEDBACK_COMPONENTS.map((c) => (
                        <td key={c} className="text-end">
                          {pct(f.components[c]?.percent)}
                          {f.components[c] && <div className="text-muted">{f.components[c]!.responses} resp.</div>}
                        </td>
                      ))}
                      <td>
                        {f.byCourse.map((c) => (
                          <div key={`${c.academicYear}${c.term}${c.courseCode}`}>
                            {c.courseCode}: {pct(c.verifiedPercent)}
                          </div>
                        ))}
                      </td>
                      <td className="text-muted">
                        {[f.notCounted.pending && `${f.notCounted.pending} awaiting approval`, f.notCounted.tooFewResponses && `${f.notCounted.tooFewResponses} too few responses`, f.notCounted.rejected && `${f.notCounted.rejected} rejected`].filter(Boolean).join(', ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ))}

      {tab === 'import' && manager && <ImportPanel onDone={() => void load()} />}
      {tab === 'settings' && <SettingsPanel scales={scales} policy={policy} leader={leader} hod={hod} onChanged={() => void load()} />}

      <ScoreEditor
        open={adding}
        scales={scales}
        academicYear={academicYear || currentYear || ''}
        onClose={() => setAdding(false)}
        onSaved={() => {
          setAdding(false);
          void load();
        }}
      />
    </div>
  );
};

export default StudentFeedbackPage;
