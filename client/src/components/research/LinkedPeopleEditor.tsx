import React from 'react';
import { KIND_LABELS, refId, type AuthorKind } from '../../services/research.service';
import type { LinkedPersonRecord } from '../../types/ipr';
import { PersonPicker, type PickedPerson } from './PersonPicker';

export interface PersonRow {
  key: string;
  kind: AuthorKind;
  person: PickedPerson | null;
  name: string;
  affiliation: string;
}

let seq = 0;
export const newPersonRow = (p: Partial<PersonRow> = {}): PersonRow => ({ key: `p${++seq}`, kind: 'EXTERNAL', person: null, name: '', affiliation: '', ...p });

/** Rows for an existing record: its linked people, or its plain names as external people. */
export function rowsFrom(links: LinkedPersonRecord[] | undefined, names: string[] | undefined): PersonRow[] {
  if (links && links.length > 0)
    return [...links]
      .sort((a, b) => a.order - b.order)
      .map((l) =>
        newPersonRow({
          kind: l.kind,
          name: l.name,
          affiliation: l.affiliation ?? '',
          person:
            l.kind === 'FACULTY' && refId(l.facultyId)
              ? { id: refId(l.facultyId)!, name: l.name, detail: typeof l.facultyId === 'object' ? l.facultyId?.employeeId : undefined }
              : l.kind === 'STUDENT' && l.studentId
                ? { id: l.studentId, name: l.name, detail: [l.registerNumber, l.programCode].filter(Boolean).join(' · ') }
                : null,
        })
      );
  return (names ?? []).map((n) => newPersonRow({ name: n }));
}

/** The request body for the rows, or an error message. */
export function rowsToLinks(rows: PersonRow[], word: string): { links: Array<Record<string, string | undefined>> } | { error: string } {
  if (rows.length === 0) return { error: `Add at least one ${word}.` };
  for (const [i, r] of rows.entries()) {
    if (r.kind !== 'EXTERNAL' && !r.person) return { error: `${word[0].toUpperCase()}${word.slice(1)} ${i + 1}: choose the ${r.kind === 'FACULTY' ? 'faculty member' : 'student'}, or change them to External.` };
    if (r.kind === 'EXTERNAL' && !r.name.trim()) return { error: `${word[0].toUpperCase()}${word.slice(1)} ${i + 1}: enter a name.` };
  }
  return {
    links: rows.map((r) => ({
      kind: r.kind,
      ...(r.kind === 'FACULTY' ? { facultyId: r.person!.id } : r.kind === 'STUDENT' ? { studentId: r.person!.id } : { name: r.name.trim() }),
      affiliation: r.kind === 'EXTERNAL' ? r.affiliation.trim() || undefined : undefined,
    })),
  };
}

/**
 * Inventors of a patent or contributors to a copyright, each linked to our faculty, our students,
 * or entered as an external person — so joint, faculty-only and student-only work can be reported.
 */
export const LinkedPeopleEditor: React.FC<{
  label: string;
  word: string;
  rows: PersonRow[];
  onChange: (rows: PersonRow[]) => void;
  supervised?: boolean;
  /** Leave out where there is no supervised-student case (e.g. a prototype team) */
  onSupervisedChange?: (v: boolean) => void;
}> = ({ label, word, rows, onChange, supervised, onSupervisedChange }) => {
  const set = (key: string, patch: Partial<PersonRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div className="border rounded p-2">
      <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
        <span className="small fw-semibold">
          {label} <span className="text-danger">*</span>
        </span>
        {onSupervisedChange && (
          <div className="form-check form-switch mb-0">
            <input id={`sup-${word}`} type="checkbox" className="form-check-input" checked={!!supervised} onChange={(e) => onSupervisedChange(e.target.checked)} />
            <label className="form-check-label small" htmlFor={`sup-${word}`}>
              I supervised this; students are the {word}s
            </label>
          </div>
        )}
      </div>
      {rows.map((r, i) => (
        <div key={r.key} className="row g-2 mb-2 align-items-start">
          <div className="col-auto pt-1 small fw-bold" style={{ width: 24 }}>
            {i + 1}
          </div>
          <div className="col-sm-3">
            <select className="form-select form-select-sm" value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value as AuthorKind, person: null })} aria-label={`${word} ${i + 1} type`}>
              {(Object.keys(KIND_LABELS) as AuthorKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="col">
            {r.kind === 'EXTERNAL' ? (
              <div className="d-flex gap-2">
                <input className="form-control form-control-sm" value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} placeholder="Name" aria-label={`${word} ${i + 1} name`} />
                <input className="form-control form-control-sm" value={r.affiliation} onChange={(e) => set(r.key, { affiliation: e.target.value })} placeholder="Organisation (optional)" aria-label={`${word} ${i + 1} organisation`} />
              </div>
            ) : (
              <PersonPicker kind={r.kind} value={r.person} onChange={(p) => set(r.key, { person: p })} />
            )}
          </div>
          <div className="col-auto">
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => onChange(rows.filter((x) => x.key !== r.key))} disabled={rows.length === 1} aria-label={`Remove ${word} ${i + 1}`}>
              <i className="bi bi-trash" aria-hidden="true" />
            </button>
          </div>
        </div>
      ))}
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => onChange([...rows, newPersonRow()])}>
          <i className="bi bi-plus-lg me-1" aria-hidden="true" />
          Add {word}
        </button>
        <span className="small text-muted">{supervised ? `List the students. You are recorded as supervisor, not as ${word}.` : `Include yourself. Faculty and students are found by name or ID.`}</span>
      </div>
    </div>
  );
};
