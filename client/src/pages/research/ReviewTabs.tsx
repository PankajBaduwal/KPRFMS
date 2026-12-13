import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Modal, useToast } from '../../components';
import { researchService, type DuplicateBrief, type PendingConfirmation } from '../../services/research.service';
import { SharedRecordModal } from '../../components/research/SharedRecordModal';
import { ROUTES } from '../../constants/routes';
import { Empty, Section, errorText } from '../setup/shared';

const Brief: React.FC<{ d: DuplicateBrief; label: string; onOpen: () => void }> = ({ d, label, onOpen }) => (
  <div className="border rounded p-2 h-100 small">
    <div className="d-flex justify-content-between align-items-start gap-2">
      <Badge variant="neutral" size="sm">
        {label}
      </Badge>
      <button type="button" className="btn btn-link btn-sm p-0" onClick={onOpen}>
        Open
      </button>
    </div>
    <div className="fw-semibold mt-1">{d.title}</div>
    <div className="text-muted">
      {d.venue} · {d.year} · {d.publicationType.replace(/_/g, ' ').toLowerCase()}
    </div>
    <div className="text-muted">{d.doi ? `DOI ${d.doi}` : 'No DOI'}</div>
    <div className="mt-1">{d.authors.join(', ')}</div>
    <div className="mt-1 text-muted">Recorded by: {d.claims.map((c) => `${c.faculty ?? '—'}${c.department ? ` (${c.department})` : ''}`).join(', ') || '—'}</div>
  </div>
);

/** Papers whose titles look the same but were not matched by DOI: merge them, or mark them as different. */
export const DuplicatesTab: React.FC = () => {
  const { addToast } = useToast();
  const [rows, setRows] = useState<Array<{ record: DuplicateBrief; candidates: DuplicateBrief[] }>>([]);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<{ type: 'merge' | 'distinct'; record: DuplicateBrief; other?: DuplicateBrief } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await researchService.duplicates());
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [addToast]);
  useEffect(() => void load(), [load]);

  const run = async () => {
    if (!action) return;
    setBusy(true);
    try {
      if (action.type === 'merge') await researchService.merge(action.other!._id, action.record._id, reason);
      else await researchService.distinct(action.record._id, reason);
      addToast(action.type === 'merge' ? 'Merged. Every author entry now points to one record.' : 'Marked as a different paper.', 'success');
      setAction(null);
      setReason('');
      await load();
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Possible duplicates" subtitle="Papers with nearly the same title and year that were not matched by DOI. Check them side by side.">
      {loading && <div className="p-4 small text-muted">Loading…</div>}
      {!loading && rows.length === 0 && <Empty icon="bi-check2-circle" text="Nothing to review." />}
      {!loading &&
        rows.map(({ record, candidates }) => (
          <div key={record._id} className="border-bottom p-3">
            {candidates.map((c) => (
              <div key={c._id} className="row g-2 mb-2">
                <div className="col-md-6">
                  <Brief d={record} label="New entry" onOpen={() => setOpenId(record._id)} />
                </div>
                <div className="col-md-6">
                  <Brief d={c} label="Already recorded" onOpen={() => setOpenId(c._id)} />
                </div>
                <div className="col-12 d-flex gap-2 justify-content-end">
                  <Button size="sm" variant="outline" onClick={() => setAction({ type: 'distinct', record })}>
                    Different papers
                  </Button>
                  <Button size="sm" onClick={() => setAction({ type: 'merge', record, other: c })}>
                    Same paper – merge
                  </Button>
                </div>
              </div>
            ))}
            {candidates.length === 0 && (
              <div className="d-flex justify-content-between align-items-center small">
                <span>{record.title} – the matching record no longer exists.</span>
                <Button size="sm" variant="outline" onClick={() => setAction({ type: 'distinct', record })}>
                  Clear
                </Button>
              </div>
            )}
          </div>
        ))}

      <Modal
        isOpen={Boolean(action)}
        onClose={() => setAction(null)}
        title={action?.type === 'merge' ? 'Merge into one record' : 'Mark as different papers'}
        size="md"
        footer={
          <div className="d-flex gap-2 justify-content-end w-100">
            <Button variant="outline" size="sm" onClick={() => setAction(null)} disabled={busy}>
              Cancel
            </Button>
            <Button size="sm" onClick={run} loading={busy} disabled={reason.trim().length < 5}>
              {action?.type === 'merge' ? 'Merge' : 'Confirm'}
            </Button>
          </div>
        }
      >
        {action?.type === 'merge' && <p className="small">The already-recorded entry is kept. Authors, indexing and identifiers from the new entry are added to it, and every author’s publication now points to it.</p>}
        <label className="form-label small fw-semibold" htmlFor="dup-reason">
          Reason <span className="text-danger">*</span>
        </label>
        <input id="dup-reason" className="form-control form-control-sm" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Recorded in the audit log" />
      </Modal>
      <SharedRecordModal isOpen={Boolean(openId)} recordId={openId ?? undefined} onClose={() => setOpenId(null)} onSaved={load} />
    </Section>
  );
};

