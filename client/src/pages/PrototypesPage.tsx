import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, EmptyState, Modal, PageHeader, useToast } from '../components';
import { LinkedPeopleEditor, newPersonRow, rowsFrom, rowsToLinks, type PersonRow } from '../components/research/LinkedPeopleEditor';
import { LinkedOutcomesPanel } from '../components/funding/LinkedOutcomesPanel';
import {
  PROTOTYPE_DOC_LABELS,
  PROTOTYPE_DOC_TYPES,
  PROTOTYPE_STAGES,
  PROTOTYPE_STAGE_LABELS,
  VERIFICATION_LABELS,
  dateInput,
  fundingService,
  type Prototype,
  type PrototypeDocType,
  type PrototypeStage,
} from '../services/funding.service';
import { facultyService } from '../services/faculty.service';
import { useAcademicYears } from '../hooks/useAcademicYears';
import { useAuthStore } from '../stores/authStore';
import { formatErrorMessage } from '../utils/errorHandler';

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = { DRAFT: 'neutral', SUBMITTED: 'warning', VERIFIED: 'success', RETURNED_FOR_CORRECTION: 'danger', REJECTED: 'danger' };
const TRL_HINT = ['', 'Basic principles observed', 'Concept formulated', 'Proof of concept', 'Validated in the lab', 'Validated in a relevant environment', 'Demonstrated in a relevant environment', 'Demonstrated in the operating environment', 'System complete and qualified', 'Proven in operation'];

interface Draft {
  title: string;
  projectCode: string;
  purpose: string;
  description: string;
  fundingNote: string;
  stage: PrototypeStage;
  trl: string;
  trlEvidenceUrl: string;
  startDate: string;
  completionDate: string;
  academicYear: string;
  team: PersonRow[];
  documents: Array<{ type: PrototypeDocType; title: string; url: string }>;
  demonstrations: Array<{ date: string; event: string; audience: string; outcome: string }>;
  awards: Array<{ title: string; awardedBy: string; date: string; evidenceUrl: string }>;
}

const toDraft = (p: Prototype | null, year: string): Draft => ({
  title: p?.title ?? '',
  projectCode: p?.projectCode ?? '',
  purpose: p?.purpose ?? '',
  description: p?.description ?? '',
  fundingNote: p?.fundingNote ?? '',
  stage: p?.stage ?? 'CONCEPT',
  trl: p?.trl ? String(p.trl) : '',
  trlEvidenceUrl: p?.trlEvidenceUrl ?? '',
  startDate: dateInput(p?.startDate),
  completionDate: dateInput(p?.completionDate),
  academicYear: p?.academicYear ?? year,
  team: p ? rowsFrom(p.team, []) : [],
  documents: (p?.documents ?? []).map((d) => ({ type: d.type, title: d.title, url: d.url })),
  demonstrations: (p?.demonstrations ?? []).map((d) => ({ date: dateInput(d.date), event: d.event, audience: d.audience ?? '', outcome: d.outcome ?? '' })),
  awards: (p?.awards ?? []).map((a) => ({ title: a.title, awardedBy: a.awardedBy, date: dateInput(a.date), evidenceUrl: a.evidenceUrl ?? '' })),
});
const opt = (s: string) => (s.trim() === '' ? undefined : s.trim());

