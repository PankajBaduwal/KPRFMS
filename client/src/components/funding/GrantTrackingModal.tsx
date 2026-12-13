import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Modal, useToast } from '..';
import {
  EXPENDITURE_HEADS,
  EXPENDITURE_HEAD_LABELS,
  GRANT_CATEGORY_LABELS,
  MILESTONE_KINDS,
  MILESTONE_KIND_LABELS,
  dateInput,
  formatINR,
  fundingService,
  type ExpenditureHead,
  type GrantCategory,
  type GrantExpenditure,
  type GrantInstalment,
  type GrantMilestone,
  type GrantTracking,
  type MilestoneKind,
} from '../../services/funding.service';
import { formatErrorMessage } from '../../utils/errorHandler';
import { PersonPicker, type PickedPerson } from '../research/PersonPicker';
import { LinkedOutcomesPanel } from './LinkedOutcomesPanel';

type Tab = 'money' | 'deadlines' | 'team' | 'outcomes';
const STATE_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = { RELEASED: 'success', DONE: 'success', OVERDUE: 'danger', EXPECTED: 'neutral', UPCOMING: 'info' };
const STATE_LABEL: Record<string, string> = { RELEASED: 'Released', DONE: 'Done', OVERDUE: 'Overdue', EXPECTED: 'Expected', UPCOMING: 'Upcoming' };
const n = (s: string) => (s.trim() === '' ? undefined : Number(s));
const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null)) as T;

interface InstDraft { label: string; dueDate: string; amount: string; releasedOn: string; releasedAmount: string; reference: string; evidenceUrl: string; state?: string }
interface MileDraft { kind: MilestoneKind; title: string; dueDate: string; completedOn: string; evidenceUrl: string; note: string; state?: string }
interface ExpDraft { head: ExpenditureHead; amount: string; asOf: string; note: string; evidenceUrl: string }
interface TeamDraft { person: PickedPerson; role: string }

const Stat: React.FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => (
  <div className="col-6 col-md-3">
    <div className="border rounded p-2 h-100">
      <div className="text-muted small">{label}</div>
      <div className="fw-bold fs-6">{value}</div>
      {hint && <div className="text-muted small">{hint}</div>}
    </div>
  </div>
);

/**
 * Seed or sponsored; instalments released against the sanctioned amount; grant expenditure by head
 * (grant-specific only, not the institution's accounts); milestone and report deadlines; the
 * student team; and the outcomes that came from the grant.
 */
