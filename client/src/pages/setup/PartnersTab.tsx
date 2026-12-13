import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Modal, Pagination, useToast } from '../../components';
import {
  PARTNER_TYPES,
  PARTNER_TYPE_LABELS,
  QS_TIER_LABELS,
  countryName,
  countryOptions,
  foundationsService,
  type PartnerInstitution,
  type PartnerType,
  type QsRanking,
  type RorResult,
} from '../../services/foundations.service';
import { Empty, Field, Section, errorText } from './shared';

const TIER_VARIANT: Record<string, 'success' | 'info' | 'primary' | 'neutral'> = {
  TOP_50: 'success',
  TOP_100: 'success',
  TOP_200: 'info',
  TOP_500: 'info',
  TOP_1000: 'primary',
  RANKED: 'neutral',
  UNRANKED: 'neutral',
};

const qsText = (q: QsRanking | null) => (q ? `QS ${q.edition}: ${q.rank ? `#${q.rank}` : q.band}` : '');

/** One standard record per collaborating institution or company, with aliases, country, type, ROR ID and QS ranking. */
export const PartnersTab: React.FC<{ canEdit: boolean; canDelete: boolean }> = ({ canEdit, canDelete }) => {
  const { addToast } = useToast();
  const [rows, setRows] = useState<PartnerInstitution[]>([]);
  const [countries, setCountries] = useState<string[]>([]);
  const [filters, setFilters] = useState({ search: '', type: '', country: '', tier: '' });
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PartnerInstitution | 'new' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await foundationsService.partners({ ...filters, type: (filters.type || undefined) as PartnerType | undefined, page, limit: 25 });
      setRows(res.data);
      setCountries(res.countries);
      setPages(res.pagination.totalPages);
      setTotal(res.pagination.total);
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [filters, page, addToast]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 200);
    return () => clearTimeout(t);
  }, [load]);

  const setF = (k: keyof typeof filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setPage(1);
    setFilters({ ...filters, [k]: e.target.value });
  };

  return (
    <>
      <Section
        title="Partner institutions"
        subtitle="Collaborating universities, institutes and companies. Publications, projects and MoUs will link to these records, so each partner is counted once in collaboration reports (IIT/NIT/IISc, foreign, QS Top 100 …)."
        actions={
          canEdit && (
            <Button size="sm" icon={<i className="bi bi-plus-lg" />} onClick={() => setEditing('new')}>
              Add partner
            </Button>
          )
        }
      >
        <div className="d-flex flex-wrap gap-2 px-3 pt-3">
          <input className="form-control form-control-sm" style={{ width: 240 }} placeholder="Name, alias or ROR ID" aria-label="Search partners" value={filters.search} onChange={setF('search')} />
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Type" value={filters.type} onChange={setF('type')}>
            <option value="">All types</option>
            {PARTNER_TYPES.map((t) => (
              <option key={t} value={t}>
                {PARTNER_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Country" value={filters.country} onChange={setF('country')}>
            <option value="">All countries</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {countryName(c)}
              </option>
            ))}
          </select>
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="QS ranking" value={filters.tier} onChange={setF('tier')}>
            <option value="">Any QS ranking</option>
            {Object.entries(QS_TIER_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <span className="small text-muted align-self-center">{total} partner(s)</span>
        </div>
        {loading ? (
          <div className="p-4 text-muted small">Loading…</div>
        ) : rows.length === 0 ? (
          <Empty icon="bi-buildings" text="No partner institutions match." />
        ) : (
          <div className="table-responsive p-3">
            <table className="table table-sm table-hover align-middle mb-0">
              <thead>
                <tr className="small text-muted">
                  <th>Institution</th>
                  <th>Type</th>
                  <th>Country</th>
                  <th>QS</th>
                  <th>MoU</th>
                  {canEdit && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p._id} className={p.isActive ? '' : 'text-muted'}>
                    <td>
                      <div className="fw-semibold">
                        {p.name}
                        {!p.isActive && <span className="small ms-1">(inactive)</span>}
                      </div>
                      <div className="small text-muted">
                        {p.aliases.slice(0, 3).join(' · ')}
                        {p.aliases.length > 3 && ` +${p.aliases.length - 3}`}
                        {p.rorId && (
                          <a className="ms-2" href={`https://ror.org/${p.rorId}`} target="_blank" rel="noopener noreferrer">
                            ROR
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="small">{PARTNER_TYPE_LABELS[p.type]}</td>
                    <td className="small">
                      {countryName(p.country)}
                      {p.city && <div className="text-muted">{p.city}</div>}
                    </td>
                    <td>
                      <Badge variant={TIER_VARIANT[p.qsTier] ?? 'neutral'}>{QS_TIER_LABELS[p.qsTier]}</Badge>
                      {p.latestQs && <div className="small text-muted">{qsText(p.latestQs)}</div>}
                    </td>
                    <td className="small">{p.mou?.hasMou ? <i className="bi bi-check-circle-fill text-success" aria-label="MoU in place" /> : <span className="text-muted">—</span>}</td>
                    {canEdit && (
                      <td className="text-end text-nowrap">
                        <Button size="sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>
                          <i className="bi bi-pencil" />
                        </Button>
                        {canDelete && (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Delete ${p.name}`}
                            onClick={async () => {
                              if (!window.confirm(`Delete ${p.name}? Mark it inactive instead if records may already refer to it.`)) return;
                              try {
                                await foundationsService.deletePartner(p._id);
                                addToast('Partner deleted.', 'success');
                                void load();
                              } catch (e) {
                                addToast(errorText(e), 'error');
                              }
                            }}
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
            {pages > 1 && (
              <div className="mt-3">
                <Pagination currentPage={page} totalPages={pages} onPageChange={setPage} />
              </div>
            )}
          </div>
        )}
      </Section>
      {editing && (
        <PartnerModal
          partner={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </>
  );
};

interface FormState {
  name: string;
  aliases: string;
  type: PartnerType;
  country: string;
  city: string;
  state: string;
  rorId: string;
  website: string;
  qsRankings: Array<{ edition: string; rank: string; band: string }>;
  hasMou: boolean;
  mouReference: string;
  notes: string;
  isActive: boolean;
}

const PartnerModal: React.FC<{ partner: PartnerInstitution | null; onClose: () => void; onSaved: () => void }> = ({ partner, onClose, onSaved }) => {
  const { addToast } = useToast();
  const countriesList = useMemo(() => countryOptions(), []);
  const [form, setForm] = useState<FormState>({
    name: partner?.name ?? '',
    aliases: (partner?.aliases ?? []).join('\n'),
    type: partner?.type ?? 'FOREIGN_UNIVERSITY',
    country: partner?.country ?? 'IN',
    city: partner?.city ?? '',
    state: partner?.state ?? '',
    rorId: partner?.rorId ?? '',
    website: partner?.website ?? '',
    qsRankings: (partner?.qsRankings ?? []).map((q) => ({ edition: String(q.edition), rank: q.rank ? String(q.rank) : '', band: q.band ?? '' })),
    hasMou: partner?.mou?.hasMou ?? false,
    mouReference: partner?.mou?.reference ?? '',
    notes: partner?.notes ?? '',
    isActive: partner?.isActive ?? true,
  });
  const [matches, setMatches] = useState<Array<{ _id: string; name: string }>>([]);
  const [rorQuery, setRorQuery] = useState('');
  const [rorResults, setRorResults] = useState<RorResult[] | null>(null);
  const [rorBusy, setRorBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  // Warn about possible duplicates while a new partner's name is typed
  useEffect(() => {
    if (partner || form.name.trim().length < 3) {
      setMatches([]);
      return;
    }
    const t = setTimeout(() => {
      foundationsService.partnerMatches(form.name).then(setMatches).catch(() => setMatches([]));
    }, 350);
    return () => clearTimeout(t);
  }, [form.name, partner]);

  const applyRor = (r: RorResult) => {
    setForm({
      ...form,
      name: r.name,
      aliases: [...new Set([...form.aliases.split('\n').map((x) => x.trim()).filter(Boolean), ...r.aliases])].join('\n'),
      country: r.country || form.country,
      city: r.city || form.city,
      state: r.state || form.state,
      website: r.website || form.website,
      rorId: r.rorId,
    });
    setRorResults(null);
  };

  const rankingErrors = form.qsRankings.some((q) => !q.edition || (!q.rank && !q.band) || (q.band && !/^\d{1,4}(-\d{1,4}|\+)$/.test(q.band)));
  const valid = form.name.trim().length >= 2 && form.country && !rankingErrors;

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        aliases: form.aliases.split('\n').map((x) => x.trim()).filter(Boolean),
        type: form.type,
        country: form.country,
        city: form.city.trim() || undefined,
        state: form.state.trim() || undefined,
        rorId: form.rorId.trim() || '',
        website: form.website.trim() || '',
        qsRankings: form.qsRankings.map((q) => ({ edition: Number(q.edition), rank: q.rank ? Number(q.rank) : undefined, band: q.band || undefined })),
        mou: { hasMou: form.hasMou, reference: form.mouReference.trim() || undefined },
        notes: form.notes.trim() || undefined,
        isActive: form.isActive,
      };
      if (partner) await foundationsService.updatePartner(partner._id, body as Partial<PartnerInstitution>);
      else await foundationsService.createPartner(body as Partial<PartnerInstitution>);
      addToast('Partner institution saved.', 'success');
      onSaved();
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={partner ? `Edit ${partner.name}` : 'Add a partner institution'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!valid} loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="border rounded p-2 mb-3 bg-light">
        <label className="form-label small fw-semibold mb-1" htmlFor="ror-q">
          Fill in from the Research Organization Registry (ror.org)
        </label>
        <div className="d-flex gap-2">
          <input id="ror-q" className="form-control form-control-sm" placeholder="e.g. IIT Madras" value={rorQuery} onChange={(e) => setRorQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
          <Button
            size="sm"
            variant="outline"
            loading={rorBusy}
            disabled={rorQuery.trim().length < 3}
            onClick={async () => {
              setRorBusy(true);
              try {
                setRorResults(await foundationsService.rorSearch(rorQuery));
              } catch (e) {
                addToast(errorText(e), 'error');
              } finally {
                setRorBusy(false);
              }
            }}
          >
            Search
          </Button>
        </div>
        {rorResults && (
          <div className="list-group mt-2" style={{ maxHeight: 180, overflowY: 'auto' }}>
            {rorResults.length === 0 && <div className="small text-muted p-2">No matches in ROR.</div>}
            {rorResults.map((r) => (
              <button key={r.rorId} type="button" className="list-group-item list-group-item-action small" onClick={() => applyRor(r)}>
                <strong>{r.name}</strong> <span className="text-muted">{[r.city, countryName(r.country)].filter(Boolean).join(', ')} · {r.rorId}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <Field label="Standard name" htmlFor="pt-name" required>
        <input id="pt-name" className="form-control" maxLength={200} value={form.name} onChange={set('name')} />
        {matches.length > 0 && (
          <div className="alert alert-warning small py-1 px-2 mt-1 mb-0">
            Already in the list: {matches.map((m) => m.name).join('; ')}. Add this name as an alias there instead of creating a duplicate.
          </div>
        )}
      </Field>
      <Field label="Other names and abbreviations" htmlFor="pt-aliases" hint="One per line, e.g. IIT Madras, IITM. Used to find the same partner under any name.">
        <textarea id="pt-aliases" className="form-control" rows={3} value={form.aliases} onChange={set('aliases')} />
      </Field>
      <div className="row g-3">
        <div className="col-sm-6">
          <Field label="Type" htmlFor="pt-type" required>
            <select id="pt-type" className="form-select" value={form.type} onChange={set('type')}>
              {PARTNER_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PARTNER_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-sm-6">
          <Field label="Country" htmlFor="pt-country" required>
            <select id="pt-country" className="form-select" value={form.country} onChange={set('country')}>
              {countriesList.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="col-sm-6">
          <Field label="City" htmlFor="pt-city">
            <input id="pt-city" className="form-control" maxLength={100} value={form.city} onChange={set('city')} />
          </Field>
        </div>
        <div className="col-sm-6">
          <Field label="State / region" htmlFor="pt-state">
            <input id="pt-state" className="form-control" maxLength={100} value={form.state} onChange={set('state')} />
          </Field>
        </div>
        <div className="col-sm-6">
          <Field label="ROR ID" htmlFor="pt-ror" hint="Optional, e.g. 03v0r5n49">
            <input id="pt-ror" className="form-control font-monospace" maxLength={60} value={form.rorId} onChange={set('rorId')} />
          </Field>
        </div>
        <div className="col-sm-6">
          <Field label="Website" htmlFor="pt-web">
            <input id="pt-web" type="url" className="form-control" maxLength={300} value={form.website} onChange={set('website')} placeholder="https://" />
          </Field>
        </div>
      </div>

      <Field label="QS World University Rankings" hint="Keep every edition you know; the latest decides the Top 50/100/200/500/1000 group. Enter the exact rank, or the band when only a band is published (e.g. 601-650, 1401+).">
        {form.qsRankings.map((q, i) => (
          <div className="d-flex gap-2 mb-2 align-items-center" key={i}>
            <input aria-label="Edition year" type="number" className="form-control form-control-sm" style={{ width: 110 }} placeholder="Edition" value={q.edition} onChange={(e) => setForm({ ...form, qsRankings: form.qsRankings.map((x, j) => (j === i ? { ...x, edition: e.target.value } : x)) })} />
            <input aria-label="Rank" type="number" className="form-control form-control-sm" style={{ width: 100 }} placeholder="Rank" value={q.rank} onChange={(e) => setForm({ ...form, qsRankings: form.qsRankings.map((x, j) => (j === i ? { ...x, rank: e.target.value, band: e.target.value ? '' : x.band } : x)) })} />
            <span className="small text-muted">or</span>
            <input aria-label="Band" className="form-control form-control-sm" style={{ width: 120 }} placeholder="Band" value={q.band} disabled={!!q.rank} onChange={(e) => setForm({ ...form, qsRankings: form.qsRankings.map((x, j) => (j === i ? { ...x, band: e.target.value } : x)) })} />
            <Button size="sm" variant="ghost" aria-label="Remove edition" onClick={() => setForm({ ...form, qsRankings: form.qsRankings.filter((_, j) => j !== i) })}>
              <i className="bi bi-x-lg" />
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => setForm({ ...form, qsRankings: [...form.qsRankings, { edition: String(new Date().getFullYear()), rank: '', band: '' }] })}>
          Add an edition
        </Button>
      </Field>

      <div className="form-check mb-2">
        <input id="pt-mou" className="form-check-input" type="checkbox" checked={form.hasMou} onChange={(e) => setForm({ ...form, hasMou: e.target.checked })} />
        <label className="form-check-label" htmlFor="pt-mou">
          We have an MoU with this institution
        </label>
      </div>
      {form.hasMou && (
        <Field label="MoU reference" htmlFor="pt-mouref">
          <input id="pt-mouref" className="form-control" maxLength={200} value={form.mouReference} onChange={set('mouReference')} />
        </Field>
      )}
      <Field label="Notes" htmlFor="pt-notes">
        <textarea id="pt-notes" className="form-control" rows={2} maxLength={1000} value={form.notes} onChange={set('notes')} />
      </Field>
      {partner && (
        <div className="form-check">
          <input id="pt-active" className="form-check-input" type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
          <label className="form-check-label" htmlFor="pt-active">
            Active (inactive partners stay in old records but are not offered for new ones)
          </label>
        </div>
      )}
    </Modal>
  );
};
