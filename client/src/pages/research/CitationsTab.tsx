import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Modal, useToast } from '../../components';
import { facultyService } from '../../services/faculty.service';
import {
  CITATION_ID_HINTS,
  CITATION_SOURCES,
  CITATION_SOURCE_LABELS,
  researchService,
  type CitationPending,
  type CitationProfile,
  type CitationReport,
  type CitationSnapshot,
  type CitationSource,
} from '../../services/research.service';
import { listDepartments, type DeptRef } from '../../services/foundations.service';
import { Empty, Field, Section, errorText, fmtDate, isoDay } from '../setup/shared';

const VER_VARIANT: Record<CitationSnapshot['verification'], 'warning' | 'success' | 'danger'> = { PENDING: 'warning', VERIFIED: 'success', REJECTED: 'danger' };
const VER_LABEL: Record<CitationSnapshot['verification'], string> = { PENDING: 'Awaiting review', VERIFIED: 'Verified', REJECTED: 'Rejected' };

const emptySnap = () => ({ asOf: isoDay(new Date()), documents: '', citations: '', citationsExcludingSelf: '', hIndex: '', hIndexExcludingSelf: '', i10Index: '', byYear: '', evidenceUrl: '', coverageNote: '', correctionReason: '' });
const n = (s: string) => (s.trim() === '' ? undefined : Number(s));

/** "2024: 120, 2025: 98" → [{year, citations}] */
function parseByYear(s: string): Array<{ year: number; citations: number }> | string {
  const parts = s.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean);
  const out: Array<{ year: number; citations: number }> = [];
  for (const p of parts) {
    const m = p.match(/^(\d{4})\s*[:=-]\s*(\d+)$/);
    if (!m) return `Write each year as “2024: 120” (problem with “${p}”).`;
    out.push({ year: Number(m[1]), citations: Number(m[2]) });
  }
  return out;
}

