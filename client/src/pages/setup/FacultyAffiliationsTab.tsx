import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Modal, useToast } from '../../components';
import { facultyService } from '../../services/faculty.service';
import { foundationsService, listDepartments, listPrograms, type DeptRef, type FacultyCategory, type ProgramRef } from '../../services/foundations.service';
import { Empty, Field, Section, errorText } from './shared';

interface Row {
  _id: string;
  name: string;
  employeeId: string;
  designation?: string;
  departmentId?: { _id: string; code: string; name: string } | string;
  facultyCategory?: string;
  programmeAffiliations?: Array<{ programId: string; isPrimary: boolean }>;
}

const deptOf = (r: Row) => (typeof r.departmentId === 'object' ? r.departmentId : undefined);

/** Faculty category (regular, visiting …) and the programmes each faculty member serves. */
export const FacultyAffiliationsTab: React.FC<{ role: string }> = ({ role }) => {
  const { addToast } = useToast();
  const canEdit = role === 'ADMIN' || role === 'HOD';
  const [rows, setRows] = useState<Row[]>([]);
  const [categories, setCategories] = useState<FacultyCategory[]>([]);
  const [programs, setPrograms] = useState<ProgramRef[]>([]);
  const [departments, setDepartments] = useState<DeptRef[]>([]);
  const [dept, setDept] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows((await facultyService.getDirectory(dept || undefined)) as unknown as Row[]);
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [dept, addToast]);

  const loadCategories = useCallback(() => foundationsService.facultyCategories().then(setCategories).catch(() => undefined), []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void loadCategories();
    listPrograms().then(setPrograms).catch(() => undefined);
    if (role !== 'HOD') listDepartments().then(setDepartments).catch(() => undefined);
  }, [loadCategories, role]);

  const programById = useMemo(() => new Map(programs.map((p) => [p._id, p])), [programs]);
  const categoryName = (code?: string) => categories.find((c) => c.code === code)?.name ?? code;
  const filtered = rows.filter((r) => !search || `${r.name} ${r.employeeId}`.toLowerCase().includes(search.toLowerCase()));
  const missing = rows.filter((r) => !r.facultyCategory).length;

  return (
    <>
      <Section
        title="Faculty categories and programmes"
        subtitle="Record whether each faculty member is regular, contract, visiting and so on, and which degree programmes they serve. Reports and accreditation mappings filter on these."
        actions={
          <>
            {role !== 'HOD' && (
              <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="">All departments</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.code}
                  </option>
                ))}
              </select>
            )}
            <input className="form-control form-control-sm" style={{ width: 200 }} placeholder="Search faculty" aria-label="Search faculty" value={search} onChange={(e) => setSearch(e.target.value)} />
          </>
        }
      >
        {categories.length === 0 && (
          <div className="alert alert-warning m-3 small d-flex flex-wrap align-items-center gap-2">
            <span>No faculty categories are set up yet.</span>
            {role === 'ADMIN' ? (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    const r = await foundationsService.loadDefaultCategories();
                    addToast(`${r.added} standard categories added. Edit them under Admin › Master lists.`, 'success');
                    void loadCategories();
                  } catch (e) {
                    addToast(errorText(e), 'error');
                  }
                }}
              >
                Add the standard categories
              </Button>
            ) : (
              <span>Ask the Administrator to add them.</span>
            )}
          </div>
        )}
        {!loading && rows.length > 0 && missing > 0 && <div className="small text-muted px-3 pt-3">{missing} of {rows.length} faculty have no category yet.</div>}
        {loading ? (
          <div className="p-4 text-muted small">Loading…</div>
        ) : filtered.length === 0 ? (
          <Empty icon="bi-people" text="No faculty found." />
        ) : (
          <div className="table-responsive p-3">
            <table className="table table-sm table-hover align-middle mb-0">
              <thead>
                <tr className="small text-muted">
                  <th>Faculty</th>
                  <th>Department</th>
                  <th>Category</th>
                  <th>Programmes</th>
                  {canEdit && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r._id}>
                    <td>
                      <div className="fw-semibold">{r.name || <span className="text-muted fst-italic">Name not recorded</span>}</div>
                      <div className="small text-muted">
                        {r.employeeId} · {r.designation}
                      </div>
                    </td>
                    <td className="small">{deptOf(r)?.code}</td>
                    <td className="small">{r.facultyCategory ? categoryName(r.facultyCategory) : <span className="text-muted">Not set</span>}</td>
                    <td className="small">
                      {(r.programmeAffiliations ?? []).length === 0 ? (
                        <span className="text-muted">None</span>
                      ) : (
                        (r.programmeAffiliations ?? []).map((a) => (
                          <span key={a.programId} className={`badge me-1 ${a.isPrimary ? 'text-bg-primary' : 'text-bg-light border'}`} title={a.isPrimary ? 'Primary programme' : undefined}>
                            {programById.get(a.programId)?.code ?? '…'}
                          </span>
                        ))
                      )}
                    </td>
                    {canEdit && (
                      <td className="text-end">
                        <Button size="sm" variant="ghost" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
                          <i className="bi bi-pencil" />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      {editing && (
        <EditModal
          row={editing}
          categories={categories}
          programs={programs}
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

const EditModal: React.FC<{ row: Row; categories: FacultyCategory[]; programs: ProgramRef[]; onClose: () => void; onSaved: () => void }> = ({ row, categories, programs, onClose, onSaved }) => {
  const { addToast } = useToast();
  const [category, setCategory] = useState(row.facultyCategory ?? '');
  const [selected, setSelected] = useState<string[]>((row.programmeAffiliations ?? []).map((a) => a.programId));
  const [primary, setPrimary] = useState((row.programmeAffiliations ?? []).find((a) => a.isPrimary)?.programId ?? '');
  const [saving, setSaving] = useState(false);
  const ownDept = deptOf(row)?._id;
  const sorted = [...programs].sort((a, b) => Number(b.departmentId === ownDept) - Number(a.departmentId === ownDept) || a.code.localeCompare(b.code));

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...selected, id] : selected.filter((x) => x !== id);
    setSelected(next);
    if (!next.includes(primary)) setPrimary(next[0] ?? '');
    else if (on && !primary) setPrimary(id);
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${row.name}: category and programmes`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await foundationsService.saveAffiliations(row._id, {
                  facultyCategory: category || null,
                  programmeAffiliations: selected.map((id) => ({ programId: id, isPrimary: id === primary })),
                });
                addToast('Saved.', 'success');
                onSaved();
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
      <Field label="Faculty category" htmlFor="fa-cat">
        <select id="fa-cat" className="form-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Not set</option>
          {categories.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Programmes" hint="Tick every programme they teach or serve; choose one as primary.">
        {programs.length === 0 ? (
          <div className="small text-muted">No programmes yet. Add them under Admin › Departments › Programs.</div>
        ) : (
          <div className="border rounded" style={{ maxHeight: 260, overflowY: 'auto' }}>
            {sorted.map((p) => {
              const on = selected.includes(p._id);
              return (
                <div key={p._id} className="d-flex align-items-center justify-content-between px-3 py-2 border-bottom small">
                  <div className="form-check mb-0">
                    <input id={`fa-p-${p._id}`} className="form-check-input" type="checkbox" checked={on} onChange={(e) => toggle(p._id, e.target.checked)} />
                    <label className="form-check-label" htmlFor={`fa-p-${p._id}`}>
                      <strong>{p.code}</strong> {p.name} <span className="text-muted">({p.departmentCode})</span>
                    </label>
                  </div>
                  {on && (
                    <div className="form-check mb-0">
                      <input id={`fa-pr-${p._id}`} className="form-check-input" type="radio" name="fa-primary" checked={primary === p._id} onChange={() => setPrimary(p._id)} />
                      <label className="form-check-label" htmlFor={`fa-pr-${p._id}`}>
                        Primary
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Field>
    </Modal>
  );
};
