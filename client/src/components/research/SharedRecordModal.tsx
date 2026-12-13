import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Modal, useToast } from '..';
import {
  COLLABORATION_LABELS,
  IDENTIFIER_LABELS,
  IDENTIFIER_SCHEMES,
  INDEX_DATABASES,
  INDEX_DATABASE_LABELS,
  KIND_LABELS,
  QUARTILE_SOURCES,
  QUARTILE_SOURCE_LABELS,
  refId,
  researchService,
  type AuthorAffiliation,
  type AuthorKind,
  type IdentifierScheme,
  type IndexDatabase,
  type QuartileSource,
  type SharedRecord,
} from '../../services/research.service';
import { countryName, countryOptions, foundationsService } from '../../services/foundations.service';
import { formatErrorMessage } from '../../utils/errorHandler';
import { PersonPicker, type PickedPerson } from './PersonPicker';
import { LinkedOutcomesPanel } from '../funding/LinkedOutcomesPanel';

interface AuthorDraft {
  key: string;
  kind: AuthorKind;
  person: PickedPerson | null;
  name: string;
  isCorresponding: boolean;
  orcid: string;
  affName: string;
  partner: PickedPerson | null;
  country: string;
  extraAffiliations: AuthorAffiliation[];
  confirmation?: string;
  locked?: boolean;
}

interface IndexDraft {
  key: string;
  database: IndexDatabase;
  quartile: string;
  quartileSource: QuartileSource;
  subjectCategory: string;
  rankingYear: string;
  impactFactor: string;
  citeScore: string;
}

const CONFIRM_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = { CONFIRMED: 'success', PENDING: 'warning', DECLINED: 'danger', NOT_REQUIRED: 'neutral' };
const CONFIRM_LABEL: Record<string, string> = { CONFIRMED: 'Confirmed', PENDING: 'Awaiting confirmation', DECLINED: 'Said “not me”', NOT_REQUIRED: '' };
let seq = 0;
const k = () => `r${++seq}`;
const num = (s: string) => (s.trim() === '' ? undefined : Number(s));