/** A faculty member's own Scopus, Web of Science and Google Scholar profiles, with dated figures. */
const MyProfiles: React.FC = () => {
  const { addToast } = useToast();
  const [facultyId, setFacultyId] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<CitationProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [idEdit, setIdEdit] = useState<{ source: CitationSource; authorIdentifier: string; profileUrl: string } | null>(null);
  const [snapFor, setSnapFor] = useState<{ profile: CitationProfile; corrects?: CitationSnapshot } | null>(null);
  const [snap, setSnap] = useState(emptySnap());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [me, rows] = await Promise.all([facultyService.getMyProfile().catch(() => null), researchService.myCitationProfiles()]);
      setFacultyId((me as { _id?: string } | null)?._id ?? null);
      setProfiles(rows);
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [addToast]);
  useEffect(() => void load(), [load]);

  const saveId = async () => {
    if (!idEdit || !facultyId) return;
    setBusy(true);
    setErr(null);
    try {
      await researchService.saveCitationProfile(facultyId, idEdit);
      setIdEdit(null);
      addToast('Profile saved.', 'success');
      await load();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveSnap = async () => {
    if (!snapFor) return;
    const byYear = parseByYear(snap.byYear);
    if (typeof byYear === 'string') return setErr(byYear);
    setBusy(true);
    setErr(null);
    try {
      await researchService.addSnapshot(snapFor.profile._id, {
        asOf: snap.asOf,
        documents: n(snap.documents),
        citations: n(snap.citations),
        citationsExcludingSelf: n(snap.citationsExcludingSelf),
        hIndex: n(snap.hIndex),
        hIndexExcludingSelf: n(snap.hIndexExcludingSelf),
        i10Index: snapFor.profile.source === 'GOOGLE_SCHOLAR' ? n(snap.i10Index) : undefined,
        byYear,
        evidenceUrl: snap.evidenceUrl,
        coverageNote: snap.coverageNote,
        ...(snapFor.corrects ? { correctsSnapshotId: snapFor.corrects._id, correctionReason: snap.correctionReason } : {}),
      });
      setSnapFor(null);
      addToast('Figures saved. A reviewer will check them against your proof.', 'success');
      await load();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="p-4 small text-muted">Loading…</div>;
  if (!facultyId) return <Empty icon="bi-person" text="Citation profiles are kept for faculty members." />;

  return (
    <>
      <div className="row g-3 p-3">
        {CITATION_SOURCES.map((source) => {
          const p = profiles.find((x) => x.source === source);
          return (
            <div key={source} className="col-lg-4">
              <div className="border rounded p-3 h-100 small">
                <div className="d-flex justify-content-between align-items-start">
                  <h3 className="h6 fw-bold mb-1">{CITATION_SOURCE_LABELS[source]}</h3>
                  <Button size="sm" variant="outline" onClick={() => setIdEdit({ source, authorIdentifier: p?.authorIdentifier ?? '', profileUrl: p?.profileUrl ?? '' })}>
                    {p ? 'Change ID' : 'Add profile'}
                  </Button>
                </div>
                {!p && <p className="text-muted mb-0">Not recorded.</p>}
                {p && (
                  <>
                    <div className="text-muted mb-2">
                      ID {p.authorIdentifier}
                      {p.profileUrl && (
                        <>
                          {' · '}
                          <a href={p.profileUrl} target="_blank" rel="noopener noreferrer">
                            open profile
                          </a>
                        </>
                      )}
                    </div>
                    {p.latestVerified ? (
                      <div className="d-flex gap-3 mb-2">
                        <div>
                          <div className="text-muted">Citations</div>
                          <div className="fs-5 fw-bold">{p.latestVerified.citations}</div>
                        </div>
                        <div>
                          <div className="text-muted">h-index</div>
                          <div className="fs-5 fw-bold">{p.latestVerified.hIndex}</div>
                        </div>
                        <div>
                          <div className="text-muted">Documents</div>
                          <div className="fs-5 fw-bold">{p.latestVerified.documents}</div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-muted">No verified figures yet.</p>
                    )}
                    {p.latestVerified && <div className="text-muted mb-2">Verified figures as of {fmtDate(p.latestVerified.asOf)}</div>}
                    <Button
                      size="sm"
                      onClick={() => {
                        setSnap(emptySnap());
                        setErr(null);
                        setSnapFor({ profile: p });
                      }}
                    >
                      Add current figures
                    </Button>
                    {p.snapshots.length > 0 && (
                      <details className="mt-3">
                        <summary>History ({p.snapshots.length})</summary>
                        <ul className="list-unstyled mt-2 mb-0">
                          {[...p.snapshots].reverse().map((s) => (
                            <li key={s._id} className="border-top py-2">
                              <div className="d-flex justify-content-between gap-2">
                                <span>
                                  {fmtDate(s.asOf)}: {s.citations} citations, h {s.hIndex}
                                </span>
                                <Badge variant={VER_VARIANT[s.verification]} size="sm">
                                  {VER_LABEL[s.verification]}
                                </Badge>
                              </div>
                              {s.correctionReason && <div className="text-muted">Correction: {s.correctionReason}</div>}
                              {s.verificationRemarks && <div className="text-muted">Reviewer: {s.verificationRemarks}</div>}
                              {s.verification !== 'REJECTED' && (
                                <button
                                  type="button"
                                  className="btn btn-link btn-sm p-0"
                                  onClick={() => {
                                    setSnap({ ...emptySnap(), asOf: s.asOf.slice(0, 10), documents: String(s.documents), citations: String(s.citations), hIndex: String(s.hIndex), byYear: s.byYear.map((y) => `${y.year}: ${y.citations}`).join(', '), evidenceUrl: s.evidenceUrl ?? '' });
                                    setErr(null);
                                    setSnapFor({ profile: p, corrects: s });
                                  }}
                                >
                                  Correct these figures
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="small text-muted px-3 pb-3 mb-0">Scopus, Web of Science and Google Scholar count differently, so their figures are kept and reported separately.</p>

      <Modal
        isOpen={Boolean(idEdit)}
        onClose={() => setIdEdit(null)}
        title={idEdit ? `${CITATION_SOURCE_LABELS[idEdit.source]} profile` : ''}
        size="md"
        footer={
          <div className="d-flex gap-2 justify-content-end w-100">
            <Button variant="outline" size="sm" onClick={() => setIdEdit(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveId} loading={busy}>
              Save
            </Button>
          </div>
        }
      >
        {err && <div className="alert alert-danger small py-2">{err}</div>}
        {idEdit && (
          <>
            <Field label="Author ID" hint={CITATION_ID_HINTS[idEdit.source]} htmlFor="cp-id" required>
              <input id="cp-id" className="form-control form-control-sm" value={idEdit.authorIdentifier} onChange={(e) => setIdEdit({ ...idEdit, authorIdentifier: e.target.value })} />
            </Field>
            <Field label="Profile link" htmlFor="cp-url">
              <input id="cp-url" className="form-control form-control-sm" value={idEdit.profileUrl} onChange={(e) => setIdEdit({ ...idEdit, profileUrl: e.target.value })} placeholder="https://" />
            </Field>
          </>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(snapFor)}
        onClose={() => setSnapFor(null)}
        title={snapFor ? `${CITATION_SOURCE_LABELS[snapFor.profile.source]} figures${snapFor.corrects ? ' – correction' : ''}` : ''}
        size="lg"
        footer={
          <div className="d-flex gap-2 justify-content-end w-100">
            <Button variant="outline" size="sm" onClick={() => setSnapFor(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveSnap} loading={busy}>
              Save for review
            </Button>
          </div>
        }
      >
        {err && <div className="alert alert-danger small py-2">{err}</div>}
        {snapFor && (
          <div className="row g-2">
            <div className="col-md-4">
              <Field label="Figures as of" htmlFor="cs-asof" required>
                <input id="cs-asof" type="date" className="form-control form-control-sm" value={snap.asOf} max={isoDay(new Date())} onChange={(e) => setSnap({ ...snap, asOf: e.target.value })} />
              </Field>
            </div>
            <div className="col-md-4">
              <Field label="Documents" htmlFor="cs-docs" required>
                <input id="cs-docs" inputMode="numeric" className="form-control form-control-sm" value={snap.documents} onChange={(e) => setSnap({ ...snap, documents: e.target.value })} />
              </Field>
            </div>
            <div className="col-md-4">
              <Field label="Citations" htmlFor="cs-cit" required>
                <input id="cs-cit" inputMode="numeric" className="form-control form-control-sm" value={snap.citations} onChange={(e) => setSnap({ ...snap, citations: e.target.value })} />
              </Field>
            </div>
            <div className="col-md-4">
              <Field label="h-index" htmlFor="cs-h" required>
                <input id="cs-h" inputMode="numeric" className="form-control form-control-sm" value={snap.hIndex} onChange={(e) => setSnap({ ...snap, hIndex: e.target.value })} />
              </Field>
            </div>
            <div className="col-md-4">
              <Field label="Citations without self-citations" htmlFor="cs-cx">
                <input id="cs-cx" inputMode="numeric" className="form-control form-control-sm" value={snap.citationsExcludingSelf} onChange={(e) => setSnap({ ...snap, citationsExcludingSelf: e.target.value })} />
              </Field>
            </div>
            <div className="col-md-4">
              {snapFor.profile.source === 'GOOGLE_SCHOLAR' ? (
                <Field label="i10-index" htmlFor="cs-i10">
                  <input id="cs-i10" inputMode="numeric" className="form-control form-control-sm" value={snap.i10Index} onChange={(e) => setSnap({ ...snap, i10Index: e.target.value })} />
                </Field>
              ) : (
                <Field label="h-index without self-citations" htmlFor="cs-hx">
                  <input id="cs-hx" inputMode="numeric" className="form-control form-control-sm" value={snap.hIndexExcludingSelf} onChange={(e) => setSnap({ ...snap, hIndexExcludingSelf: e.target.value })} />
                </Field>
              )}
            </div>
            <div className="col-12">
              <Field label="Citations by year" hint="Optional. For example: 2024: 120, 2025: 98" htmlFor="cs-years">
                <input id="cs-years" className="form-control form-control-sm" value={snap.byYear} onChange={(e) => setSnap({ ...snap, byYear: e.target.value })} />
              </Field>
            </div>
            <div className="col-md-6">
              <Field label="Proof (link to a screenshot or export)" htmlFor="cs-proof">
                <input id="cs-proof" className="form-control form-control-sm" value={snap.evidenceUrl} onChange={(e) => setSnap({ ...snap, evidenceUrl: e.target.value })} placeholder="https://" />
              </Field>
            </div>
            <div className="col-md-6">
              <Field label="Note" htmlFor="cs-note">
                <input id="cs-note" className="form-control form-control-sm" value={snap.coverageNote} onChange={(e) => setSnap({ ...snap, coverageNote: e.target.value })} placeholder="e.g. includes 2 conference papers" />
              </Field>
            </div>
            {snapFor.corrects && (
              <div className="col-12">
                <Field label="Why are you correcting these figures?" htmlFor="cs-corr" required>
                  <input id="cs-corr" className="form-control form-control-sm" value={snap.correctionReason} onChange={(e) => setSnap({ ...snap, correctionReason: e.target.value })} />
                </Field>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
};

/** Reviewers: figures waiting for review, and the per-source report (never summed across sources). */
const ReviewerView: React.FC<{ role: string }> = ({ role }) => {
  const { addToast } = useToast();
  const [pending, setPending] = useState<CitationPending[]>([]);
  const [source, setSource] = useState<CitationSource>('SCOPUS');
  const [dept, setDept] = useState('');
  const [departments, setDepartments] = useState<DeptRef[]>([]);
  const [report, setReport] = useState<CitationReport | null>(null);
  const [rejecting, setRejecting] = useState<CitationPending | null>(null);
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const loadPending = useCallback(async () => {
    try {
      setPending(await researchService.pendingCitations());
    } catch (e) {
      addToast(errorText(e), 'error');
    }
  }, [addToast]);
  const loadReport = useCallback(async () => {
    try {
      setReport(await researchService.citationReport(source, dept || undefined));
    } catch (e) {
      addToast(errorText(e), 'error');
    }
  }, [source, dept, addToast]);
  useEffect(() => void loadPending(), [loadPending]);
  useEffect(() => void loadReport(), [loadReport]);
  useEffect(() => {
    if (role !== 'HOD') listDepartments().then(setDepartments).catch(() => setDepartments([]));
  }, [role]);

  const decide = async (p: CitationPending, decision: 'VERIFIED' | 'REJECTED', why?: string) => {
    setBusy(p.snapshot._id);
    try {
      await researchService.verifySnapshot(p.profileId, p.snapshot._id, decision, why);
      addToast(decision === 'VERIFIED' ? 'Figures verified.' : 'Figures rejected.', 'success');
      setRejecting(null);
      setRemarks('');
      await Promise.all([loadPending(), loadReport()]);
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Section title="Figures waiting for review" subtitle="Check each against the proof before verifying. You cannot verify your own figures.">
        {pending.length === 0 ? (
          <Empty icon="bi-check2-circle" text="Nothing waiting." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm small align-middle mb-0">
              <thead>
                <tr>
                  <th scope="col">Faculty</th>
                  <th scope="col">Source</th>
                  <th scope="col">As of</th>
                  <th scope="col">Documents</th>
                  <th scope="col">Citations</th>
                  <th scope="col">h-index</th>
                  <th scope="col">Proof</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {pending.map((p) => (
                  <tr key={p.snapshot._id}>
                    <td>
                      {p.faculty?.name} <span className="text-muted">{p.department?.code}</span>
                      {p.snapshot.correctionReason && <div className="text-muted">Correction: {p.snapshot.correctionReason}</div>}
                    </td>
                    <td className="text-nowrap">
                      {p.sourceLabel}
                      <div className="text-muted">
                        {p.profileUrl ? (
                          <a href={p.profileUrl} target="_blank" rel="noopener noreferrer">
                            {p.authorIdentifier}
                          </a>
                        ) : (
                          p.authorIdentifier
                        )}
                      </div>
                    </td>
                    <td className="text-nowrap">{fmtDate(p.snapshot.asOf)}</td>
                    <td>{p.snapshot.documents}</td>
                    <td>{p.snapshot.citations}</td>
                    <td>{p.snapshot.hIndex}</td>
                    <td>
                      {p.snapshot.evidenceUrl ? (
                        <a href={p.snapshot.evidenceUrl} target="_blank" rel="noopener noreferrer">
                          Open
                        </a>
                      ) : (
                        <span className="text-muted">None</span>
                      )}
                    </td>
                    <td className="text-nowrap text-end">
                      <Button size="sm" variant="outline" onClick={() => setRejecting(p)} disabled={busy === p.snapshot._id}>
                        Reject
                      </Button>{' '}
                      <Button size="sm" onClick={() => decide(p, 'VERIFIED')} loading={busy === p.snapshot._id}>
                        Verify
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        title={`${CITATION_SOURCE_LABELS[source]} report`}
        subtitle={report?.note}
        actions={
          <>
            <select className="form-select form-select-sm" style={{ width: 'auto' }} value={source} onChange={(e) => setSource(e.target.value as CitationSource)} aria-label="Citation source">
              {CITATION_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {CITATION_SOURCE_LABELS[s]}
                </option>
              ))}
            </select>
            {role !== 'HOD' && (
              <select className="form-select form-select-sm" style={{ width: 'auto' }} value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
                <option value="">All departments</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.code}
                  </option>
                ))}
              </select>
            )}
          </>
        }
      >
        {report && (
          <div className="p-3">
            <div className="d-flex flex-wrap gap-4 small mb-3">
              <div>
                <div className="text-muted">Profiles</div>
                <div className="fs-5 fw-bold">{report.summary.profiles}</div>
              </div>
              <div>
                <div className="text-muted">With verified figures</div>
                <div className="fs-5 fw-bold">{report.summary.withVerifiedFigures}</div>
              </div>
              <div>
                <div className="text-muted">Median h-index</div>
                <div className="fs-5 fw-bold">{report.summary.medianHIndex ?? '—'}</div>
              </div>
              <div>
                <div className="text-muted">Highest h-index</div>
                <div className="fs-5 fw-bold">{report.summary.highestHIndex ?? '—'}</div>
              </div>
              <div>
                <div className="text-muted">h-index bands</div>
                <div>{Object.entries(report.summary.hIndexBands).map(([k, v]) => `${k}: ${v}`).join(' · ')}</div>
              </div>
            </div>
            {report.faculty.length === 0 ? (
              <Empty icon="bi-graph-up" text={`No ${CITATION_SOURCE_LABELS[source]} profiles recorded yet.`} />
            ) : (
              <div className="table-responsive">
                <table className="table table-sm small mb-0">
                  <thead>
                    <tr>
                      <th scope="col">Faculty</th>
                      <th scope="col">Author ID</th>
                      <th scope="col">As of</th>
                      <th scope="col">Documents</th>
                      <th scope="col">Citations</th>
                      <th scope="col">h-index</th>
                      {source === 'GOOGLE_SCHOLAR' && <th scope="col">i10</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {report.faculty.map((r) => (
                      <tr key={r.profileId}>
                        <td>
                          {r.faculty?.name} <span className="text-muted">{r.department?.code}</span>
                          {r.pendingNewer && (
                            <Badge variant="warning" size="sm">
                              Newer figures awaiting review
                            </Badge>
                          )}
                        </td>
                        <td>{r.authorIdentifier}</td>
                        <td className="text-nowrap">{r.verified ? fmtDate(r.verified.asOf) : '—'}</td>
                        <td>{r.verified?.documents ?? '—'}</td>
                        <td>{r.verified?.citations ?? '—'}</td>
                        <td>{r.verified?.hIndex ?? '—'}</td>
                        {source === 'GOOGLE_SCHOLAR' && <td>{r.verified?.i10Index ?? '—'}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Section>

      <Modal
        isOpen={Boolean(rejecting)}
        onClose={() => setRejecting(null)}
        title="Reject these figures"
        size="md"
        footer={
          <div className="d-flex gap-2 justify-content-end w-100">
            <Button variant="outline" size="sm" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" disabled={remarks.trim().length < 5} loading={busy === rejecting?.snapshot._id} onClick={() => rejecting && decide(rejecting, 'REJECTED', remarks)}>
              Reject
            </Button>
          </div>
        }
      >
        <label className="form-label small fw-semibold" htmlFor="cit-rej">
          Reason (the faculty member sees this) <span className="text-danger">*</span>
        </label>
        <input id="cit-rej" className="form-control form-control-sm" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Proof shows 280 citations, not 300" />
      </Modal>
    </>
  );
};

export const CitationsTab: React.FC<{ role: string; reviewer: boolean }> = ({ role, reviewer }) => (
  <>
    {role !== 'ADMIN' && (
      <Section title="My citation profiles" subtitle="Record your author IDs and current figures with proof. Reviewers verify them before they appear in reports.">
        <MyProfiles />
      </Section>
    )}
    {reviewer && <ReviewerView role={role} />}
  </>
);
