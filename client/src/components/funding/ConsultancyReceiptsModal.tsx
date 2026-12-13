import React, { useEffect, useState } from 'react';
import { Button, Modal, useToast } from '..';
import { CONSULTANCY_CLIENT_TYPES, dateInput, formatINR, fundingService, type ConsultancyReceipt } from '../../services/funding.service';
import type { IConsultancy } from '../../types/ipr';
import { formatErrorMessage } from '../../utils/errorHandler';
import { LinkedOutcomesPanel } from './LinkedOutcomesPanel';

interface Draft {
  date: string;
  amount: string;
  reference: string;
  evidenceUrl: string;
}
const CLIENT_LABELS: Record<string, string> = { INDUSTRY: 'Industry', GOVERNMENT: 'Government', ACADEMIC: 'Academic institution', NGO: 'NGO / non-profit', OTHER: 'Other' };

/**
 * A consultancy's scope and client, the payments actually received (kept apart from the sanctioned
 * value), its completion report, and the outcomes linked to it.
 */
export const ConsultancyReceiptsModal: React.FC<{ consultancy: IConsultancy | null; canEdit: boolean; onClose: () => void; onSaved?: () => void }> = ({ consultancy, canEdit, onClose, onSaved }) => {
  const { addToast } = useToast();
  const [scope, setScope] = useState('');
  const [clientType, setClientType] = useState('');
  const [report, setReport] = useState('');
  const [rows, setRows] = useState<Draft[]>([]);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<'payments' | 'outcomes'>('payments');

  useEffect(() => {
    const c = consultancy as (IConsultancy & { scope?: string; clientType?: string; completionReportUrl?: string; receipts?: ConsultancyReceipt[] }) | null;
    if (!c) return;
    setScope(c.scope ?? '');
    setClientType(c.clientType ?? '');
    setReport(c.completionReportUrl ?? '');
    setRows((c.receipts ?? []).map((r) => ({ date: dateInput(r.date), amount: String(r.amount), reference: r.reference ?? '', evidenceUrl: r.evidenceUrl ?? '' })));
    setTab('payments');
  }, [consultancy]);

  if (!consultancy) return null;
  const proposed = consultancy.status === 'PROPOSED';
  const received = rows.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  const ro = !canEdit;

  const save = async () => {
    for (const [i, r] of rows.entries()) if (!r.date || r.amount.trim() === '') return addToast(`Payment ${i + 1}: give the date and amount.`, 'error');
    setSaving(true);
    try {
      await fundingService.updateConsultancy(consultancy._id, {
        scope: scope.trim(),
        ...(clientType ? { clientType } : {}),
        ...(consultancy.status === 'COMPLETED' || report.trim() === '' ? { completionReportUrl: report.trim() } : {}),
        receipts: rows.map((r) => ({ date: r.date, amount: Number(r.amount), ...(r.reference.trim() ? { reference: r.reference.trim() } : {}), ...(r.evidenceUrl.trim() ? { evidenceUrl: r.evidenceUrl.trim() } : {}) })),
      });
      addToast('Consultancy payments saved', 'success');
      onSaved?.();
      onClose();
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Consultancy: payments & outcomes"
      size="lg"
      footer={
        <div className="d-flex justify-content-end gap-2 w-100">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {!ro && tab === 'payments' && (
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          )}
        </div>
      }
    >
      <div className="d-flex flex-column gap-3 small">
        <div>
          <div className="fw-bold fs-6">{consultancy.projectTitle}</div>
          <div className="text-muted">{consultancy.organization}</div>
        </div>
        <div className="row g-2">
          <div className="col-4">
            <div className="border rounded p-2">
              <div className="text-muted">Sanctioned / agreed</div>
              <div className="fw-bold fs-6">{formatINR(consultancy.value)}</div>
            </div>
          </div>
          <div className="col-4">
            <div className="border rounded p-2">
              <div className="text-muted">Received</div>
              <div className="fw-bold fs-6">{formatINR(received)}</div>
            </div>
          </div>
          <div className="col-4">
            <div className="border rounded p-2">
              <div className="text-muted">Outstanding</div>
              <div className="fw-bold fs-6">{formatINR(Math.max(0, consultancy.value - received))}</div>
            </div>
          </div>
        </div>

        <ul className="nav nav-tabs" role="tablist">
          {(
            [
              ['payments', 'Scope & payments'],
              ['outcomes', 'Outcomes'],
            ] as const
          ).map(([k, l]) => (
            <li key={k} className="nav-item" role="presentation">
              <button type="button" role="tab" aria-selected={tab === k} className={`nav-link ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
                {l}
              </button>
            </li>
          ))}
        </ul>

        {tab === 'payments' && (
          <>
            <div className="row g-2">
              <div className="col-md-8">
                <label className="form-label mb-1" htmlFor="cr-scope">Scope of work</label>
                <textarea id="cr-scope" className="form-control form-control-sm" rows={2} value={scope} onChange={(e) => setScope(e.target.value)} disabled={ro} maxLength={2000} />
              </div>
              <div className="col-md-4">
                <label className="form-label mb-1" htmlFor="cr-client">Client type</label>
                <select id="cr-client" className="form-select form-select-sm" value={clientType} onChange={(e) => setClientType(e.target.value)} disabled={ro}>
                  <option value="">—</option>
                  {CONSULTANCY_CLIENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {CLIENT_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <section>
              <h3 className="h6 fw-bold mb-1">Payments received</h3>
              {proposed && <div className="alert alert-info py-2">This consultancy is still a proposal. Record payments once it is awarded (ongoing or completed).</div>}
              {rows.map((r, i) => {
                const set = (p: Partial<Draft>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x)));
                return (
                  <div key={i} className="row g-2 mb-2 align-items-center">
                    <div className="col-md-3 col-6">
                      <input type="date" className="form-control form-control-sm" value={r.date} onChange={(e) => set({ date: e.target.value })} disabled={ro} aria-label={`Payment ${i + 1} date`} />
                    </div>
                    <div className="col-md-2 col-6">
                      <input className="form-control form-control-sm" inputMode="decimal" value={r.amount} onChange={(e) => set({ amount: e.target.value })} disabled={ro} placeholder="₹" aria-label={`Payment ${i + 1} amount`} />
                    </div>
                    <div className="col-md-3">
                      <input className="form-control form-control-sm" value={r.reference} onChange={(e) => set({ reference: e.target.value })} disabled={ro} placeholder="Invoice / UTR" aria-label={`Payment ${i + 1} reference`} />
                    </div>
                    <div className="col">
                      <input className="form-control form-control-sm" value={r.evidenceUrl} onChange={(e) => set({ evidenceUrl: e.target.value })} disabled={ro} placeholder="Receipt link (optional)" aria-label={`Payment ${i + 1} receipt`} />
                    </div>
                    {!ro && (
                      <div className="col-auto">
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove payment ${i + 1}`}>
                          <i className="bi bi-trash" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {!ro && (
                <Button size="sm" variant="outline" onClick={() => setRows([...rows, { date: new Date().toISOString().slice(0, 10), amount: '', reference: '', evidenceUrl: '' }])} disabled={proposed}>
                  <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add payment
                </Button>
              )}
            </section>

            <div>
              <label className="form-label mb-1" htmlFor="cr-report">Completion report (link)</label>
              <input id="cr-report" className="form-control form-control-sm" value={report} onChange={(e) => setReport(e.target.value)} disabled={ro || consultancy.status !== 'COMPLETED'} placeholder={consultancy.status === 'COMPLETED' ? 'https://…' : 'Available once the consultancy is completed'} />
            </div>
          </>
        )}
        {tab === 'outcomes' && <LinkedOutcomesPanel kind="CONSULTANCY" id={consultancy._id} />}
      </div>
    </Modal>
  );
};