const PartnerPicker: React.FC<{ value: PickedPerson | null; onChange: (p: PickedPerson | null, country?: string) => void }> = ({ value, onChange }) => {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Array<PickedPerson & { country: string }>>([]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setRows([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await foundationsService.partners({ search: q, limit: 8 });
        setRows(res.data.map((p) => ({ id: p._id, name: p.name, detail: countryName(p.country), country: p.country })));
      } catch {
        setRows([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  if (value)
    return (
      <div className="d-flex align-items-center gap-2 border rounded px-2 py-1 bg-body-tertiary small">
        <i className="bi bi-buildings text-muted" aria-hidden="true" />
        <span className="flex-grow-1 text-truncate">{value.name}</span>
        <button type="button" className="btn btn-sm btn-link p-0 text-muted" onClick={() => onChange(null)} aria-label="Remove partner link">
          <i className="bi bi-x-lg" aria-hidden="true" />
        </button>
      </div>
    );
  return (
    <div className="position-relative">
      <input className="form-control form-control-sm" placeholder="Link to a partner institution (optional)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search partner institutions" />
      {rows.length > 0 && (
        <div className="position-absolute start-0 end-0 bg-body border rounded shadow-sm mt-1" style={{ zIndex: 1060 }}>
          {rows.map((r) => (
            <button
              key={r.id}
              type="button"
              className="d-block w-100 text-start btn btn-sm btn-light rounded-0 border-0 px-2 py-1"
              onClick={() => {
                onChange(r, r.country);
                setQ('');
              }}
            >
              <span className="small fw-semibold">{r.name}</span> <span className="small text-muted">{r.detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

function draftFrom(rec: SharedRecord): { authors: AuthorDraft[]; indexing: IndexDraft[]; ids: Array<{ key: string; scheme: IdentifierScheme; value: string }>; isbn: string; doi: string } {
  const claimants = new Set(rec.claims.map((c) => refId(c.facultyId)));
  return {
    authors: [...rec.authors]
      .sort((a, b) => a.order - b.order)
      .map((a) => {
        const f = a.facultyId && typeof a.facultyId === 'object' ? a.facultyId : null;
        const [first, ...rest] = a.affiliations ?? [];
        const partner = first?.partnerInstitutionId && typeof first.partnerInstitutionId === 'object' ? first.partnerInstitutionId : null;
        return {
          key: k(),
          kind: a.kind,
          person:
            a.kind === 'FACULTY' && refId(a.facultyId)
              ? { id: refId(a.facultyId)!, name: f?.name ?? a.name, detail: f?.employeeId }
              : a.kind === 'STUDENT' && a.studentId
                ? { id: a.studentId, name: a.name, detail: [a.registerNumber, a.programCode, a.batch].filter(Boolean).join(' · ') }
                : null,
          name: a.name,
          isCorresponding: !!a.isCorresponding,
          orcid: a.orcid ?? '',
          affName: a.kind === 'EXTERNAL' ? (first?.name ?? '') : '',
          partner: a.kind === 'EXTERNAL' && partner ? { id: partner._id, name: partner.name ?? '' } : null,
          country: a.kind === 'EXTERNAL' ? (first?.country ?? (partner as { country?: string } | null)?.country ?? '') : '',
          extraAffiliations: a.kind === 'EXTERNAL' ? rest : [],
          confirmation: a.confirmation,
          locked: a.kind === 'FACULTY' && claimants.has(refId(a.facultyId)),
        };
      }),
    indexing: (rec.indexing ?? []).map((e) => ({
      key: k(),
      database: e.database,
      quartile: e.quartile ?? 'NA',
      quartileSource: e.quartileSource ?? 'NONE',
      subjectCategory: e.subjectCategory ?? '',
      rankingYear: e.rankingYear != null ? String(e.rankingYear) : '',
      impactFactor: e.impactFactor != null ? String(e.impactFactor) : '',
      citeScore: e.citeScore != null ? String(e.citeScore) : '',
    })),
    ids: (rec.otherIdentifiers ?? []).map((i) => ({ key: k(), scheme: i.scheme, value: i.value })),
    isbn: rec.isbn ?? '',
    doi: rec.doi ?? '',
  };
}

/**
 * The shared record of one paper: everyone who wrote it (our faculty, our students, external
 * co-authors with their institutions), where it is indexed, and its identifiers. Every faculty
 * author's own publication entry is kept in step with it.
 */
export const SharedRecordModal: React.FC<{ claimId?: string; recordId?: string; isOpen: boolean; onClose: () => void; onSaved?: () => void }> = ({ claimId, recordId, isOpen, onClose, onSaved }) => {
  const { addToast } = useToast();
  const [rec, setRec] = useState<SharedRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof draftFrom> | null>(null);
  const [reason, setReason] = useState('');
  const [interSubjects, setInterSubjects] = useState('');
  const countries = useMemo(() => countryOptions(), []);

  const load = useCallback(async () => {
    if (!claimId && !recordId) return;
    setLoading(true);
    setError(null);
    try {
      const r = claimId ? await researchService.byClaim(claimId) : await researchService.get(recordId!);
      setRec(r);
      setInterSubjects((r.interdisciplinary?.subjects ?? []).join(', '));
    } catch (e) {
      setError(formatErrorMessage(e, 'Could not open the shared record.'));
    } finally {
      setLoading(false);
    }
  }, [claimId, recordId]);

  useEffect(() => {
    if (isOpen) {
      setEditing(false);
      setReason('');
      void load();
    } else setRec(null);
  }, [isOpen, load]);

  const startEdit = () => {
    if (!rec) return;
    setDraft(draftFrom(rec));
    setEditing(true);
  };

  const setAuthor = (key: string, patch: Partial<AuthorDraft>) => setDraft((d) => d && { ...d, authors: d.authors.map((a) => (a.key === key ? { ...a, ...patch } : a)) });
  const moveAuthor = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      if (!d) return d;
      const list = [...d.authors];
      const j = i + dir;
      if (j < 0 || j >= list.length) return d;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...d, authors: list };
    });

  const save = async () => {
    if (!rec || !draft) return;
    for (const [i, a] of draft.authors.entries()) {
      if (a.kind !== 'EXTERNAL' && !a.person) return setError(`Author ${i + 1}: choose the ${a.kind === 'FACULTY' ? 'faculty member' : 'student'}, or change them to External.`);
      if (a.kind === 'EXTERNAL' && !a.name.trim()) return setError(`Author ${i + 1}: an external author needs a name.`);
    }
    if (rec.access.needsReason && reason.trim().length < 5) return setError('This paper is verified. Give a reason for the correction (at least 5 characters).');
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        authors: draft.authors.map((a) => ({
          kind: a.kind,
          ...(a.kind === 'FACULTY' ? { facultyId: a.person!.id } : a.kind === 'STUDENT' ? { studentId: a.person!.id } : { name: a.name.trim() }),
          isCorresponding: a.isCorresponding,
          orcid: a.orcid.trim() || undefined,
          affiliations:
            a.kind === 'EXTERNAL' && (a.affName.trim() || a.partner)
              ? [{ name: a.affName.trim() || a.partner!.name, partnerInstitutionId: a.partner?.id, country: a.country || undefined }, ...a.extraAffiliations.map((x) => ({ name: x.name, partnerInstitutionId: refId(x.partnerInstitutionId), department: x.department, country: x.country }))]
              : a.kind === 'EXTERNAL'
                ? a.extraAffiliations.map((x) => ({ name: x.name, partnerInstitutionId: refId(x.partnerInstitutionId), department: x.department, country: x.country }))
                : [],
        })),
        indexing: draft.indexing.map((e) => ({
          database: e.database,
          quartile: e.quartile,
          quartileSource: e.quartileSource,
          subjectCategory: e.subjectCategory.trim() || undefined,
          rankingYear: num(e.rankingYear),
          impactFactor: num(e.impactFactor),
          citeScore: num(e.citeScore),
        })),
        otherIdentifiers: draft.ids.filter((i) => i.value.trim()).map((i) => ({ scheme: i.scheme, value: i.value.trim() })),
        isbn: draft.isbn.trim(),
        doi: draft.doi.trim(),
        ...(rec.access.needsReason ? { reason: reason.trim() } : {}),
      };
      if (rec.access.reviewer) {
        const subjects = interSubjects.split(',').map((s) => s.trim()).filter(Boolean);
        body.interdisciplinary = { verified: subjects.length >= 2, subjects };
      }
      const updated = await researchService.update(rec._id, body);
      setRec(updated);
      setEditing(false);
      setReason('');
      addToast('Shared record saved. Every author’s entry is updated.', 'success');
      onSaved?.();
    } catch (e) {
      setError(formatErrorMessage(e, 'Could not save the shared record.'));
    } finally {
      setSaving(false);
    }
  };

  const footer = rec && (
    <div className="d-flex justify-content-between align-items-center w-100 gap-2 flex-wrap">
      <div className="small text-muted">
        {rec.access.locked ? (
          <>
            <i className="bi bi-lock me-1" aria-hidden="true" />
            Verified paper: only reviewers can correct it, with a reason.
          </>
        ) : (
          'Changes here apply to every author’s entry for this paper.'
        )}
      </div>
      <div className="d-flex gap-2">
        {editing ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} loading={saving}>
              Save shared record
            </Button>
          </>
        ) : (
          <>
            {rec.access.canEdit && (
              <Button size="sm" variant="outline" onClick={startEdit}>
                <i className="bi bi-pencil me-1" aria-hidden="true" />
                {rec.access.locked ? 'Correct' : 'Edit authors & indexing'}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
          </>
        )}
      </div>
    </div>
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Authors, indexing & shared record" size="xl" footer={footer}>
      {loading && <div className="text-muted small py-4 text-center">Loading…</div>}
      {error && (
        <div className="alert alert-danger small py-2" role="alert">
          {error}
        </div>
      )}
      {rec && !loading && !editing && (
        <div className="d-flex flex-column gap-3 small">
          <div>
            <div className="fw-bold fs-6">{rec.title}</div>
            <div className="text-muted">
              {rec.venue} · {rec.year}
              {rec.doi && (
                <>
                  {' · '}
                  <a href={`https://doi.org/${rec.doi}`} target="_blank" rel="noopener noreferrer">
                    {rec.doi}
                  </a>
                </>
              )}
            </div>
            <div className="d-flex flex-wrap gap-1 mt-2">
              {rec.collaborationTags.map((t) => (
                <Badge key={t} variant="info" size="sm">
                  {COLLABORATION_LABELS[t] ?? t}
                </Badge>
              ))}
              {rec.departmentIds.map((d) => (
                <Badge key={d._id} variant="neutral" size="sm">
                  {d.code}
                </Badge>
              ))}
            </div>
          </div>

          <div>
            <h3 className="h6 fw-bold mb-2">Authors ({rec.authors.length})</h3>
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Affiliation</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rec.authors]
                    .sort((a, b) => a.order - b.order)
                    .map((a) => (
                      <tr key={a.order}>
                        <td>{a.order}</td>
                        <td>
                          <span className="fw-semibold">{a.name}</span>
                          {a.isCorresponding && <i className="bi bi-envelope ms-1 text-primary" title="Corresponding author" aria-label="Corresponding author" />}
                          {a.orcid && <div className="text-muted" style={{ fontSize: '0.72rem' }}>ORCID {a.orcid}</div>}
                        </td>
                        <td>
                          {KIND_LABELS[a.kind]}
                          {a.kind === 'STUDENT' && a.registerNumber && <div className="text-muted" style={{ fontSize: '0.72rem' }}>{[a.registerNumber, a.programCode, a.batch].filter(Boolean).join(' · ')}</div>}
                          {a.kind === 'FACULTY' && a.departmentId && typeof a.departmentId === 'object' && <div className="text-muted" style={{ fontSize: '0.72rem' }}>{a.departmentId.code}</div>}
                        </td>
                        <td>
                          {(a.affiliations ?? []).map((af, i) => (
                            <div key={i}>
                              {af.name}
                              {af.country && <span className="text-muted"> · {countryName(af.country)}</span>}
                            </div>
                          ))}
                        </td>
                        <td>{a.confirmation && CONFIRM_LABEL[a.confirmation] && <Badge variant={CONFIRM_VARIANT[a.confirmation]} size="sm">{CONFIRM_LABEL[a.confirmation]}</Badge>}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="h6 fw-bold mb-2">Indexing</h3>
            {rec.indexing.length === 0 ? (
              <p className="text-muted mb-0">Not indexed, or not recorded yet.</p>
            ) : (
              <div className="table-responsive">
                <table className="table table-sm mb-0">
                  <thead>
                    <tr>
                      <th scope="col">Database</th>
                      <th scope="col">Quartile</th>
                      <th scope="col">Subject category</th>
                      <th scope="col">Year</th>
                      <th scope="col">Impact factor</th>
                      <th scope="col">CiteScore</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rec.indexing.map((e) => (
                      <tr key={e.database}>
                        <td className="text-nowrap">{INDEX_DATABASE_LABELS[e.database]}</td>
                        <td className="text-nowrap">
                          {e.quartile && e.quartile !== 'NA' ? e.quartile : '—'}
                          {e.quartileSource && e.quartileSource !== 'NONE' && <span className="text-muted"> ({QUARTILE_SOURCE_LABELS[e.quartileSource]})</span>}
                        </td>
                        <td>{e.subjectCategory || '—'}</td>
                        <td>{e.rankingYear ?? '—'}</td>
                        <td>{e.impactFactor ?? '—'}</td>
                        <td>{e.citeScore ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {(rec.otherIdentifiers.length > 0 || rec.isbn) && (
            <div>
              <h3 className="h6 fw-bold mb-1">Other identifiers</h3>
              {rec.isbn && <div>ISBN: {rec.isbn}</div>}
              {rec.otherIdentifiers.map((i) => (
                <div key={i.scheme + i.value}>
                  {IDENTIFIER_LABELS[i.scheme]}: {i.value}
                </div>
              ))}
            </div>
          )}

          <div>
            <h3 className="h6 fw-bold mb-1">Recorded by</h3>
            <div className="d-flex flex-wrap gap-2">
              {rec.claims.map((c) => (
                <span key={c._id} className="border rounded px-2 py-1">
                  {c.facultyId?.name ?? 'Faculty'} {c.departmentId?.code && <span className="text-muted">({c.departmentId.code})</span>} · {c.verificationStatus.replace(/_/g, ' ').toLowerCase()}
                  {c.claimRole === 'SUPERVISOR' && ' · as supervisor'}
                </span>
              ))}
            </div>
            <p className="text-muted mt-2 mb-0">The paper is counted once in department and institution totals, however many authors record it.</p>
          </div>

          <div>
            <h3 className="h6 fw-bold mb-1">Funded by</h3>
            <LinkedOutcomesPanel kind="PUBLICATION" id={rec._id} compact />
          </div>
        </div>
      )}

      {rec && draft && editing && (
        <div className="d-flex flex-column gap-3 small">
          <section>
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h3 className="h6 fw-bold mb-0">Authors, in order</h3>
              <Button size="sm" variant="outline" onClick={() => setDraft({ ...draft, authors: [...draft.authors, { key: k(), kind: 'EXTERNAL', person: null, name: '', isCorresponding: false, orcid: '', affName: '', partner: null, country: '', extraAffiliations: [] }] })}>
                <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add author
              </Button>
            </div>
            <div className="d-flex flex-column gap-2">
              {draft.authors.map((a, i) => (
                <div key={a.key} className="border rounded p-2">
                  <div className="row g-2 align-items-start">
                    <div className="col-auto d-flex flex-column align-items-center pt-1" style={{ width: 36 }}>
                      <span className="fw-bold">{i + 1}</span>
                      <button type="button" className="btn btn-link btn-sm p-0" onClick={() => moveAuthor(i, -1)} disabled={i === 0} aria-label={`Move author ${i + 1} up`}>
                        <i className="bi bi-chevron-up" aria-hidden="true" />
                      </button>
                      <button type="button" className="btn btn-link btn-sm p-0" onClick={() => moveAuthor(i, 1)} disabled={i === draft.authors.length - 1} aria-label={`Move author ${i + 1} down`}>
                        <i className="bi bi-chevron-down" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="col-md-2 col-sm-4">
                      <label className="form-label mb-1 small" htmlFor={`${a.key}-kind`}>Type</label>
                      <select id={`${a.key}-kind`} className="form-select form-select-sm" value={a.kind} disabled={a.locked} onChange={(e) => setAuthor(a.key, { kind: e.target.value as AuthorKind, person: null })}>
                        {(Object.keys(KIND_LABELS) as AuthorKind[]).map((kk) => (
                          <option key={kk} value={kk}>
                            {KIND_LABELS[kk]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col">
                      <label className="form-label mb-1 small" htmlFor={`${a.key}-who`}>{a.kind === 'EXTERNAL' ? 'Name' : a.kind === 'FACULTY' ? 'Faculty member' : 'Student'}</label>
                      {a.kind === 'EXTERNAL' ? (
                        <input id={`${a.key}-who`} className="form-control form-control-sm" value={a.name} onChange={(e) => setAuthor(a.key, { name: e.target.value })} placeholder="As printed on the paper" />
                      ) : (
                        <PersonPicker id={`${a.key}-who`} kind={a.kind} value={a.person} disabled={a.locked} onChange={(p) => setAuthor(a.key, { person: p })} />
                      )}
                      {a.locked && <div className="text-muted mt-1" style={{ fontSize: '0.72rem' }}>Recorded this paper, so they stay on the list.</div>}
                    </div>
                    <div className="col-md-3 col-sm-6">
                      <label className="form-label mb-1 small" htmlFor={`${a.key}-orcid`}>ORCID</label>
                      <input id={`${a.key}-orcid`} className="form-control form-control-sm" value={a.orcid} onChange={(e) => setAuthor(a.key, { orcid: e.target.value })} placeholder="0000-0000-0000-0000" />
                    </div>
                    <div className="col-auto pt-4">
                      <div className="form-check">
                        <input id={`${a.key}-corr`} type="checkbox" className="form-check-input" checked={a.isCorresponding} onChange={(e) => setAuthor(a.key, { isCorresponding: e.target.checked })} />
                        <label className="form-check-label small" htmlFor={`${a.key}-corr`}>Corresponding</label>
                      </div>
                    </div>
                    <div className="col-auto pt-4">
                      <button type="button" className="btn btn-sm btn-outline-danger" disabled={a.locked || draft.authors.length === 1} onClick={() => setDraft({ ...draft, authors: draft.authors.filter((x) => x.key !== a.key) })} aria-label={`Remove author ${i + 1}`}>
                        <i className="bi bi-trash" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  {a.kind === 'EXTERNAL' && (
                    <div className="row g-2 mt-1 ps-md-5">
                      <div className="col-md-5">
                        <input className="form-control form-control-sm" value={a.affName} onChange={(e) => setAuthor(a.key, { affName: e.target.value })} placeholder="Institution or company, as printed" aria-label={`Author ${i + 1} affiliation`} />
                      </div>
                      <div className="col-md-4">
                        <PartnerPicker value={a.partner} onChange={(p, c) => setAuthor(a.key, { partner: p, ...(c ? { country: c } : {}), ...(p && !a.affName ? { affName: p.name } : {}) })} />
                      </div>
                      <div className="col-md-3">
                        <select className="form-select form-select-sm" value={a.country} onChange={(e) => setAuthor(a.key, { country: e.target.value })} aria-label={`Author ${i + 1} country`}>
                          <option value="">Country…</option>
                          {countries.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <p className="text-muted mt-2 mb-0">Faculty you add are asked to confirm the paper. Linking an external co-author to a partner institution lets the paper count as a national, international or industry collaboration.</p>
          </section>

          <section>
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h3 className="h6 fw-bold mb-0">Indexing databases</h3>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const free = INDEX_DATABASES.find((d) => !draft.indexing.some((e) => e.database === d)) ?? 'OTHER';
                  setDraft({ ...draft, indexing: [...draft.indexing, { key: k(), database: free, quartile: 'NA', quartileSource: 'NONE', subjectCategory: '', rankingYear: '', impactFactor: '', citeScore: '' }] });
                }}
              >
                <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add database
              </Button>
            </div>
            {draft.indexing.length === 0 && <p className="text-muted mb-0">No indexing recorded.</p>}
            {draft.indexing.map((e) => {
              const set = (patch: Partial<IndexDraft>) => setDraft({ ...draft, indexing: draft.indexing.map((x) => (x.key === e.key ? { ...x, ...patch } : x)) });
              return (
                <div key={e.key} className="row g-2 align-items-end border rounded p-2 mb-2 mx-0">
                  <div className="col-md-3">
                    <label className="form-label mb-1 small" htmlFor={`${e.key}-db`}>Database</label>
                    <select id={`${e.key}-db`} className="form-select form-select-sm" value={e.database} onChange={(ev) => set({ database: ev.target.value as IndexDatabase })}>
                      {INDEX_DATABASES.map((d) => (
                        <option key={d} value={d} disabled={d !== e.database && draft.indexing.some((x) => x.database === d)}>
                          {INDEX_DATABASE_LABELS[d]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-1 col-4">
                    <label className="form-label mb-1 small" htmlFor={`${e.key}-q`}>Quartile</label>
                    <select id={`${e.key}-q`} className="form-select form-select-sm" value={e.quartile} onChange={(ev) => set({ quartile: ev.target.value })}>
                      {['NA', 'Q1', 'Q2', 'Q3', 'Q4'].map((q) => (
                        <option key={q} value={q}>
                          {q === 'NA' ? '—' : q}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-2 col-8">
                    <label className="form-label mb-1 small" htmlFor={`${e.key}-qs`}>Quartile from</label>
                    <select id={`${e.key}-qs`} className="form-select form-select-sm" value={e.quartileSource} onChange={(ev) => set({ quartileSource: ev.target.value as QuartileSource })}>
                      {QUARTILE_SOURCES.map((s) => (
                        <option key={s} value={s}>
                          {QUARTILE_SOURCE_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-2">
                    <label className="form-label mb-1 small" htmlFor={`${e.key}-sc`}>Subject category</label>
                    <input id={`${e.key}-sc`} className="form-control form-control-sm" value={e.subjectCategory} onChange={(ev) => set({ subjectCategory: ev.target.value })} />
                  </div>
                  <div className="col-md-1 col-4">
                    <label className="form-label mb-1 small" htmlFor={`${e.key}-y`}>Year</label>
                    <input id={`${e.key}-y`} className="form-control form-control-sm" inputMode="numeric" value={e.rankingYear} onChange={(ev) => set({ rankingYear: ev.target.value })} />
                  </div>
                  <div className="col-md-1 col-4">
                    <label className="form-label mb-1 small" htmlFor={`${e.key}-if`}>IF</label>
                    <input id={`${e.key}-if`} className="form-control form-control-sm" inputMode="decimal" value={e.impactFactor} onChange={(ev) => set({ impactFactor: ev.target.value })} />
                  </div>
                  <div className="col-md-1 col-3">
                    <label className="form-label mb-1 small" htmlFor={`${e.key}-cs`}>CiteScore</label>
                    <input id={`${e.key}-cs`} className="form-control form-control-sm" inputMode="decimal" value={e.citeScore} onChange={(ev) => set({ citeScore: ev.target.value })} />
                  </div>
                  <div className="col-md-1 col-1 text-end">
                    <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setDraft({ ...draft, indexing: draft.indexing.filter((x) => x.key !== e.key) })} aria-label={`Remove ${INDEX_DATABASE_LABELS[e.database]}`}>
                      <i className="bi bi-trash" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
            <p className="text-muted mb-0">Record each database separately: SCIE and Scopus are counted apart, never combined.</p>
          </section>

          <section>
            <h3 className="h6 fw-bold mb-2">Identifiers</h3>
            <div className="row g-2 mb-2">
              <div className="col-md-6">
                <label className="form-label mb-1 small" htmlFor="sr-doi">DOI</label>
                <input id="sr-doi" className="form-control form-control-sm" value={draft.doi} onChange={(e) => setDraft({ ...draft, doi: e.target.value })} placeholder="10.xxxx/…" />
              </div>
              <div className="col-md-6">
                <label className="form-label mb-1 small" htmlFor="sr-isbn">ISBN (books and chapters)</label>
                <input id="sr-isbn" className="form-control form-control-sm" value={draft.isbn} onChange={(e) => setDraft({ ...draft, isbn: e.target.value })} />
              </div>
            </div>
            {draft.ids.map((i) => (
              <div key={i.key} className="row g-2 mb-2">
                <div className="col-md-4">
                  <select className="form-select form-select-sm" value={i.scheme} onChange={(e) => setDraft({ ...draft, ids: draft.ids.map((x) => (x.key === i.key ? { ...x, scheme: e.target.value as IdentifierScheme } : x)) })} aria-label="Identifier type">
                    {IDENTIFIER_SCHEMES.map((s) => (
                      <option key={s} value={s}>
                        {IDENTIFIER_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col">
                  <input className="form-control form-control-sm" value={i.value} onChange={(e) => setDraft({ ...draft, ids: draft.ids.map((x) => (x.key === i.key ? { ...x, value: e.target.value } : x)) })} aria-label={`${IDENTIFIER_LABELS[i.scheme]} value`} />
                </div>
                <div className="col-auto">
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setDraft({ ...draft, ids: draft.ids.filter((x) => x.key !== i.key) })} aria-label="Remove identifier">
                    <i className="bi bi-trash" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => setDraft({ ...draft, ids: [...draft.ids, { key: k(), scheme: 'SCOPUS_EID', value: '' }] })}>
              <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add identifier
            </Button>
          </section>

          {rec.access.reviewer && (
            <section>
              <h3 className="h6 fw-bold mb-1">Interdisciplinary (reviewer)</h3>
              <label className="form-label mb-1 small" htmlFor="sr-inter">Disciplines involved, separated by commas</label>
              <input id="sr-inter" className="form-control form-control-sm" value={interSubjects} onChange={(e) => setInterSubjects(e.target.value)} placeholder="e.g. Computer Science, Agriculture" />
              <div className="text-muted mt-1">With two or more disciplines the paper is marked as verified interdisciplinary. Leave empty to clear.</div>
            </section>
          )}

          {rec.access.needsReason && (
            <section>
              <label className="form-label small fw-semibold mb-1" htmlFor="sr-reason">
                Reason for correcting a verified paper <span className="text-danger">*</span>
              </label>
              <input id="sr-reason" className="form-control form-control-sm" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Recorded in the audit log" />
            </section>
          )}
        </div>
      )}
    </Modal>
  );
};