/** Papers a colleague recorded that list this faculty member as an author. */
export const ConfirmationsTab: React.FC = () => {
  const { addToast } = useToast();
  const navigate = useNavigate();
  const [rows, setRows] = useState<PendingConfirmation[]>([]);
  const [loading, setLoading] = useState(true);
  const [declining, setDeclining] = useState<PendingConfirmation | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await researchService.confirmations());
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [addToast]);
  useEffect(() => void load(), [load]);

  const confirm = async (r: PendingConfirmation) => {
    setBusy(r._id);
    try {
      await researchService.confirm(r._id);
      addToast('Added to your publications as a draft. Open it there to attach proof and submit.', 'success');
      await load();
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  const decline = async () => {
    if (!declining) return;
    setBusy(declining._id);
    try {
      await researchService.decline(declining._id, reason);
      addToast('Thanks. Your colleague has been told.', 'success');
      setDeclining(null);
      setReason('');
      await load();
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section
      title="Papers that list you"
      subtitle="A colleague recorded these papers with you as an author. Confirm to add them to your publications, or tell us it is not you."
      actions={
        <Button size="sm" variant="outline" onClick={() => navigate(ROUTES.PUBLICATIONS)}>
          My publications
        </Button>
      }
    >
      {loading && <div className="p-4 small text-muted">Loading…</div>}
      {!loading && rows.length === 0 && <Empty icon="bi-inbox" text="Nothing waiting for you." />}
      {!loading &&
        rows.map((r) => (
          <div key={r._id} className="border-bottom p-3 d-flex flex-wrap justify-content-between gap-2">
            <div className="small" style={{ maxWidth: 760 }}>
              <div className="fw-semibold">{r.title}</div>
              <div className="text-muted">
                {r.venue} · {r.year}
                {r.doi && ` · DOI ${r.doi}`}
              </div>
              <div className="mt-1">
                {r.authors.map((a, i) => (
                  <span key={a.order} className={a.me ? 'fw-bold text-primary' : ''}>
                    {a.name}
                    {i < r.authors.length - 1 ? ', ' : ''}
                  </span>
                ))}
              </div>
            </div>
            <div className="d-flex gap-2 align-items-start">
              <Button size="sm" variant="outline" onClick={() => setDeclining(r)} disabled={busy === r._id}>
                Not me
              </Button>
              <Button size="sm" onClick={() => confirm(r)} loading={busy === r._id}>
                Yes, my paper
              </Button>
            </div>
          </div>
        ))}
      <Modal
        isOpen={Boolean(declining)}
        onClose={() => setDeclining(null)}
        title="This is not me"
        size="md"
        footer={
          <div className="d-flex gap-2 justify-content-end w-100">
            <Button variant="outline" size="sm" onClick={() => setDeclining(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" onClick={decline} loading={busy === declining?._id} disabled={reason.trim().length < 5}>
              Send
            </Button>
          </div>
        }
      >
        <p className="small">The author stays on the paper but is no longer linked to you, and the colleague who recorded it is told.</p>
        <label className="form-label small fw-semibold" htmlFor="decline-reason">
          Why? <span className="text-danger">*</span>
        </label>
        <input id="decline-reason" className="form-control form-control-sm" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Another person with the same name" />
      </Modal>
    </Section>
  );
};
