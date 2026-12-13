import React, { useEffect, useRef, useState } from 'react';
import { researchService, type AuthorKind } from '../../services/research.service';
import { foundationsService } from '../../services/foundations.service';

export interface PickedPerson {
  id: string;
  name: string;
  detail?: string;
}

/**
 * Type-ahead for one of our faculty members (anywhere in the institution) or one of our students
 * (from the student master). External people are typed in by name instead.
 */
export const PersonPicker: React.FC<{
  kind: Exclude<AuthorKind, 'EXTERNAL'>;
  value?: PickedPerson | null;
  onChange: (p: PickedPerson | null) => void;
  id?: string;
  disabled?: boolean;
}> = ({ kind, value, onChange, id, disabled }) => {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<PickedPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (q.trim().length < 2) {
      setRows([]);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const found =
          kind === 'FACULTY'
            ? (await researchService.findFaculty(q)).map((f) => ({ id: f._id, name: f.name, detail: [f.employeeId, f.departmentCode, f.designation].filter(Boolean).join(' · ') }))
            : (await foundationsService.lookupStudents(q)).map((s) => ({ id: s._id, name: s.name, detail: [s.registerNumber, s.programCode, s.batch].filter(Boolean).join(' · ') }));
        if (live) setRows(found);
      } catch {
        if (live) setRows([]);
      } finally {
        if (live) setBusy(false);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, kind]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  if (value) {
    return (
      <div className="d-flex align-items-center gap-2 border rounded px-2 py-1 bg-body-tertiary" style={{ minHeight: 31 }}>
        <div className="flex-grow-1 small text-truncate">
          <span className="fw-semibold">{value.name}</span>
          {value.detail && <span className="text-muted ms-1">({value.detail})</span>}
        </div>
        {!disabled && (
          <button type="button" className="btn btn-sm btn-link p-0 text-muted" onClick={() => onChange(null)} aria-label={`Change ${value.name}`}>
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="position-relative" ref={box}>
      <input
        id={id}
        className="form-control form-control-sm"
        placeholder={kind === 'FACULTY' ? 'Search faculty by name or ID' : 'Search students by name or register no.'}
        value={q}
        disabled={disabled}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        autoComplete="off"
        role="combobox"
        aria-expanded={open && rows.length > 0}
      />
      {open && q.trim().length >= 2 && (
        <div className="position-absolute start-0 end-0 bg-body border rounded shadow-sm mt-1" style={{ zIndex: 1060, maxHeight: 240, overflowY: 'auto' }} role="listbox">
          {busy && <div className="small text-muted px-2 py-2">Searching…</div>}
          {!busy && rows.length === 0 && (
            <div className="small text-muted px-2 py-2">{kind === 'FACULTY' ? 'No faculty member matches.' : 'No student matches. Students are added under Records setup → Students.'}</div>
          )}
          {rows.map((r) => (
            <button
              key={r.id}
              type="button"
              role="option"
              aria-selected="false"
              className="d-block w-100 text-start btn btn-sm btn-light rounded-0 border-0 px-2 py-1"
              onClick={() => {
                onChange(r);
                setQ('');
                setOpen(false);
              }}
            >
              <div className="small fw-semibold">{r.name}</div>
              {r.detail && <div className="text-muted" style={{ fontSize: '0.75rem' }}>{r.detail}</div>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
