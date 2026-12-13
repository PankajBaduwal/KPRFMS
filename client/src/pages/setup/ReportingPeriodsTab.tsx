import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Modal, useToast } from '../../components';
import { foundationsService, PERIOD_TYPE_LABELS, type PeriodScheme, type PeriodType, type ReportingPeriod } from '../../services/foundations.service';
import { Empty, Field, Section, errorText, fmtDate } from './shared';

const thisAcademicYear = () => {
  const d = new Date();
  const start = d.getMonth() >= 5 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${start + 1}`;
};

/** Months, quarters, half-years and years the institution reports on. */
export const ReportingPeriodsTab: React.FC<{ canEdit: boolean }> = ({ canEdit }) => {
  const { addToast } = useToast();
  const [ay, setAy] = useState(thisAcademicYear());
  const [rows, setRows] = useState<ReportingPeriod[]>([]);
  const [current, setCurrent] = useState<ReportingPeriod[]>([]);
  const [loading, setLoading] = useState(true);
  const [genOpen, setGenOpen] = useState(false);
  const [editing, setEditing] = useState<ReportingPeriod | 'new' | null>(null);

  const ayOptions = useMemo(() => {
    const start = Number(thisAcademicYear().slice(0, 4));
    return Array.from({ length: 7 }, (_, i) => `${start + 1 - i}-${start + 2 - i}`);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const startYear = Number(ay.slice(0, 4));
      // Academic-year periods plus calendar and custom periods that touch the same two calendar years
      const [academic, calA, calB, cur] = await Promise.all([
        foundationsService.periods({ academicYear: ay }),
        foundationsService.periods({ year: startYear }),
        foundationsService.periods({ year: startYear + 1 }),
        foundationsService.currentPeriods(),
      ]);
      const map = new Map<string, ReportingPeriod>();
      [...academic, ...calA, ...calB].forEach((p) => map.set(p._id, p));
      setRows([...map.values()].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.type.localeCompare(b.type)));
      setCurrent(cur);
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [ay, addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      addToast(ok, 'success');
      void load();
    } catch (e) {
      addToast(errorText(e), 'error');
    }
  };

  const groups: Array<[string, ReportingPeriod[]]> = [
    ['Academic year', rows.filter((r) => r.scheme === 'ACADEMIC')],
    ['Calendar year', rows.filter((r) => r.scheme === 'CALENDAR')],
    ['Custom periods', rows.filter((r) => r.type === 'CUSTOM')],
  ];

  return (
    <>
      {current.length > 0 && (
        <div className="alert alert-info small d-flex flex-wrap gap-2 align-items-center">
          <strong>In progress today:</strong>
          {current.map((p) => (
            <span key={p._id} className="badge text-bg-light border">
              {p.name} · until {fmtDate(p.endDate)}
            </span>
          ))}
        </div>
      )}
      <Section
        title="Reporting periods"
        subtitle="Quarters, half-years and years that reports, targets and snapshots are counted in. Set your own quarter dates; academic and calendar periods can be used side by side."
        actions={
          <>
            <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Academic year" value={ay} onChange={(e) => setAy(e.target.value)}>
              {ayOptions.map((y) => (
                <option key={y} value={y}>
                  AY {y}
                </option>
              ))}
            </select>
            {canEdit && (
              <>
                <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
                  Add custom period
                </Button>
                <Button size="sm" icon={<i className="bi bi-magic" />} onClick={() => setGenOpen(true)}>
                  Create standard periods
                </Button>
              </>
            )}
          </>
        }
      >
        {loading ? (
          <div className="p-4 text-muted small">Loading…</div>
        ) : rows.length === 0 ? (
          <Empty icon="bi-calendar-range" text={`No reporting periods for AY ${ay} yet.`}>
            {canEdit && (
              <Button size="sm" onClick={() => setGenOpen(true)}>
                Create the standard periods
              </Button>
            )}
          </Empty>
        ) : (
          <div className="p-3">
            {groups
              .filter(([, list]) => list.length > 0)
              .map(([label, list]) => (
                <div key={label} className="mb-3">
                  <h3 className="small text-uppercase text-muted fw-bold mb-2">{label}</h3>
                  <div className="table-responsive">
                    <table className="table table-sm table-hover align-middle mb-0">
                      <thead>
                        <tr className="small text-muted">
                          <th>Name</th>
                          <th>Type</th>
                          <th>From</th>
                          <th>To</th>
                          <th>Report due</th>
                          <th>Status</th>
                          {canEdit && <th aria-label="Actions" />}
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((p) => (
                          <tr key={p._id}>
                            <td className="fw-semibold text-nowrap">
                              {p.name}
                              {p.note && <div className="small text-muted fw-normal">{p.note}</div>}
                            </td>
                            <td className="small text-nowrap">{PERIOD_TYPE_LABELS[p.type]}</td>
                            <td className="small text-nowrap">{fmtDate(p.startDate)}</td>
                            <td className="small text-nowrap">{fmtDate(p.endDate)}</td>
                            <td className="small text-nowrap">{fmtDate(p.reportDueDate)}</td>
                            <td>
                              <Badge variant={p.status === 'OPEN' ? 'success' : 'neutral'}>{p.status === 'OPEN' ? 'Open' : 'Closed'}</Badge>
                            </td>
                            {canEdit && (
                              <td className="text-end text-nowrap">
                                {p.status === 'OPEN' && (
                                  <Button size="sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>
                                    <i className="bi bi-pencil" />
                                  </Button>
                                )}
                                <Button size="sm" variant="ghost" onClick={() => act(() => foundationsService.setPeriodStatus(p._id, p.status === 'OPEN' ? 'CLOSED' : 'OPEN'), p.status === 'OPEN' ? `${p.name} closed.` : `${p.name} reopened.`)}>
                                  {p.status === 'OPEN' ? 'Close' : 'Reopen'}
                                </Button>
                                {p.status === 'OPEN' && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Delete ${p.name}`}
                                    onClick={() => window.confirm(`Delete "${p.name}"?`) && act(() => foundationsService.deletePeriod(p._id), 'Period deleted.')}
                                  >
                                    <i className="bi bi-trash text-danger" />
                                  </Button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
          </div>
        )}
      </Section>

      {genOpen && (
        <GenerateModal
          academicYear={ay}
          onClose={() => setGenOpen(false)}
          onDone={() => {
            setGenOpen(false);
            void load();
          }}
        />
      )}
      {editing && (
        <PeriodModal
          period={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </>
  );
};

const GenerateModal: React.FC<{ academicYear: string; onClose: () => void; onDone: () => void }> = ({ academicYear, onClose, onDone }) => {
  const { addToast } = useToast();
  const [scheme, setScheme] = useState<PeriodScheme>('ACADEMIC');
  const [year, setYear] = useState(Number(academicYear.slice(0, 4)) + 1);
  const [types, setTypes] = useState<PeriodType[]>(['QUARTER', 'HALF_YEAR', 'ACADEMIC_YEAR']);
  const [dueDays, setDueDays] = useState(15);
  const [saving, setSaving] = useState(false);
  const options: PeriodType[] = scheme === 'ACADEMIC' ? ['MONTH', 'QUARTER', 'HALF_YEAR', 'ACADEMIC_YEAR'] : ['MONTH', 'QUARTER', 'HALF_YEAR', 'CALENDAR_YEAR'];
  const chosen = types.filter((t) => options.includes(t));

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Create standard periods"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={chosen.length === 0}
            loading={saving}
            onClick={async () => {
              setSaving(true);
              try {
                const r = await foundationsService.generatePeriods({ scheme, academicYear: scheme === 'ACADEMIC' ? academicYear : undefined, year: scheme === 'CALENDAR' ? year : undefined, types: chosen, reportDueDays: dueDays || undefined });
                addToast(`${r.created} period(s) created${r.skipped ? `, ${r.skipped} already existed` : ''}${r.conflicts.length ? `; ${r.conflicts.length} overlapped existing periods and were skipped` : ''}.`, r.conflicts.length ? 'warning' : 'success');
                onDone();
              } catch (e) {
                addToast(errorText(e), 'error');
              } finally {
                setSaving(false);
              }
            }}
          >
            Create
          </Button>
        </>
      }
    >
      <Field label="Follow">
        <div className="d-flex gap-3">
          {(['ACADEMIC', 'CALENDAR'] as const).map((s) => (
            <div className="form-check" key={s}>
              <input id={`gen-${s}`} className="form-check-input" type="radio" checked={scheme === s} onChange={() => setScheme(s)} />
              <label className="form-check-label" htmlFor={`gen-${s}`}>
                {s === 'ACADEMIC' ? `Academic year ${academicYear}` : 'Calendar year'}
              </label>
            </div>
          ))}
        </div>
      </Field>
      {scheme === 'ACADEMIC' ? (
        <p className="small text-muted">Quarters start on the first day of the academic year (from Admin › Academic calendar, or 1 June when not set) and run three months each.</p>
      ) : (
        <Field label="Calendar year" htmlFor="gen-year">
          <input id="gen-year" type="number" className="form-control" style={{ maxWidth: 140 }} min={2000} max={2100} value={year} onChange={(e) => setYear(Number(e.target.value))} />
        </Field>
      )}
      <Field label="Create">
        <div className="d-flex flex-wrap gap-3">
          {options.map((t) => (
            <div className="form-check" key={t}>
              <input id={`gen-t-${t}`} className="form-check-input" type="checkbox" checked={types.includes(t)} onChange={(e) => setTypes(e.target.checked ? [...types, t] : types.filter((x) => x !== t))} />
              <label className="form-check-label" htmlFor={`gen-t-${t}`}>
                {PERIOD_TYPE_LABELS[t]}s
              </label>
            </div>
          ))}
        </div>
      </Field>
      <Field label="Report due (days after each period ends)" htmlFor="gen-due" hint="0 for no due date. You can change single dates afterwards.">
        <input id="gen-due" type="number" className="form-control" style={{ maxWidth: 140 }} min={0} max={120} value={dueDays} onChange={(e) => setDueDays(Number(e.target.value))} />
      </Field>
      <p className="small text-muted mb-0">Periods that already exist are left unchanged.</p>
    </Modal>
  );
};