export const GrantTrackingModal: React.FC<{ projectId: string | null; onClose: () => void; onSaved?: () => void }> = ({ projectId, onClose, onSaved }) => {
  const { addToast } = useToast();
  const [g, setG] = useState<GrantTracking | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('money');
  const [saving, setSaving] = useState(false);
  const [inst, setInst] = useState<InstDraft[]>([]);
  const [miles, setMiles] = useState<MileDraft[]>([]);
  const [exp, setExp] = useState<ExpDraft[]>([]);
  const [team, setTeam] = useState<TeamDraft[]>([]);
  const [newStudent, setNewStudent] = useState<PickedPerson | null>(null);

  const adopt = (d: GrantTracking) => {
    setG(d);
    setInst(d.instalments.map((i) => ({ label: i.label, dueDate: dateInput(i.dueDate), amount: String(i.amount ?? ''), releasedOn: dateInput(i.releasedOn), releasedAmount: i.releasedAmount != null ? String(i.releasedAmount) : '', reference: i.reference ?? '', evidenceUrl: i.evidenceUrl ?? '', state: i.state })));
    setMiles(d.milestones.map((m) => ({ kind: m.kind, title: m.title, dueDate: dateInput(m.dueDate), completedOn: dateInput(m.completedOn), evidenceUrl: m.evidenceUrl ?? '', note: m.note ?? '', state: m.state })));
    setExp(d.expenditure.map((e) => ({ head: e.head, amount: String(e.amount), asOf: dateInput(e.asOf), note: e.note ?? '', evidenceUrl: e.evidenceUrl ?? '' })));
    setTeam(d.studentTeam.map((s) => ({ person: { id: String(s.studentId), name: s.name, detail: s.registerNumber }, role: s.role ?? '' })));
  };

  const load = useCallback(async () => {
    if (!projectId) return;
    setError('');
    try {
      adopt((await fundingService.grant(projectId)).data);
    } catch (e) {
      setError(formatErrorMessage(e));
    }
  }, [projectId]);
  useEffect(() => {
    setG(null);
    setTab('money');
    void load();
  }, [load]);

  const save = async (body: Parameters<typeof fundingService.updateGrant>[1], what: string) => {
    if (!projectId) return;
    setSaving(true);
    try {
      const res = await fundingService.updateGrant(projectId, body);
      adopt({ ...res.data, canEdit: g?.canEdit ?? true, reviewer: g?.reviewer ?? false });
      addToast(`${what} saved`, 'success');
      onSaved?.();
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveMoney = () => {
    for (const [i, x] of inst.entries()) if (!x.label.trim() || n(x.amount) === undefined) return addToast(`Instalment ${i + 1}: give a name and an amount.`, 'error');
    for (const [i, x] of exp.entries()) if (n(x.amount) === undefined || !x.asOf) return addToast(`Expenditure ${i + 1}: give an amount and a date.`, 'error');
    const instalments: GrantInstalment[] = inst.map((x) => clean({ label: x.label.trim(), dueDate: x.dueDate, amount: n(x.amount)!, releasedOn: x.releasedOn, releasedAmount: n(x.releasedAmount), reference: x.reference.trim(), evidenceUrl: x.evidenceUrl.trim() }));
    const expenditure: GrantExpenditure[] = exp.map((x) => clean({ head: x.head, amount: n(x.amount)!, asOf: x.asOf, note: x.note.trim(), evidenceUrl: x.evidenceUrl.trim() }));
    void save({ instalments, expenditure }, 'Instalments and expenditure');
  };
  const saveDeadlines = () => {
    for (const [i, m] of miles.entries()) if (m.title.trim().length < 2 || !m.dueDate) return addToast(`Deadline ${i + 1}: give a title and a due date.`, 'error');
    const milestones: GrantMilestone[] = miles.map((m) => clean({ kind: m.kind, title: m.title.trim(), dueDate: m.dueDate, completedOn: m.completedOn, evidenceUrl: m.evidenceUrl.trim(), note: m.note.trim() }));
    void save({ milestones }, 'Deadlines');
  };
  const saveTeam = () => void save({ studentTeam: team.map((t) => clean({ studentId: t.person.id, role: t.role.trim() })) }, 'Student team');
  const setCategory = (c: GrantCategory) => {
    if (c === g?.grantCategory) return;
    if (!window.confirm(`Record this as ${GRANT_CATEGORY_LABELS[c].toLowerCase()}?${c === 'SEED' ? ' Seed grants are institutional funding.' : ''}`)) return;
    void save({ grantCategory: c }, 'Grant category');
  };

  const ro = !g?.canEdit;
  const planned = inst.reduce((t, x) => t + (n(x.amount) ?? 0), 0);
  const footer = (
    <div className="d-flex justify-content-end w-100">
      <Button variant="secondary" onClick={onClose}>
        Close
      </Button>
    </div>
  );

  return (
    <Modal isOpen={!!projectId} onClose={onClose} title="Grant tracking" size="xl" footer={footer}>
      {error && <div className="alert alert-danger small py-2">{error}</div>}
      {!g && !error && <div className="text-muted small py-4 text-center">Loading…</div>}
      {g && (
        <div className="d-flex flex-column gap-3 small">
          <div className="d-flex justify-content-between align-items-start flex-wrap gap-2">
            <div>
              <div className="fw-bold fs-6">{g.title}</div>
              <div className="text-muted">
                {g.fundingAgency}
                {g.scheme ? ` · ${g.scheme}` : ''} · {g.status.replace(/_/g, ' ').toLowerCase()}
              </div>
            </div>
            <div className="btn-group btn-group-sm" role="group" aria-label="Grant category">
              {(['SPONSORED', 'SEED'] as GrantCategory[]).map((c) => (
                <button key={c} type="button" className={`btn ${g.grantCategory === c ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setCategory(c)} disabled={ro || saving} aria-pressed={g.grantCategory === c}>
                  {GRANT_CATEGORY_LABELS[c]}
                </button>
              ))}
            </div>
          </div>

          <div className="row g-2">
            <Stat label={g.awarded ? 'Requested' : 'Requested (proposal)'} value={formatINR(g.requestedAmount)} />
            <Stat label="Sanctioned" value={g.awarded ? formatINR(g.sanctionedAmount) : '—'} hint={g.awarded ? undefined : 'Not yet awarded'} />
            <Stat label="Released" value={formatINR(g.releasedAmount)} hint={g.sanctionedAmount ? `${Math.round((g.releasedAmount / g.sanctionedAmount) * 100)}% of sanctioned` : undefined} />
            <Stat label="Utilised" value={formatINR(g.utilisedAmount)} hint={`Balance ${formatINR(g.balance)}`} />
          </div>
          {g.overdue > 0 && (
            <div className="alert alert-warning py-2 mb-0">
              <i className="bi bi-exclamation-triangle me-1" aria-hidden="true" />
              {g.overdue} overdue {g.overdue === 1 ? 'item' : 'items'} (reports or instalments). See Instalments and Deadlines.
            </div>
          )}

          <ul className="nav nav-tabs" role="tablist">
            {(
              [
                ['money', 'Instalments & expenditure'],
                ['deadlines', `Deadlines (${miles.length})`],
                ['team', `Student team (${team.length})`],
                ['outcomes', 'Outcomes'],
              ] as Array<[Tab, string]>
            ).map(([k, label]) => (
              <li key={k} className="nav-item" role="presentation">
                <button type="button" role="tab" aria-selected={tab === k} className={`nav-link ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
                  {label}
                </button>
              </li>
            ))}
          </ul>

          {tab === 'money' && (
            <div className="d-flex flex-column gap-3">
              {!g.awarded && <div className="alert alert-info py-2 mb-0">This is still a proposal. You can plan expected instalments now; released money and expenditure are recorded once it is sanctioned.</div>}
              <section>
                <h3 className="h6 fw-bold mb-2">Instalments</h3>
                {inst.length === 0 && <p className="text-muted mb-2">No instalments recorded.</p>}
                {inst.map((x, i) => {
                  const set = (p: Partial<InstDraft>) => setInst(inst.map((y, j) => (j === i ? { ...y, ...p } : y)));
                  return (
                    <div key={i} className="border rounded p-2 mb-2">
                      <div className="row g-2 align-items-end">
                        <div className="col-md-3">
                          <label className="form-label mb-1" htmlFor={`in-l-${i}`}>Name</label>
                          <input id={`in-l-${i}`} className="form-control form-control-sm" value={x.label} onChange={(e) => set({ label: e.target.value })} disabled={ro} placeholder="1st instalment" />
                        </div>
                        <div className="col-md-2 col-6">
                          <label className="form-label mb-1" htmlFor={`in-a-${i}`}>Amount (₹)</label>
                          <input id={`in-a-${i}`} className="form-control form-control-sm" inputMode="decimal" value={x.amount} onChange={(e) => set({ amount: e.target.value })} disabled={ro} />
                        </div>
                        <div className="col-md-2 col-6">
                          <label className="form-label mb-1" htmlFor={`in-d-${i}`}>Expected by</label>
                          <input id={`in-d-${i}`} type="date" className="form-control form-control-sm" value={x.dueDate} onChange={(e) => set({ dueDate: e.target.value })} disabled={ro} />
                        </div>
                        <div className="col-md-2 col-6">
                          <label className="form-label mb-1" htmlFor={`in-ra-${i}`}>Released (₹)</label>
                          <input id={`in-ra-${i}`} className="form-control form-control-sm" inputMode="decimal" value={x.releasedAmount} onChange={(e) => set({ releasedAmount: e.target.value })} disabled={ro || !g.awarded} />
                        </div>
                        <div className="col-md-2 col-6">
                          <label className="form-label mb-1" htmlFor={`in-rd-${i}`}>Released on</label>
                          <input id={`in-rd-${i}`} type="date" className="form-control form-control-sm" value={x.releasedOn} onChange={(e) => set({ releasedOn: e.target.value })} disabled={ro || !g.awarded} />
                        </div>
                        <div className="col-md-1 col-12 text-end">
                          {!ro && (
                            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setInst(inst.filter((_, j) => j !== i))} aria-label={`Remove instalment ${i + 1}`}>
                              <i className="bi bi-trash" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        <div className="col-md-3">
                          <input className="form-control form-control-sm" value={x.reference} onChange={(e) => set({ reference: e.target.value })} disabled={ro} placeholder="Sanction / UTR reference" aria-label={`Instalment ${i + 1} reference`} />
                        </div>
                        <div className="col-md-7">
                          <input className="form-control form-control-sm" value={x.evidenceUrl} onChange={(e) => set({ evidenceUrl: e.target.value })} disabled={ro} placeholder="Link to release letter (optional)" aria-label={`Instalment ${i + 1} evidence link`} />
                        </div>
                        <div className="col-md-2 text-end">{x.state && <Badge variant={STATE_VARIANT[x.state]}>{STATE_LABEL[x.state]}</Badge>}</div>
                      </div>
                    </div>
                  );
                })}
                {!ro && (
                  <Button size="sm" variant="outline" onClick={() => setInst([...inst, { label: `${inst.length + 1}${['st', 'nd', 'rd'][inst.length] ?? 'th'} instalment`, dueDate: '', amount: '', releasedOn: '', releasedAmount: '', reference: '', evidenceUrl: '' }])}>
                    <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add instalment
                  </Button>
                )}
                {g.sanctionedAmount > 0 && inst.length > 0 && (
                  <span className={`ms-2 ${planned > g.sanctionedAmount ? 'text-danger' : 'text-muted'}`}>
                    Planned {formatINR(planned)} of {formatINR(g.sanctionedAmount)} sanctioned
                  </span>
                )}
              </section>

              <section>
                <h3 className="h6 fw-bold mb-1">Grant expenditure</h3>
                <p className="text-muted mb-2">Spending charged to this grant only, by budget head. This is not the institution&apos;s accounts.</p>
                {exp.map((x, i) => {
                  const set = (p: Partial<ExpDraft>) => setExp(exp.map((y, j) => (j === i ? { ...y, ...p } : y)));
                  return (
                    <div key={i} className="row g-2 mb-2 align-items-center">
                      <div className="col-md-3">
                        <select className="form-select form-select-sm" value={x.head} onChange={(e) => set({ head: e.target.value as ExpenditureHead })} disabled={ro} aria-label={`Expenditure ${i + 1} head`}>
                          {EXPENDITURE_HEADS.map((h) => (
                            <option key={h} value={h}>
                              {EXPENDITURE_HEAD_LABELS[h]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-md-2 col-6">
                        <input className="form-control form-control-sm" inputMode="decimal" value={x.amount} onChange={(e) => set({ amount: e.target.value })} disabled={ro} placeholder="Amount ₹" aria-label={`Expenditure ${i + 1} amount`} />
                      </div>
                      <div className="col-md-2 col-6">
                        <input type="date" className="form-control form-control-sm" value={x.asOf} onChange={(e) => set({ asOf: e.target.value })} disabled={ro} aria-label={`Expenditure ${i + 1} date`} />
                      </div>
                      <div className="col">
                        <input className="form-control form-control-sm" value={x.evidenceUrl} onChange={(e) => set({ evidenceUrl: e.target.value })} disabled={ro} placeholder="Link to bill / statement (optional)" aria-label={`Expenditure ${i + 1} evidence`} />
                      </div>
                      {!ro && (
                        <div className="col-auto">
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setExp(exp.filter((_, j) => j !== i))} aria-label={`Remove expenditure ${i + 1}`}>
                            <i className="bi bi-trash" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {!ro && (
                  <Button size="sm" variant="outline" onClick={() => setExp([...exp, { head: 'EQUIPMENT', amount: '', asOf: new Date().toISOString().slice(0, 10), note: '', evidenceUrl: '' }])} disabled={!g.awarded}>
                    <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add expenditure
                  </Button>
                )}
                {Object.keys(g.expenditureByHead).length > 0 && (
                  <div className="d-flex flex-wrap gap-2 mt-2">
                    {Object.entries(g.expenditureByHead).map(([h, v]) => (
                      <span key={h} className="border rounded px-2 py-1 bg-body-tertiary">
                        {EXPENDITURE_HEAD_LABELS[h as ExpenditureHead] ?? h}: <strong>{formatINR(v)}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </section>
              {!ro && (
                <div className="text-end">
                  <Button onClick={saveMoney} disabled={saving}>
                    {saving ? 'Saving…' : 'Save instalments & expenditure'}
                  </Button>
                </div>
              )}
            </div>
          )}

          {tab === 'deadlines' && (
            <div className="d-flex flex-column gap-2">
              <p className="text-muted mb-0">Milestones and the reports the sponsor expects: progress reports, the final report, utilisation certificates and expenditure statements.</p>
              {miles.map((m, i) => {
                const set = (p: Partial<MileDraft>) => setMiles(miles.map((y, j) => (j === i ? { ...y, ...p } : y)));
                return (
                  <div key={i} className="border rounded p-2">
                    <div className="row g-2 align-items-end">
                      <div className="col-md-3">
                        <label className="form-label mb-1" htmlFor={`ml-k-${i}`}>Type</label>
                        <select id={`ml-k-${i}`} className="form-select form-select-sm" value={m.kind} onChange={(e) => set({ kind: e.target.value as MilestoneKind })} disabled={ro}>
                          {MILESTONE_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {MILESTONE_KIND_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-md-4">
                        <label className="form-label mb-1" htmlFor={`ml-t-${i}`}>Title</label>
                        <input id={`ml-t-${i}`} className="form-control form-control-sm" value={m.title} onChange={(e) => set({ title: e.target.value })} disabled={ro} />
                      </div>
                      <div className="col-md-2 col-6">
                        <label className="form-label mb-1" htmlFor={`ml-d-${i}`}>Due</label>
                        <input id={`ml-d-${i}`} type="date" className="form-control form-control-sm" value={m.dueDate} onChange={(e) => set({ dueDate: e.target.value })} disabled={ro} />
                      </div>
                      <div className="col-md-2 col-6">
                        <label className="form-label mb-1" htmlFor={`ml-c-${i}`}>Done on</label>
                        <input id={`ml-c-${i}`} type="date" className="form-control form-control-sm" value={m.completedOn} onChange={(e) => set({ completedOn: e.target.value })} disabled={ro} />
                      </div>
                      <div className="col-md-1 text-end">
                        {!ro && (
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setMiles(miles.filter((_, j) => j !== i))} aria-label={`Remove deadline ${i + 1}`}>
                            <i className="bi bi-trash" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <div className="col-md-10">
                        <input className="form-control form-control-sm" value={m.evidenceUrl} onChange={(e) => set({ evidenceUrl: e.target.value })} disabled={ro} placeholder="Link to the submitted report / certificate (optional)" aria-label={`Deadline ${i + 1} evidence`} />
                      </div>
                      <div className="col-md-2 text-end">{m.state && <Badge variant={STATE_VARIANT[m.state]}>{STATE_LABEL[m.state]}</Badge>}</div>
                    </div>
                  </div>
                );
              })}
              {!ro && (
                <div className="d-flex justify-content-between">
                  <Button size="sm" variant="outline" onClick={() => setMiles([...miles, { kind: 'PROGRESS_REPORT', title: '', dueDate: '', completedOn: '', evidenceUrl: '', note: '' }])}>
                    <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add deadline
                  </Button>
                  <Button onClick={saveDeadlines} disabled={saving}>
                    {saving ? 'Saving…' : 'Save deadlines'}
                  </Button>
                </div>
              )}
            </div>
          )}

          {tab === 'team' && (
            <div className="d-flex flex-column gap-2">
              <p className="text-muted mb-0">Students working on this grant, from the student list. Faculty investigators are on the project form.</p>
              {team.length === 0 && <p className="text-muted mb-0">No students added.</p>}
              {team.map((t, i) => (
                <div key={t.person.id} className="row g-2 align-items-center">
                  <div className="col-md-5">
                    <div className="border rounded px-2 py-1 bg-body-tertiary">
                      {t.person.name} <span className="text-muted">{t.person.detail}</span>
                    </div>
                  </div>
                  <div className="col">
                    <input className="form-control form-control-sm" value={t.role} onChange={(e) => setTeam(team.map((y, j) => (j === i ? { ...y, role: e.target.value } : y)))} disabled={ro} placeholder="Role (e.g. Research assistant)" aria-label={`${t.person.name} role`} />
                  </div>
                  {!ro && (
                    <div className="col-auto">
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setTeam(team.filter((_, j) => j !== i))} aria-label={`Remove ${t.person.name}`}>
                        <i className="bi bi-trash" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {!ro && (
                <>
                  <div className="row g-2 align-items-center">
                    <div className="col-md-5">
                      <PersonPicker
                        kind="STUDENT"
                        value={newStudent}
                        onChange={(p) => {
                          if (p && !team.some((t) => t.person.id === p.id)) setTeam([...team, { person: p, role: '' }]);
                          setNewStudent(null);
                        }}
                      />
                    </div>
                  </div>
                  <div className="text-end">
                    <Button onClick={saveTeam} disabled={saving}>
                      {saving ? 'Saving…' : 'Save student team'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'outcomes' && <LinkedOutcomesPanel kind="PROJECT" id={g._id} />}
        </div>
      )}
    </Modal>
  );
};
