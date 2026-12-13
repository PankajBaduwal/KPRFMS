import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, useToast } from '..';
import {
  LINK_KIND_ICONS,
  LINK_KIND_LABELS,
  OUTCOME_KINDS,
  fundingService,
  type LinkKind,
  type LinkOutcomeKind,
  type LinkSourceKind,
  type LinkedBrief,
  type LinkedItem,
  type RecordLinks,
} from '../../services/funding.service';
import { formatErrorMessage } from '../../utils/errorHandler';

const Row: React.FC<{ item: LinkedItem; canRemove: boolean; onRemove: () => void }> = ({ item, canRemove, onRemove }) => (
  <li className="list-group-item d-flex align-items-start gap-2 px-2 py-2">
    <i className={`bi ${LINK_KIND_ICONS[item.kind]} text-muted mt-1`} aria-hidden="true" />
    <div className="flex-grow-1 min-w-0">
      <div className="d-flex align-items-center gap-2 flex-wrap">
        <Link to={item.path} className="fw-semibold text-truncate">
          {item.title}
        </Link>
        <Badge variant={item.verified ? 'success' : 'neutral'} size="sm">
          {item.verified ? 'Verified' : 'Not yet verified'}
        </Badge>
      </div>
      <div className="small text-muted">
        {item.kindLabel}
        {item.subtitle ? ` · ${item.subtitle}` : ''}
        {item.note ? ` · ${item.note}` : ''}
      </div>
    </div>
    {canRemove && (
      <button type="button" className="btn btn-sm btn-outline-danger" onClick={onRemove} aria-label={`Remove link to ${item.title}`}>
        <i className="bi bi-x-lg" aria-hidden="true" />
      </button>
    )}
  </li>
);

/**
 * What a grant, consultancy, prototype or student project produced (publications, patents,
 * prototypes, student projects, awards), and what a record came from ("funded by").
 * The same patent recorded by two inventors counts once.
 */