const PeriodModal: React.FC<{ period: ReportingPeriod | null; onClose: () => void; onDone: () => void }> = ({ period, onClose, onDone }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState({
    name: period?.name ?? '',
    startDate: period?.startDate ?? '',
    endDate: period?.endDate ?? '',
    reportDueDate: period?.reportDueDate ?? '',
    note: period?.note ?? '',
  });
  const [saving, setSaving] = useState(false);
  const valid = form.name.trim().length >= 2 && form.startDate && form.endDate && form.endDate >= form.startDate;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={period ? `Edit ${period.name}` : 'Add a custom period'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!valid}
            loading={saving}
            onClick={async () => {
              setSaving(true);
              try {
                const body = { name: form.name.trim(), startDate: form.startDate, endDate: form.endDate, reportDueDate: form.reportDueDate || null, note: form.note.trim() || undefined };
                if (period) await foundationsService.updatePeriod(period._id, body);
                else await foundationsService.createPeriod({ ...body, type: 'CUSTOM' });
                addToast('Reporting period saved.', 'success');
                onDone();
              } catch (e) {
                addToast(errorText(e), 'error');
              } finally {
                setSaving(false);
              }
            }}
          >
            Save
          </Button>
        </>
      }
    >
      {!period && <p className="small text-muted">A custom period (for example an accreditation visit window) may overlap other periods.</p>}
      <Field label="Name" htmlFor="pm-name" required>
        <input id="pm-name" className="form-control" maxLength={80} value={form.name} onChange={set('name')} />
      </Field>
      <div className="row g-3">
        <div className="col-sm-6">
          <Field label="From" htmlFor="pm-from" required>
            <input id="pm-from" type="date" className="form-control" value={form.startDate} onChange={set('startDate')} />
          </Field>
        </div>
        <div className="col-sm-6">
          <Field label="To (inclusive)" htmlFor="pm-to" required>
            <input id="pm-to" type="date" className="form-control" min={form.startDate} value={form.endDate} onChange={set('endDate')} />
          </Field>
        </div>
      </div>
      <Field label="Report due" htmlFor="pm-due">
        <input id="pm-due" type="date" className="form-control" style={{ maxWidth: 200 }} value={form.reportDueDate} onChange={set('reportDueDate')} />
      </Field>
      <Field label="Note" htmlFor="pm-note">
        <input id="pm-note" className="form-control" maxLength={300} value={form.note} onChange={set('note')} />
      </Field>
    </Modal>
  );
};
