import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Modal, Pagination, useToast } from '../../components';
import { foundationsService, listDepartments, listPrograms, type DeptRef, type ProgramRef, type Student, type StudentImportResult, type StudentStatus } from '../../services/foundations.service';
import { Empty, Field, Section, errorText } from './shared';

const STATUS_VARIANT: Record<StudentStatus, 'success' | 'neutral' | 'warning'> = { ACTIVE: 'success', GRADUATED: 'neutral', LEFT: 'warning' };

/**
 * Minimal student list used to link students to publications, patents and projects.
 * Deliberately not a student ERP: register number, name, programme, batch and status only.
 */
export const StudentsTab: React.FC<{ role: string; departmentId?: string }> = ({ role, departmentId }) => {
  const { addToast } = useToast();
  const canEdit = role === 'ADMIN' || role === 'HOD';
  const [rows, setRows] = useState<Student[]>([]);
  const [batches, setBatches] = useState<string[]>([]);
  const [programs, setPrograms] = useState<ProgramRef[]>([]);
  const [departments, setDepartments] = useState<DeptRef[]>([]);
  const [filters, setFilters] = useState({ search: '', departmentId: '', programId: '', batch: '', status: '' as '' | StudentStatus });
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Student | 'new' | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await foundationsService.students({ ...filters, status: filters.status || undefined, page, limit: 25 });
      setRows(res.data);
      setBatches(res.batches);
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
  useEffect(() => {
    listPrograms().then(setPrograms).catch(() => undefined);
    if (role !== 'HOD') listDepartments().then(setDepartments).catch(() => undefined);
  }, [role]);

  const myPrograms = role === 'HOD' ? programs.filter((p) => p.departmentId === departmentId) : programs;
  const setF = (k: keyof typeof filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setPage(1);
    setFilters({ ...filters, [k]: e.target.value });
  };

  return (
    <>
      <Section
        title="Students"
        subtitle="Only what is needed to link students to research outputs and projects: register number, name, programme, batch and status. No marks, fees or contact history."
        actions={
          canEdit && (
            <>
              <Button size="sm" variant="outline" icon={<i className="bi bi-file-earmark-spreadsheet" />} onClick={() => setImportOpen(true)}>
                Import from Excel
              </Button>
              <Button size="sm" icon={<i className="bi bi-plus-lg" />} onClick={() => setEditing('new')} disabled={myPrograms.length === 0}>
                Add student
              </Button>
            </>
          )
        }
      >
        <div className="d-flex flex-wrap gap-2 px-3 pt-3">
          <input className="form-control form-control-sm" style={{ width: 220 }} placeholder="Name or register number" aria-label="Search students" value={filters.search} onChange={setF('search')} />
          {role !== 'HOD' && (
            <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Department" value={filters.departmentId} onChange={setF('departmentId')}>
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.code}
                </option>
              ))}
            </select>
          )}
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Programme" value={filters.programId} onChange={setF('programId')}>
            <option value="">All programmes</option>
            {myPrograms
              .filter((p) => !filters.departmentId || p.departmentId === filters.departmentId)
              .map((p) => (
                <option key={p._id} value={p._id}>
                  {p.code}
                </option>
              ))}
          </select>
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Batch" value={filters.batch} onChange={setF('batch')}>
            <option value="">All batches</option>
            {batches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="Status" value={filters.status} onChange={setF('status')}>
            <option value="">Any status</option>
            <option value="ACTIVE">Active</option>
            <option value="GRADUATED">Graduated</option>
            <option value="LEFT">Left</option>
          </select>
          <span className="small text-muted align-self-center">{total} student(s)</span>
        </div>
        {canEdit && myPrograms.length === 0 && !loading && <div className="alert alert-warning m-3 mb-0 small">Add degree programmes first (Admin › Departments › Programs) — every student belongs to one.</div>}
        {loading ? (
          <div className="p-4 text-muted small">Loading…</div>
        ) : rows.length === 0 ? (
          <Empty icon="bi-mortarboard" text="No students match." />
        ) : (
          <div className="table-responsive p-3">
            <table className="table table-sm table-hover align-middle mb-0">
              <thead>
                <tr className="small text-muted">
                  <th>Register no.</th>
                  <th>Name</th>
                  <th>Programme</th>
                  <th>Batch</th>
                  <th>Section</th>
                  <th>Status</th>
                  {canEdit && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s._id}>
                    <td className="fw-semibold font-monospace small">{s.registerNumber}</td>
                    <td>{s.name}</td>
                    <td className="small">
                      {s.programCode} <span className="text-muted">{typeof s.departmentId === 'object' ? s.departmentId.code : ''}</span>
                    </td>
                    <td className="small">{s.batch}</td>
                    <td className="small">{s.section ?? '—'}</td>
                    <td>
                      <Badge variant={STATUS_VARIANT[s.status]}>{s.status.charAt(0) + s.status.slice(1).toLowerCase()}</Badge>
                    </td>
                    {canEdit && (
                      <td className="text-end text-nowrap">
                        <Button size="sm" variant="ghost" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)}>
                          <i className="bi bi-pencil" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Remove ${s.name}`}
                          onClick={async () => {
                            if (!window.confirm(`Remove ${s.registerNumber} ${s.name}? Use status "Left" instead if they were real and have left.`)) return;
                            try {
                              await foundationsService.deleteStudent(s._id);
                              addToast('Student removed.', 'success');
                              void load();
                            } catch (e) {
                              addToast(errorText(e), 'error');
                            }
                          }}
                        >
                          <i className="bi bi-trash text-danger" />
                        </Button>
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
        <StudentModal
          student={editing === 'new' ? null : editing}
          programs={myPrograms}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      {importOpen && (
        <ImportModal
          onClose={() => setImportOpen(false)}
          onImported={() => {
            setImportOpen(false);
            void load();
          }}
        />
      )}
    </>
  );
};

const StudentModal: React.FC<{ student: Student | null; programs: ProgramRef[]; onClose: () => void; onSaved: () => void }> = ({ student, programs, onClose, onSaved }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState({
    registerNumber: student?.registerNumber ?? '',
    name: student?.name ?? '',
    programId: student?.programId ?? programs[0]?._id ?? '',
    batch: student?.batch ?? '',
    section: student?.section ?? '',
    email: student?.email ?? '',
    status: student?.status ?? ('ACTIVE' as StudentStatus),
  });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  const batchOk = /^\d{4}-\d{4}$/.test(form.batch) && Number(form.batch.slice(5)) > Number(form.batch.slice(0, 4));
  const valid = form.registerNumber.trim().length >= 2 && form.name.trim().length >= 2 && form.programId && batchOk;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={student ? `Edit ${student.registerNumber}` : 'Add a student'}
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
                const body = { ...form, registerNumber: form.registerNumber.trim(), name: form.name.trim(), section: form.section.trim(), email: form.email.trim() };
                if (student) await foundationsService.updateStudent(student._id, body);
                else await foundationsService.createStudent(body);
                addToast('Student saved.', 'success');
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
      <div className="row g-3">
        <div className="col-sm-5">
          <Field label="Register number" htmlFor="st-reg" required>
            <input id="st-reg" className="form-control text-uppercase" maxLength={40} value={form.registerNumber} onChange={set('registerNumber')} />
          </Field>
        </div>
        <div className="col-sm-7">
          <Field label="Name" htmlFor="st-name" required>
            <input id="st-name" className="form-control" maxLength={120} value={form.name} onChange={set('name')} />
          </Field>
        </div>
      </div>
      <Field label="Programme" htmlFor="st-prog" required>
        <select id="st-prog" className="form-select" value={form.programId} onChange={set('programId')}>
          {programs.map((p) => (
            <option key={p._id} value={p._id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="row g-3">
        <div className="col-sm-4">
          <Field label="Batch" htmlFor="st-batch" hint="e.g. 2022-2026" required>
            <input id="st-batch" className={`form-control ${form.batch && !batchOk ? 'is-invalid' : ''}`} placeholder="2022-2026" value={form.batch} onChange={set('batch')} />
          </Field>
        </div>
        <div className="col-sm-3">
          <Field label="Section" htmlFor="st-sec">
            <input id="st-sec" className="form-control text-uppercase" maxLength={10} value={form.section} onChange={set('section')} />
          </Field>
        </div>
        <div className="col-sm-5">
          <Field label="Status" htmlFor="st-status">
            <select id="st-status" className="form-select" value={form.status} onChange={set('status')}>
              <option value="ACTIVE">Active</option>
              <option value="GRADUATED">Graduated</option>
              <option value="LEFT">Left</option>
            </select>
          </Field>
        </div>
      </div>
      <Field label="Institutional email" htmlFor="st-email" hint="Optional.">
        <input id="st-email" type="email" className="form-control" maxLength={160} value={form.email} onChange={set('email')} />
      </Field>
    </Modal>
  );
};

const ACTION_VARIANT = { CREATE: 'success', UPDATE: 'info', SKIP: 'neutral', ERROR: 'danger' } as const;

const ImportModal: React.FC<{ onClose: () => void; onImported: () => void }> = ({ onClose, onImported }) => {
  const { addToast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<'CREATE_ONLY' | 'UPSERT'>('CREATE_ONLY');
  const [preview, setPreview] = useState<StudentImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (commit: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await foundationsService.importStudents(file, mode, commit);
      if (commit) {
        addToast(`Imported: ${r.summary.create} added, ${r.summary.update} updated${r.summary.error ? `, ${r.summary.error} row(s) not imported` : ''}.`, r.summary.error ? 'warning' : 'success');
        onImported();
      } else setPreview(r);
    } catch (e) {
      addToast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      const blob = await foundationsService.studentTemplate();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'student-import-template.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      addToast(errorText(e), 'error');
    }
  };

  const writable = preview ? preview.summary.create + preview.summary.update : 0;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Import students from Excel"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {preview ? (
            <Button onClick={() => run(true)} loading={busy} disabled={writable === 0}>
              Import {writable} row(s)
            </Button>
          ) : (
            <Button onClick={() => run(false)} loading={busy} disabled={!file}>
              Check file
            </Button>
          )}
        </>
      }
    >
      <ol className="small ps-3">
        <li>
          <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={downloadTemplate}>
            Download the template
          </button>{' '}
          and fill one student per row.
        </li>
        <li>Choose the file and check it. Nothing is saved until you press Import.</li>
      </ol>
      <Field label="File (.xlsx or .csv)" htmlFor="imp-file">
        <input
          id="imp-file"
          type="file"
          accept=".xlsx,.csv"
          className="form-control"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setPreview(null);
          }}
        />
      </Field>
      <Field label="Students already in the list">
        {(['CREATE_ONLY', 'UPSERT'] as const).map((m) => (
          <div className="form-check" key={m}>
            <input
              id={`imp-${m}`}
              className="form-check-input"
              type="radio"
              checked={mode === m}
              onChange={() => {
                setMode(m);
                setPreview(null);
              }}
            />
            <label className="form-check-label" htmlFor={`imp-${m}`}>
              {m === 'CREATE_ONLY' ? 'Leave them unchanged (add new students only)' : 'Update them from the file'}
            </label>
          </div>
        ))}
      </Field>
      {preview && (
        <>
          <div className="d-flex flex-wrap gap-2 mb-2 small">
            <Badge variant="success">{preview.summary.create} new</Badge>
            <Badge variant="info">{preview.summary.update} to update</Badge>
            <Badge variant="neutral">{preview.summary.skip} unchanged</Badge>
            <Badge variant="danger">{preview.summary.error} with problems</Badge>
          </div>
          <div className="table-responsive border rounded" style={{ maxHeight: 280, overflowY: 'auto' }}>
            <table className="table table-sm mb-0 small">
              <thead className="sticky-top bg-white">
                <tr>
                  <th>Row</th>
                  <th>Register no.</th>
                  <th>Name</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td className="font-monospace">{r.registerNumber}</td>
                    <td>{r.name}</td>
                    <td>
                      <Badge variant={ACTION_VARIANT[r.action]}>{r.action === 'CREATE' ? 'New' : r.action === 'UPDATE' ? 'Update' : r.action === 'SKIP' ? 'Unchanged' : 'Problem'}</Badge>
                      {r.errors.length > 0 && <div className="text-danger">{r.errors.join(' ')}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
};