/** Create or edit a prototype: team, purpose, funding, stage, TRL with its evidence, documents, demonstrations and awards */
const PrototypeEditor: React.FC<{ open: boolean; proto: Prototype | null; onClose: () => void; onSaved: (p: Prototype) => void }> = ({ open, proto, onClose, onSaved }) => {
  const { addToast } = useToast();
  const { currentYear, options: yearOptions } = useAcademicYears();
  const [d, setD] = useState<Draft>(() => toDraft(proto, currentYear));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const draft = toDraft(proto, currentYear);
    setD(draft);
    if (!proto)
      facultyService
        .getMyProfile()
        .then((res) => {
          const me = res as unknown as { _id: string; name: string; employeeId?: string };
          if (me?._id) setD((x) => ({ ...x, team: x.team.length ? x.team : [newPersonRow({ kind: 'FACULTY', person: { id: me._id, name: me.name, detail: me.employeeId }, name: me.name })] }));
        })
        .catch(() => undefined);
  }, [open, proto, currentYear]);

  const save = async () => {
    const team = rowsToLinks(d.team, 'team member');
    if ('error' in team) return addToast(team.error, 'error');
    if (d.title.trim().length < 3) return addToast('Give the prototype a title.', 'error');
    if (d.purpose.trim().length < 10) return addToast('Say what the prototype is for (at least 10 characters).', 'error');
    if (d.trl && !d.trlEvidenceUrl.trim()) return addToast('Attach the evidence for the TRL, or leave the TRL empty.', 'error');
    const body = {
      title: d.title.trim(),
      projectCode: opt(d.projectCode),
      purpose: d.purpose.trim(),
      description: opt(d.description),
      fundingNote: opt(d.fundingNote),
      stage: d.stage,
      trl: d.trl ? Number(d.trl) : null,
      trlEvidenceUrl: d.trlEvidenceUrl.trim(),
      startDate: opt(d.startDate),
      completionDate: opt(d.completionDate),
      academicYear: d.academicYear,
      team: team.links,
      documents: d.documents.filter((x) => x.url.trim()).map((x) => ({ ...x, title: x.title.trim() || PROTOTYPE_DOC_LABELS[x.type], url: x.url.trim() })),
      demonstrations: d.demonstrations.filter((x) => x.event.trim()).map((x) => ({ date: x.date, event: x.event.trim(), audience: opt(x.audience), outcome: opt(x.outcome) })),
      awards: d.awards.filter((x) => x.title.trim()).map((x) => ({ title: x.title.trim(), awardedBy: x.awardedBy.trim(), date: x.date, evidenceUrl: x.evidenceUrl.trim() })),
    };
    setSaving(true);
    try {
      const res = proto ? await fundingService.updatePrototype(proto._id, body) : await fundingService.createPrototype(body);
      addToast(proto ? 'Prototype updated' : 'Prototype recorded as a draft', 'success');
      onSaved(res.data);
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const list = <K extends 'documents' | 'demonstrations' | 'awards'>(key: K, i: number, patch: Partial<Draft[K][number]>) => setD({ ...d, [key]: (d[key] as Array<Draft[K][number]>).map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const drop = (key: 'documents' | 'demonstrations' | 'awards', i: number) => setD({ ...d, [key]: (d[key] as unknown[]).filter((_, j) => j !== i) });
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={proto ? 'Edit prototype' : 'Record a prototype or product'}
      size="xl"
      footer={
        <div className="d-flex justify-content-end gap-2 w-100">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      }
    >
      <div className="d-flex flex-column gap-3 small">
        <div className="row g-2">
          <div className="col-md-8">
            <label className="form-label mb-1" htmlFor="pt-title">Title <span className="text-danger">*</span></label>
            <input id="pt-title" className="form-control form-control-sm" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} maxLength={300} />
          </div>
          <div className="col-md-4">
            <label className="form-label mb-1" htmlFor="pt-code">Project ID</label>
            <input id="pt-code" className="form-control form-control-sm" value={d.projectCode} onChange={(e) => setD({ ...d, projectCode: e.target.value })} placeholder="e.g. grant or project number" />
          </div>
          <div className="col-12">
            <label className="form-label mb-1" htmlFor="pt-purpose">Purpose <span className="text-danger">*</span></label>
            <textarea id="pt-purpose" className="form-control form-control-sm" rows={2} value={d.purpose} onChange={(e) => setD({ ...d, purpose: e.target.value })} maxLength={1000} />
          </div>
          <div className="col-md-4">
            <label className="form-label mb-1" htmlFor="pt-stage">Stage</label>
            <select id="pt-stage" className="form-select form-select-sm" value={d.stage} onChange={(e) => setD({ ...d, stage: e.target.value as PrototypeStage })}>
              {PROTOTYPE_STAGES.map((s) => (
                <option key={s} value={s}>
                  {PROTOTYPE_STAGE_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label mb-1" htmlFor="pt-fund">Funding</label>
            <input id="pt-fund" className="form-control form-control-sm" value={d.fundingNote} onChange={(e) => setD({ ...d, fundingNote: e.target.value })} placeholder="e.g. Seed grant 2026; link the grant under Outcomes" />
          </div>
          <div className="col-md-4">
            <label className="form-label mb-1" htmlFor="pt-ay">Academic year</label>
            <select id="pt-ay" className="form-select form-select-sm" value={d.academicYear} onChange={(e) => setD({ ...d, academicYear: e.target.value })}>
              {yearOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-3 col-6">
            <label className="form-label mb-1" htmlFor="pt-start">Started</label>
            <input id="pt-start" type="date" className="form-control form-control-sm" value={d.startDate} onChange={(e) => setD({ ...d, startDate: e.target.value })} />
          </div>
          <div className="col-md-3 col-6">
            <label className="form-label mb-1" htmlFor="pt-done">Completed</label>
            <input id="pt-done" type="date" max={today} className="form-control form-control-sm" value={d.completionDate} onChange={(e) => setD({ ...d, completionDate: e.target.value })} />
          </div>
          <div className="col-md-2 col-4">
            <label className="form-label mb-1" htmlFor="pt-trl">TRL (optional)</label>
            <select id="pt-trl" className="form-select form-select-sm" value={d.trl} onChange={(e) => setD({ ...d, trl: e.target.value })}>
              <option value="">—</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-4 col-8">
            <label className="form-label mb-1" htmlFor="pt-trle">TRL evidence {d.trl && <span className="text-danger">*</span>}</label>
            <input id="pt-trle" className="form-control form-control-sm" value={d.trlEvidenceUrl} onChange={(e) => setD({ ...d, trlEvidenceUrl: e.target.value })} placeholder="Link to the test / validation report" disabled={!d.trl} />
          </div>
          {d.trl && <div className="col-12 text-muted">TRL {d.trl}: {TRL_HINT[Number(d.trl)]}. A readiness level is a claim, so it needs evidence.</div>}
        </div>

        <LinkedPeopleEditor label="Development team" word="team member" rows={d.team} onChange={(team) => setD({ ...d, team })} />

        <section>
          <h3 className="h6 fw-bold mb-2">Documents</h3>
          {d.documents.map((x, i) => (
            <div key={i} className="row g-2 mb-2">
              <div className="col-md-3">
                <select className="form-select form-select-sm" value={x.type} onChange={(e) => list('documents', i, { type: e.target.value as PrototypeDocType })} aria-label={`Document ${i + 1} type`}>
                  {PROTOTYPE_DOC_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {PROTOTYPE_DOC_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-md-3">
                <input className="form-control form-control-sm" value={x.title} onChange={(e) => list('documents', i, { title: e.target.value })} placeholder="Title" aria-label={`Document ${i + 1} title`} />
              </div>
              <div className="col">
                <input className="form-control form-control-sm" value={x.url} onChange={(e) => list('documents', i, { url: e.target.value })} placeholder="https://…" aria-label={`Document ${i + 1} link`} />
              </div>
              <div className="col-auto">
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => drop('documents', i)} aria-label={`Remove document ${i + 1}`}>
                  <i className="bi bi-trash" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setD({ ...d, documents: [...d.documents, { type: 'TECHNICAL_REPORT', title: '', url: '' }] })}>
            <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add document
          </Button>
        </section>

        <section>
          <h3 className="h6 fw-bold mb-2">Demonstrations</h3>
          {d.demonstrations.map((x, i) => (
            <div key={i} className="row g-2 mb-2">
              <div className="col-md-2">
                <input type="date" max={today} className="form-control form-control-sm" value={x.date} onChange={(e) => list('demonstrations', i, { date: e.target.value })} aria-label={`Demonstration ${i + 1} date`} />
              </div>
              <div className="col-md-4">
                <input className="form-control form-control-sm" value={x.event} onChange={(e) => list('demonstrations', i, { event: e.target.value })} placeholder="Event / venue" aria-label={`Demonstration ${i + 1} event`} />
              </div>
              <div className="col-md-2">
                <input className="form-control form-control-sm" value={x.audience} onChange={(e) => list('demonstrations', i, { audience: e.target.value })} placeholder="Audience" aria-label={`Demonstration ${i + 1} audience`} />
              </div>
              <div className="col">
                <input className="form-control form-control-sm" value={x.outcome} onChange={(e) => list('demonstrations', i, { outcome: e.target.value })} placeholder="Outcome" aria-label={`Demonstration ${i + 1} outcome`} />
              </div>
              <div className="col-auto">
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => drop('demonstrations', i)} aria-label={`Remove demonstration ${i + 1}`}>
                  <i className="bi bi-trash" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setD({ ...d, demonstrations: [...d.demonstrations, { date: today, event: '', audience: '', outcome: '' }] })}>
            <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add demonstration
          </Button>
        </section>

        <section>
          <h3 className="h6 fw-bold mb-2">Awards</h3>
          {d.awards.map((x, i) => (
            <div key={i} className="row g-2 mb-2">
              <div className="col-md-4">
                <input className="form-control form-control-sm" value={x.title} onChange={(e) => list('awards', i, { title: e.target.value })} placeholder="Award" aria-label={`Award ${i + 1} title`} />
              </div>
              <div className="col-md-3">
                <input className="form-control form-control-sm" value={x.awardedBy} onChange={(e) => list('awards', i, { awardedBy: e.target.value })} placeholder="Awarded by" aria-label={`Award ${i + 1} body`} />
              </div>
              <div className="col-md-2">
                <input type="date" max={today} className="form-control form-control-sm" value={x.date} onChange={(e) => list('awards', i, { date: e.target.value })} aria-label={`Award ${i + 1} date`} />
              </div>
              <div className="col">
                <input className="form-control form-control-sm" value={x.evidenceUrl} onChange={(e) => list('awards', i, { evidenceUrl: e.target.value })} placeholder="Certificate link" aria-label={`Award ${i + 1} evidence`} />
              </div>
              <div className="col-auto">
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => drop('awards', i)} aria-label={`Remove award ${i + 1}`}>
                  <i className="bi bi-trash" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setD({ ...d, awards: [...d.awards, { title: '', awardedBy: '', date: today, evidenceUrl: '' }] })}>
            <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add award
          </Button>
        </section>
      </div>
    </Modal>
  );
};

/** A prototype's details, stage history, documents and linked outcomes */
const PrototypeView: React.FC<{ id: string | null; onClose: () => void; onEdit: (p: Prototype) => void; onChanged: () => void }> = ({ id, onClose, onEdit, onChanged }) => {
  const { addToast } = useToast();
  const [p, setP] = useState<Prototype | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!id) return;
    try {
      setP((await fundingService.prototype(id)).data);
      setError('');
    } catch (e) {
      setError(formatErrorMessage(e));
    }
  }, [id]);
  useEffect(() => {
    setP(null);
    void load();
  }, [load]);

  const submit = async () => {
    if (!p) return;
    try {
      await fundingService.submitPrototype(p._id);
      addToast('Submitted to your HOD for verification', 'success');
      await load();
      onChanged();
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    }
  };
  const remove = async () => {
    if (!p || !window.confirm(`Delete the draft “${p.title}”? Its outcome links are removed too.`)) return;
    try {
      await fundingService.deletePrototype(p._id);
      addToast('Prototype deleted', 'success');
      onChanged();
      onClose();
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    }
  };

  return (
    <Modal
      isOpen={!!id}
      onClose={onClose}
      title="Prototype"
      size="lg"
      footer={
        <div className="d-flex justify-content-between gap-2 w-100">
          <div>
            {p?.access?.canSubmit && (
              <Button variant="danger" onClick={() => void remove()}>
                Delete draft
              </Button>
            )}
          </div>
          <div className="d-flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {p?.access?.canEdit && (
              <Button variant="outline" onClick={() => onEdit(p)}>
                Edit
              </Button>
            )}
            {p?.access?.canSubmit && <Button onClick={() => void submit()}>Submit for verification</Button>}
          </div>
        </div>
      }
    >
      {error && <div className="alert alert-danger small py-2">{error}</div>}
      {!p && !error && <div className="text-muted small py-4 text-center">Loading…</div>}
      {p && (
        <div className="d-flex flex-column gap-3 small">
          <div>
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <span className="fw-bold fs-6">{p.title}</span>
              <Badge variant={STATUS_VARIANT[p.verificationStatus] ?? 'neutral'}>{VERIFICATION_LABELS[p.verificationStatus] ?? p.verificationStatus}</Badge>
            </div>
            <div className="text-muted">
              {PROTOTYPE_STAGE_LABELS[p.stage]}
              {p.trl ? ` · TRL ${p.trl}` : ''}
              {p.projectCode ? ` · ${p.projectCode}` : ''} · {p.academicYear}
            </div>
            {p.reviewRemarks && p.verificationStatus !== 'VERIFIED' && <div className="alert alert-warning py-1 px-2 mt-2 mb-0">Reviewer: {p.reviewRemarks}</div>}
          </div>
          <p className="mb-0">{p.purpose}</p>
          <div>
            <span className="fw-semibold">Team: </span>
            {p.team.map((m) => `${m.name}${m.kind === 'STUDENT' ? ` (student${m.registerNumber ? `, ${m.registerNumber}` : ''})` : m.kind === 'EXTERNAL' ? ' (external)' : ''}`).join(', ')}
          </div>
          {p.fundingNote && (
            <div>
              <span className="fw-semibold">Funding: </span>
              {p.fundingNote}
            </div>
          )}
          {p.trl && p.trlEvidenceUrl && (
            <div>
              <span className="fw-semibold">TRL evidence: </span>
              <a href={p.trlEvidenceUrl} target="_blank" rel="noopener noreferrer">
                {p.trlEvidenceUrl}
              </a>
            </div>
          )}
          {p.documents.length > 0 && (
            <section>
              <h3 className="h6 fw-bold mb-1">Documents</h3>
              <ul className="mb-0 ps-3">
                {p.documents.map((d, i) => (
                  <li key={i}>
                    {PROTOTYPE_DOC_LABELS[d.type]}:{' '}
                    <a href={d.url} target="_blank" rel="noopener noreferrer">
                      {d.title}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {(p.demonstrations.length > 0 || p.awards.length > 0) && (
            <section>
              <h3 className="h6 fw-bold mb-1">Demonstrations and awards</h3>
              <ul className="mb-0 ps-3">
                {p.demonstrations.map((d, i) => (
                  <li key={`d${i}`}>
                    {dateInput(d.date)} · {d.event}
                    {d.outcome ? ` — ${d.outcome}` : ''}
                  </li>
                ))}
                {p.awards.map((a, i) => (
                  <li key={`a${i}`}>
                    <i className="bi bi-trophy me-1" aria-hidden="true" />
                    {a.title}, {a.awardedBy} ({dateInput(a.date)})
                  </li>
                ))}
              </ul>
            </section>
          )}
          {p.stageHistory.length > 1 && (
            <div className="text-muted">
              Stages: {p.stageHistory.map((h) => `${PROTOTYPE_STAGE_LABELS[h.stage]} (${dateInput(h.at)})`).join(' → ')}
            </div>
          )}
          <hr className="my-0" />
          <LinkedOutcomesPanel kind="PROTOTYPE" id={p._id} />
        </div>
      )}
    </Modal>
  );
};

export const PrototypesPage: React.FC = () => {
  const { user } = useAuthStore();
  const [rows, setRows] = useState<Prototype[] | null>(null);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [viewId, setViewId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ open: boolean; proto: Prototype | null }>({ open: false, proto: null });
  const reviewer = ['HOD', 'DEAN', 'PRINCIPAL', 'ADMIN'].includes(user?.role ?? '');

  const load = useCallback(async () => {
    try {
      const res = await fundingService.prototypes({ stage: stage || undefined, status: status || undefined, search: search.trim() || undefined });
      setRows(res.data);
      setError('');
    } catch (e) {
      setError(formatErrorMessage(e));
    }
  }, [stage, status, search]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="container-fluid py-4" style={{ maxWidth: '1360px' }}>
      <PageHeader
        title="Prototypes & Products"
        subtitle={reviewer ? 'Prototypes developed in your scope, their stage, evidence and outcomes' : 'Prototypes you are developing, with their stage, evidence and outcomes'}
        actions={
          <Button size="sm" icon={<i className="bi bi-plus-lg" />} onClick={() => setEditing({ open: true, proto: null })}>
            New prototype
          </Button>
        }
      />
      <div className="d-flex flex-wrap gap-2 mb-3">
        <input className="form-control form-control-sm" style={{ maxWidth: 260 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title" aria-label="Search prototypes" />
        <select className="form-select form-select-sm" style={{ maxWidth: 200 }} value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Filter by stage">
          <option value="">All stages</option>
          {PROTOTYPE_STAGES.map((s) => (
            <option key={s} value={s}>
              {PROTOTYPE_STAGE_LABELS[s]}
            </option>
          ))}
        </select>
        <select className="form-select form-select-sm" style={{ maxWidth: 220 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by verification">
          <option value="">Any verification status</option>
          {Object.entries(VERIFICATION_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {error && <div className="alert alert-danger small">{error}</div>}
      {!rows && !error && <div className="text-muted small">Loading…</div>}
      {rows && rows.length === 0 && (
        <EmptyState title="No prototypes yet" message="Record a prototype or product with its development team, stage and evidence, then link it to the grant that funded it." />
      )}
      {rows && rows.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm align-middle small">
            <thead>
              <tr>
                <th>Prototype</th>
                <th>Stage</th>
                <th>Team</th>
                {reviewer && <th>Dept</th>}
                <th>Outcomes</th>
                <th>Verification</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p._id}>
                  <td>
                    <div className="fw-semibold">{p.title}</div>
                    <div className="text-muted text-truncate" style={{ maxWidth: 360 }}>
                      {p.purpose}
                    </div>
                  </td>
                  <td>
                    {PROTOTYPE_STAGE_LABELS[p.stage]}
                    {p.trl ? <div className="text-muted">TRL {p.trl}</div> : null}
                  </td>
                  <td>{p.team.length}</td>
                  {reviewer && <td>{typeof p.departmentId === 'object' ? p.departmentId?.code : ''}</td>}
                  <td>{p.outcomes ?? 0}</td>
                  <td>
                    <Badge variant={STATUS_VARIANT[p.verificationStatus] ?? 'neutral'} size="sm">
                      {VERIFICATION_LABELS[p.verificationStatus] ?? p.verificationStatus}
                    </Badge>
                  </td>
                  <td className="text-end">
                    <Button size="sm" variant="outline" onClick={() => setViewId(p._id)}>
                      Open
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <PrototypeView id={viewId} onClose={() => setViewId(null)} onEdit={(p) => setEditing({ open: true, proto: p })} onChanged={() => void load()} />
      <PrototypeEditor
        open={editing.open}
        proto={editing.proto}
        onClose={() => setEditing({ open: false, proto: null })}
        onSaved={(p) => {
          setEditing({ open: false, proto: null });
          void load();
          setViewId(null);
          setTimeout(() => setViewId(p._id), 0);
        }}
      />
    </div>
  );
};

export default PrototypesPage;