export const LinkedOutcomesPanel: React.FC<{ kind: LinkKind; id: string; compact?: boolean }> = ({ kind, id, compact }) => {
  const { addToast } = useToast();
  const [data, setData] = useState<RecordLinks | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [addKind, setAddKind] = useState<LinkOutcomeKind>('PUBLICATION');
  const [q, setQ] = useState('');
  const [cands, setCands] = useState<LinkedBrief[]>([]);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');
  const isSource = ['PROJECT', 'CONSULTANCY', 'PROTOTYPE', 'STUDENT_PROJECT'].includes(kind);

  const load = useCallback(async () => {
    try {
      const res = await fundingService.links(kind, id);
      setData(res.data);
      setError('');
    } catch (e) {
      setError(formatErrorMessage(e));
    }
  }, [kind, id]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!adding) return;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fundingService.candidates(addKind, q);
        const linked = new Set((data?.outcomes ?? []).map((o) => `${o.kind}:${o.id}`));
        setCands(res.data.filter((c) => !linked.has(`${c.kind}:${c.id}`) && !(c.kind === kind && c.id === id)));
      } catch {
        setCands([]);
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [adding, addKind, q, data, kind, id]);

  const add = async (c: LinkedBrief) => {
    try {
      await fundingService.link({ sourceKind: kind as LinkSourceKind, sourceId: id, outcomeKind: addKind, outcomeId: c.id, note: note.trim() || undefined });
      addToast(`Linked: ${c.title}`, 'success');
      setNote('');
      setQ('');
      await load();
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    }
  };
  const remove = async (item: LinkedItem) => {
    if (!window.confirm(`Remove the link to “${item.title}”? The record itself is kept.`)) return;
    try {
      await fundingService.unlink(item.linkId);
      addToast('Link removed', 'success');
      await load();
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    }
  };

  if (error) return <div className="alert alert-warning small py-2 mb-0">{error}</div>;
  if (!data) return <div className="text-muted small py-2">Loading linked records…</div>;

  const counts = Object.entries(data.summary.byKind);
  return (
    <div className="d-flex flex-column gap-3 small">
      {data.sources.length > 0 && (
        <section>
          {!(compact && !isSource) && <h3 className="h6 fw-bold mb-1">{kind === 'PROJECT' ? 'Linked from' : 'Funded by / came from'}</h3>}
          <ul className="list-group">
            {data.sources.map((s) => (
              <Row key={s.linkId} item={s} canRemove={false} onRemove={() => undefined} />
            ))}
          </ul>
        </section>
      )}

      {isSource && (
        <section>
          <div className="d-flex justify-content-between align-items-center mb-1 flex-wrap gap-2">
            <h3 className="h6 fw-bold mb-0">Outcomes</h3>
            {data.canEdit && !adding && (
              <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                <i className="bi bi-link-45deg me-1" aria-hidden="true" /> Link an outcome
              </Button>
            )}
          </div>
          {counts.length > 0 && (
            <div className="d-flex flex-wrap gap-2 mb-2" aria-label="Outcome counts">
              {counts.map(([k, v]) => (
                <span key={k} className="border rounded px-2 py-1 bg-body-tertiary">
                  <i className={`bi ${LINK_KIND_ICONS[k as LinkKind]} me-1`} aria-hidden="true" />
                  {LINK_KIND_LABELS[k as LinkKind]}: <strong>{v.total}</strong>
                  {v.verified < v.total && <span className="text-muted"> ({v.verified} verified)</span>}
                </span>
              ))}
            </div>
          )}
          {data.outcomes.length === 0 ? (
            <p className="text-muted mb-2">No outcomes linked yet.{data.canEdit ? ' Link the publications, patents, prototypes, student projects and awards that came out of this.' : ''}</p>
          ) : (
            <ul className="list-group mb-2">
              {data.outcomes.map((o) => (
                <Row key={o.linkId} item={o} canRemove={data.canEdit} onRemove={() => void remove(o)} />
              ))}
            </ul>
          )}
          {!compact && data.outcomes.length > 0 && <p className="text-muted mb-2">A paper or patent recorded by several of its authors or inventors is counted once.</p>}

          {adding && (
            <div className="border rounded p-2 bg-body-tertiary">
              <div className="row g-2 align-items-end">
                <div className="col-sm-4">
                  <label className="form-label mb-1" htmlFor="lo-kind">Outcome type</label>
                  <select id="lo-kind" className="form-select form-select-sm" value={addKind} onChange={(e) => setAddKind(e.target.value as LinkOutcomeKind)}>
                    {OUTCOME_KINDS.filter((k) => k !== kind).map((k) => (
                      <option key={k} value={k}>
                        {LINK_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-sm-5">
                  <label className="form-label mb-1" htmlFor="lo-q">Search your records</label>
                  <input id="lo-q" className="form-control form-control-sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title…" />
                </div>
                <div className="col-sm-3">
                  <label className="form-label mb-1" htmlFor="lo-note">Note (optional)</label>
                  <input id="lo-note" className="form-control form-control-sm" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                </div>
              </div>
              <ul className="list-group mt-2" style={{ maxHeight: 220, overflowY: 'auto' }}>
                {searching && <li className="list-group-item text-muted">Searching…</li>}
                {!searching && cands.length === 0 && <li className="list-group-item text-muted">Nothing found. Only records you are part of (or, for reviewers, your department’s) are offered.</li>}
                {!searching &&
                  cands.map((c) => (
                    <li key={c.id} className="list-group-item d-flex align-items-center gap-2">
                      <div className="flex-grow-1 min-w-0">
                        <div className="fw-semibold text-truncate">{c.title}</div>
                        <div className="text-muted text-truncate">{c.subtitle}</div>
                      </div>
                      <Button size="sm" onClick={() => void add(c)}>
                        Link
                      </Button>
                    </li>
                  ))}
              </ul>
              <div className="text-end mt-2">
                <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
                  Done
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
      {!isSource && data.sources.length === 0 && <p className="text-muted mb-0">Not linked to any grant, consultancy, prototype or student project.</p>}
    </div>
  );
};
