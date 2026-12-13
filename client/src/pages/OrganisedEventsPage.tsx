import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, EmptyState, Modal, PageHeader, useToast } from '../components';
import { PersonPicker, type PickedPerson } from '../components/research/PersonPicker';
import {
  EVENT_STATUS_LABELS,
  EVENT_VERIFICATION_LABELS,
  EXPENSE_HEADS,
  TEAM_ROLES,
  TEAM_ROLE_LABELS,
  eventService,
  type EventRow,
  type EventSummary,
  type ExpenseHead,
  type OrganisedEvent,
  type TeamRole,
} from '../services/professional.service';
import { formatINR } from '../services/funding.service';
import { ACTIVITY_LEVELS, ACTIVITY_LEVEL_LABELS, ACTIVITY_TYPES, ACTIVITY_TYPE_SHORT_LABELS, PARTICIPATION_ROLE_LABELS, type ActivityLevel, type ActivityType } from '../types/activity';
import { useAcademicYears } from '../hooks/useAcademicYears';
import { useAuthStore } from '../stores/authStore';
import { formatErrorMessage } from '../utils/errorHandler';

/**
 * Events the institution organised. One coordinator keeps a shared record of the event (team,
 * resource persons, participants, attendance, money, feedback, reports); once the HOD verifies it,
 * every faculty member who took part gets it on their profile with their role.
 */

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = { DRAFT: 'neutral', SUBMITTED: 'warning', VERIFIED: 'success', RETURNED_FOR_CORRECTION: 'danger', REJECTED: 'danger' };
const EVENT_TYPES = Object.values(ACTIVITY_TYPES).filter((t) => t !== 'INVITED_TALK');
const day = (d?: string) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const dateIn = (d?: string) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const human = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

interface Draft {
  title: string;
  eventType: ActivityType;
  level: ActivityLevel;
  mode: string;
  startDate: string;
  endDate: string;
  hours: string;
  venue: string;
  theme: string;
  description: string;
  approvalRef: string;
  approvedOn: string;
  approvalUrl: string;
  brochureUrl: string;
  team: Array<{ person: PickedPerson | null; role: TeamRole }>;
  speakers: Array<{ kind: 'FACULTY' | 'EXTERNAL'; person: PickedPerson | null; name: string; designation: string; affiliation: string; topic: string; sessionDate: string }>;
  participants: Array<PickedPerson | null>;
  registered: string;
  attended: string;
  internalFaculty: string;
  students: string;
  external: string;
  attendanceUrl: string;
  photoUrls: string;
  sponsorships: Array<{ sponsor: string; amount: string; reference: string }>;
  registrationIncome: string;
  expenditure: Array<{ head: ExpenseHead; amount: string; note: string }>;
  fbResponses: string;
  fbAverage: string;
  fbScaleMax: string;
  fbReportUrl: string;
  finalReportUrl: string;
  outcomes: string;
  eventStatus: 'PLANNED' | 'COMPLETED' | 'CANCELLED';
}

const s = (n?: number) => (n == null ? '' : String(n));
function draftFrom(e: OrganisedEvent | null): Draft {
  return {
    title: e?.title ?? '',
    eventType: e?.eventType ?? 'FDP',
    level: e?.level ?? 'NATIONAL',
    mode: e?.mode ?? 'Offline',
    startDate: dateIn(e?.startDate),
    endDate: dateIn(e?.endDate),
    hours: s(e?.hours),
    venue: e?.venue ?? '',
    theme: e?.theme ?? '',
    description: e?.description ?? '',
    approvalRef: e?.approval?.reference ?? '',
    approvedOn: dateIn(e?.approval?.approvedOn),
    approvalUrl: e?.approval?.documentUrl ?? '',
    brochureUrl: e?.brochureUrl ?? '',
    team: e ? e.organisingTeam.map((t) => ({ person: { id: t.facultyId, name: t.name }, role: t.role })) : [],
    speakers: (e?.resourcePersons ?? []).map((r) => ({ kind: r.kind, person: r.facultyId ? { id: r.facultyId, name: r.name } : null, name: r.kind === 'EXTERNAL' ? r.name : '', designation: r.designation ?? '', affiliation: r.affiliation ?? '', topic: r.topic ?? '', sessionDate: dateIn(r.sessionDate) })),
    participants: (e?.participantFaculty ?? []).map((p) => ({ id: p.facultyId, name: p.name })),
    registered: s(e?.participation?.registered),
    attended: s(e?.participation?.attended),
    internalFaculty: s(e?.participation?.internalFaculty),
    students: s(e?.participation?.students),
    external: s(e?.participation?.external),
    attendanceUrl: e?.attendanceUrl ?? '',
    photoUrls: (e?.photoUrls ?? []).join('\n'),
    sponsorships: (e?.sponsorships ?? []).map((x) => ({ sponsor: x.sponsor, amount: String(x.amount), reference: x.reference ?? '' })),
    registrationIncome: e?.registrationIncome ? String(e.registrationIncome) : '',
    expenditure: (e?.expenditure ?? []).map((x) => ({ head: x.head, amount: String(x.amount), note: x.note ?? '' })),
    fbResponses: s(e?.feedback?.responses),
    fbAverage: s(e?.feedback?.averageScore),
    fbScaleMax: s(e?.feedback?.scaleMax) || '5',
    fbReportUrl: e?.feedback?.reportUrl ?? '',
    finalReportUrl: e?.finalReportUrl ?? '',
    outcomes: e?.outcomes ?? '',
    eventStatus: e?.eventStatus ?? 'PLANNED',
  };
}

function toBody(d: Draft) {
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    title: d.title.trim(),
    eventType: d.eventType,
    level: d.level,
    mode: d.mode,
    startDate: d.startDate,
    endDate: d.endDate,
    hours: num(d.hours) ?? null,
    venue: opt(d.venue),
    theme: opt(d.theme),
    description: opt(d.description),
    approval: { reference: opt(d.approvalRef), approvedOn: opt(d.approvedOn), documentUrl: d.approvalUrl.trim() },
    brochureUrl: d.brochureUrl.trim(),
    organisingTeam: d.team.filter((t) => t.person).map((t) => ({ facultyId: t.person!.id, role: t.role })),
    resourcePersons: d.speakers
      .filter((r) => (r.kind === 'FACULTY' ? r.person : r.name.trim()))
      .map((r) => ({ kind: r.kind, facultyId: r.kind === 'FACULTY' ? r.person!.id : undefined, name: r.kind === 'EXTERNAL' ? r.name.trim() : undefined, designation: opt(r.designation), affiliation: opt(r.affiliation), topic: opt(r.topic), sessionDate: opt(r.sessionDate) })),
    participantFacultyIds: d.participants.filter(Boolean).map((p) => p!.id),
    participation: { registered: num(d.registered), attended: num(d.attended), internalFaculty: num(d.internalFaculty), students: num(d.students), external: num(d.external) },
    attendanceUrl: d.attendanceUrl.trim(),
    photoUrls: d.photoUrls.split(/\s+/).map((x) => x.trim()).filter(Boolean),
    sponsorships: d.sponsorships.filter((x) => x.sponsor.trim()).map((x) => ({ sponsor: x.sponsor.trim(), amount: Number(x.amount || 0), reference: opt(x.reference) })),
    registrationIncome: Number(d.registrationIncome || 0),
    expenditure: d.expenditure.filter((x) => x.amount.trim()).map((x) => ({ head: x.head, amount: Number(x.amount), note: opt(x.note) })),
    feedback: { responses: num(d.fbResponses), averageScore: num(d.fbAverage), scaleMax: d.fbAverage.trim() ? num(d.fbScaleMax) : undefined, reportUrl: d.fbReportUrl.trim() },
    finalReportUrl: d.finalReportUrl.trim(),
    outcomes: opt(d.outcomes),
    eventStatus: d.eventStatus,
  };
}

const Field: React.FC<{ id: string; label: string; required?: boolean; className?: string; children: React.ReactNode }> = ({ id, label, required, className = 'col-md-4', children }) => (
  <div className={className}>
    <label className="form-label mb-1" htmlFor={id}>
      {label} {required && <span className="text-danger">*</span>}
    </label>
    {children}
  </div>
);

const EventEditor: React.FC<{ open: boolean; event: OrganisedEvent | null; onClose: () => void; onSaved: (e: OrganisedEvent) => void }> = ({ open, event, onClose, onSaved }) => {
  const [d, setD] = useState<Draft>(() => draftFrom(event));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => {
    if (open) {
      setD(draftFrom(event));
      setError(null);
    }
  }, [open, event]);
  const up = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const inp = (k: keyof Draft, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input id={`ev-${k}`} className="form-control form-control-sm" value={d[k] as string} onChange={(e) => up({ [k]: e.target.value } as Partial<Draft>)} {...props} />
  );
  const today = new Date().toISOString().slice(0, 10);
  const spent = d.expenditure.reduce((t, x) => t + Number(x.amount || 0), 0);
  const income = d.sponsorships.reduce((t, x) => t + Number(x.amount || 0), 0) + Number(d.registrationIncome || 0);
  const split = [d.internalFaculty, d.students, d.external];
  const splitSum = split.every((x) => x.trim()) ? split.reduce((t, x) => t + Number(x), 0) : null;

  const save = async () => {
    setError(null);
    if (!d.title.trim() || !d.startDate || !d.endDate) return setError('Give the title and the dates.');
    setSaving(true);
    try {
      const saved = event ? await eventService.update(event._id, toBody(d)) : await eventService.create(toBody(d));
      toast.addToast('Event saved', 'success');
      onSaved(saved);
    } catch (e) {
      setError(formatErrorMessage(e, 'The event could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={event ? 'Edit organised event' : 'Record an organised event'}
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
        {event?.verificationStatus === 'RETURNED_FOR_CORRECTION' && event.reviewRemarks && (
          <div className="alert alert-warning py-2 mb-0">
            <strong>Reviewer:</strong> {event.reviewRemarks}
          </div>
        )}
        <section>
          <h6 className="mb-2">Event</h6>
          <div className="row g-2">
            <Field id="ev-title" label="Title" required className="col-md-8">
              {inp('title', { maxLength: 300 })}
            </Field>
            <Field id="ev-eventType" label="Type">
              <select id="ev-eventType" className="form-select form-select-sm" value={d.eventType} onChange={(e) => up({ eventType: e.target.value as ActivityType })}>
                {EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {ACTIVITY_TYPE_SHORT_LABELS[t]}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="ev-level" label="Level" className="col-md-3 col-6">
              <select id="ev-level" className="form-select form-select-sm" value={d.level} onChange={(e) => up({ level: e.target.value as ActivityLevel })}>
                {ACTIVITY_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {ACTIVITY_LEVEL_LABELS[l]}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="ev-mode" label="Mode" className="col-md-3 col-6">
              <select id="ev-mode" className="form-select form-select-sm" value={d.mode} onChange={(e) => up({ mode: e.target.value })}>
                {['Offline', 'Online', 'Hybrid'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field id="ev-startDate" label="From" required className="col-md-2 col-6">
              {inp('startDate', { type: 'date' })}
            </Field>
            <Field id="ev-endDate" label="To" required className="col-md-2 col-6">
              {inp('endDate', { type: 'date', min: d.startDate })}
            </Field>
            <Field id="ev-hours" label="Contact hours" className="col-md-2 col-6">
              {inp('hours', { type: 'number', min: 0 })}
            </Field>
            <Field id="ev-venue" label="Venue" className="col-md-6">
              {inp('venue')}
            </Field>
            <Field id="ev-theme" label="Theme" className="col-md-6">
              {inp('theme')}
            </Field>
            <div className="col-12">
              <label className="form-label mb-1" htmlFor="ev-desc">About the event</label>
              <textarea id="ev-desc" className="form-control form-control-sm" rows={2} value={d.description} onChange={(e) => up({ description: e.target.value })} maxLength={4000} />
            </div>
          </div>
        </section>

        <section>
          <h6 className="mb-2">Approval and brochure</h6>
          <div className="row g-2">
            <Field id="ev-approvalRef" label="Approval / office order no." className="col-md-3">
              {inp('approvalRef')}
            </Field>
            <Field id="ev-approvedOn" label="Approved on" className="col-md-3">
              {inp('approvedOn', { type: 'date', max: today })}
            </Field>
            <Field id="ev-approvalUrl" label="Approval document (link)" className="col-md-3">
              {inp('approvalUrl', { placeholder: 'https://…' })}
            </Field>
            <Field id="ev-brochureUrl" label="Brochure (link)" className="col-md-3">
              {inp('brochureUrl', { placeholder: 'https://…' })}
            </Field>
          </div>
        </section>

        <section>
          <h6 className="mb-1">Organising team</h6>
          <p className="text-muted mb-2">You are added as coordinator. Co-coordinators can edit and submit this record too.</p>
          {d.team.map((t, i) => (
            <div key={i} className="d-flex gap-2 align-items-center mb-1">
              <div className="flex-grow-1">
                <PersonPicker kind="FACULTY" id={`ev-team-${i}`} value={t.person} onChange={(p) => up({ team: d.team.map((x, j) => (j === i ? { ...x, person: p } : x)) })} />
              </div>
              <select aria-label="Team role" className="form-select form-select-sm w-auto" value={t.role} onChange={(e) => up({ team: d.team.map((x, j) => (j === i ? { ...x, role: e.target.value as TeamRole } : x)) })}>
                {TEAM_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {TEAM_ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-sm btn-link text-danger" aria-label="Remove team member" onClick={() => up({ team: d.team.filter((_, j) => j !== i) })}>
                <i className="bi bi-x-lg" aria-hidden />
              </button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => up({ team: [...d.team, { person: null, role: 'MEMBER' }] })}>
            <i className="bi bi-plus" aria-hidden /> Add team member
          </Button>
        </section>

        <section>
          <h6 className="mb-2">Resource persons</h6>
          {d.speakers.map((r, i) => {
            const set = (patch: Partial<Draft['speakers'][number]>) => up({ speakers: d.speakers.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <div key={i} className="row g-2 align-items-end mb-2 border-bottom pb-2">
                <div className="col-md-2">
                  <select aria-label="Internal or external" className="form-select form-select-sm" value={r.kind} onChange={(e) => set({ kind: e.target.value as 'FACULTY' | 'EXTERNAL' })}>
                    <option value="FACULTY">Our faculty</option>
                    <option value="EXTERNAL">External</option>
                  </select>
                </div>
                <div className="col-md-4">
                  {r.kind === 'FACULTY' ? (
                    <PersonPicker kind="FACULTY" id={`ev-rp-${i}`} value={r.person} onChange={(p) => set({ person: p })} />
                  ) : (
                    <input aria-label="Name" placeholder="Name" className="form-control form-control-sm" value={r.name} onChange={(e) => set({ name: e.target.value })} />
                  )}
                </div>
                <div className="col-md-3">
                  <input aria-label="Designation and affiliation" placeholder="Designation, institution" className="form-control form-control-sm" value={[r.designation, r.affiliation].filter(Boolean).join(', ')} onChange={(e) => {
                    const [des, ...rest] = e.target.value.split(',');
                    set({ designation: des?.trim() ?? '', affiliation: rest.join(',').trim() });
                  }} />
                </div>
                <div className="col-md-2">
                  <input aria-label="Topic" placeholder="Topic" className="form-control form-control-sm" value={r.topic} onChange={(e) => set({ topic: e.target.value })} />
                </div>
                <div className="col-md-1">
                  <button type="button" className="btn btn-sm btn-link text-danger" aria-label="Remove resource person" onClick={() => up({ speakers: d.speakers.filter((_, j) => j !== i) })}>
                    <i className="bi bi-x-lg" aria-hidden />
                  </button>
                </div>
              </div>
            );
          })}
          <Button size="sm" variant="secondary" onClick={() => up({ speakers: [...d.speakers, { kind: 'EXTERNAL', person: null, name: '', designation: '', affiliation: '', topic: '', sessionDate: '' }] })}>
            <i className="bi bi-plus" aria-hidden /> Add resource person
          </Button>
        </section>

        <section>
          <h6 className="mb-1">Participation</h6>
          <div className="row g-2">
            {(['registered', 'attended', 'internalFaculty', 'students', 'external'] as const).map((k) => (
              <Field key={k} id={`ev-${k}`} label={{ registered: 'Registered', attended: 'Attended', internalFaculty: 'Our faculty', students: 'Students', external: 'External' }[k]} className="col-md-2 col-4">
                {inp(k, { type: 'number', min: 0 })}
              </Field>
            ))}
            <Field id="ev-attendanceUrl" label="Attendance sheet (link)" className="col-md-2 col-8">
              {inp('attendanceUrl', { placeholder: 'https://…' })}
            </Field>
          </div>
          {splitSum != null && d.attended.trim() && splitSum !== Number(d.attended) && <p className="text-danger mb-0 mt-1">Faculty, students and external add up to {splitSum}, not {d.attended}.</p>}
          <p className="text-muted mt-2 mb-1">Our faculty who attended as participants (they get the event on their profile as attended):</p>
          {d.participants.map((p, i) => (
            <div key={i} className="d-flex gap-2 align-items-center mb-1">
              <div className="flex-grow-1">
                <PersonPicker kind="FACULTY" id={`ev-part-${i}`} value={p} onChange={(x) => up({ participants: d.participants.map((y, j) => (j === i ? x : y)) })} />
              </div>
              <button type="button" className="btn btn-sm btn-link text-danger" aria-label="Remove participant" onClick={() => up({ participants: d.participants.filter((_, j) => j !== i) })}>
                <i className="bi bi-x-lg" aria-hidden />
              </button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => up({ participants: [...d.participants, null] })}>
            <i className="bi bi-plus" aria-hidden /> Add faculty participant
          </Button>
        </section>

        <section>
          <h6 className="mb-1">Money (this event only)</h6>
          <div className="row g-3">
            <div className="col-md-6">
              <strong className="d-block mb-1">Sponsorship</strong>
              {d.sponsorships.map((x, i) => (
                <div key={i} className="d-flex gap-1 mb-1">
                  <input aria-label="Sponsor" placeholder="Sponsor" className="form-control form-control-sm" value={x.sponsor} onChange={(e) => up({ sponsorships: d.sponsorships.map((y, j) => (j === i ? { ...y, sponsor: e.target.value } : y)) })} />
                  <input aria-label="Amount" type="number" min={0} placeholder="₹" className="form-control form-control-sm" style={{ maxWidth: 120 }} value={x.amount} onChange={(e) => up({ sponsorships: d.sponsorships.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)) })} />
                  <button type="button" className="btn btn-sm btn-link text-danger" aria-label="Remove sponsor" onClick={() => up({ sponsorships: d.sponsorships.filter((_, j) => j !== i) })}>
                    <i className="bi bi-x-lg" aria-hidden />
                  </button>
                </div>
              ))}
              <Button size="sm" variant="secondary" onClick={() => up({ sponsorships: [...d.sponsorships, { sponsor: '', amount: '', reference: '' }] })}>
                <i className="bi bi-plus" aria-hidden /> Add sponsor
              </Button>
              <div className="mt-2">
                <label className="form-label mb-1" htmlFor="ev-registrationIncome">Registration fees collected (₹)</label>
                {inp('registrationIncome', { type: 'number', min: 0 })}
              </div>
            </div>
            <div className="col-md-6">
              <strong className="d-block mb-1">Expenditure</strong>
              {d.expenditure.map((x, i) => (
                <div key={i} className="d-flex gap-1 mb-1">
                  <select aria-label="Head" className="form-select form-select-sm" value={x.head} onChange={(e) => up({ expenditure: d.expenditure.map((y, j) => (j === i ? { ...y, head: e.target.value as ExpenseHead } : y)) })}>
                    {EXPENSE_HEADS.map((h) => (
                      <option key={h} value={h}>
                        {human(h)}
                      </option>
                    ))}
                  </select>
                  <input aria-label="Amount" type="number" min={0} placeholder="₹" className="form-control form-control-sm" style={{ maxWidth: 120 }} value={x.amount} onChange={(e) => up({ expenditure: d.expenditure.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)) })} />
                  <button type="button" className="btn btn-sm btn-link text-danger" aria-label="Remove expense" onClick={() => up({ expenditure: d.expenditure.filter((_, j) => j !== i) })}>
                    <i className="bi bi-x-lg" aria-hidden />
                  </button>
                </div>
              ))}
              <Button size="sm" variant="secondary" onClick={() => up({ expenditure: [...d.expenditure, { head: 'OTHER', amount: '', note: '' }] })}>
                <i className="bi bi-plus" aria-hidden /> Add expense
              </Button>
              <p className="mt-2 mb-0">
                Income {formatINR(income)} · spent {formatINR(spent)} · balance <strong>{formatINR(income - spent)}</strong>
              </p>
            </div>
          </div>
        </section>

        <section>
          <h6 className="mb-2">Completion</h6>
          <div className="row g-2">
            <Field id="ev-eventStatus" label="Status" className="col-md-3">
              <select id="ev-eventStatus" className="form-select form-select-sm" value={d.eventStatus} onChange={(e) => up({ eventStatus: e.target.value as Draft['eventStatus'] })}>
                {Object.entries(EVENT_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="ev-fbResponses" label="Feedback responses" className="col-md-2 col-4">
              {inp('fbResponses', { type: 'number', min: 0 })}
            </Field>
            <Field id="ev-fbAverage" label="Average score" className="col-md-2 col-4">
              {inp('fbAverage', { type: 'number', min: 0, step: '0.01' })}
            </Field>
            <Field id="ev-fbScaleMax" label="Out of" className="col-md-1 col-4">
              {inp('fbScaleMax', { type: 'number', min: 1 })}
            </Field>
            <Field id="ev-fbReportUrl" label="Feedback report (link)" className="col-md-4">
              {inp('fbReportUrl', { placeholder: 'https://…' })}
            </Field>
            <Field id="ev-finalReportUrl" label="Final report (link)" required={d.eventStatus === 'COMPLETED'} className="col-md-6">
              {inp('finalReportUrl', { placeholder: 'https://…' })}
            </Field>
            <div className="col-md-6">
              <label className="form-label mb-1" htmlFor="ev-photos">Photographs (one link per line)</label>
              <textarea id="ev-photos" className="form-control form-control-sm" rows={2} value={d.photoUrls} onChange={(e) => up({ photoUrls: e.target.value })} />
            </div>
            <div className="col-12">
              <label className="form-label mb-1" htmlFor="ev-outcomes">Outcomes</label>
              <textarea id="ev-outcomes" className="form-control form-control-sm" rows={2} value={d.outcomes} onChange={(e) => up({ outcomes: e.target.value })} maxLength={3000} />
            </div>
          </div>
        </section>
        {error && (
          <div className="alert alert-danger py-2 mb-0" role="alert">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
};

const EventView: React.FC<{ id: string; onClose: () => void; onEdit: (e: OrganisedEvent) => void; onChanged: () => void }> = ({ id, onClose, onEdit, onChanged }) => {
  const [e, setE] = useState<OrganisedEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    eventService.get(id).then(setE, (err) => setError(formatErrorMessage(err, 'The event could not be loaded.')));
  }, [id]);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast.addToast(done, 'success');
      onChanged();
    } catch (err) {
      setError(formatErrorMessage(err, 'That could not be done.'));
    } finally {
      setBusy(false);
    }
  };
  const link = (u?: string, label = 'Open') => (u ? <a href={u} target="_blank" rel="noreferrer noopener">{label}</a> : '—');
  const rows: Array<[string, React.ReactNode]> = e
    ? [
        ['Type', `${ACTIVITY_TYPE_SHORT_LABELS[e.eventType]} · ${ACTIVITY_LEVEL_LABELS[e.level]} · ${e.mode}`],
        ['Dates', `${day(e.startDate)} – ${day(e.endDate)}${e.hours ? ` · ${e.hours} hours` : ''}`],
        ['Venue', e.venue || '—'],
        ['Coordinator', e.coordinatorName],
        ['Organising team', e.organisingTeam.map((t) => `${t.name} (${TEAM_ROLE_LABELS[t.role].toLowerCase()})`).join(', ')],
        ['Resource persons', e.resourcePersons.length ? e.resourcePersons.map((r) => `${r.name}${r.affiliation ? `, ${r.affiliation}` : ''}${r.topic ? ` — ${r.topic}` : ''}`).join('; ') : '—'],
        ['Faculty participants', e.participantFaculty.length ? e.participantFaculty.map((p) => p.name).join(', ') : '—'],
        ['Attendance', e.participation?.attended != null ? `${e.participation.attended} attended${e.participation.registered != null ? ` of ${e.participation.registered} registered` : ''}` : '—'],
        ['Feedback', e.feedback?.averageScore != null ? `${e.feedback.averageScore} / ${e.feedback.scaleMax} from ${e.feedback.responses ?? 0} responses` : '—'],
        ['Money', `Income ${formatINR(e.finance.income)} · spent ${formatINR(e.finance.spent)} · balance ${formatINR(e.finance.balance)}`],
        ['Approval', [e.approval?.reference, e.approval?.approvedOn ? day(e.approval.approvedOn) : ''].filter(Boolean).join(', ') || '—'],
        ['Documents', <span key="d" className="d-inline-flex gap-2 flex-wrap">Brochure {link(e.brochureUrl)} · Approval {link(e.approval?.documentUrl)} · Attendance {link(e.attendanceUrl)} · Final report {link(e.finalReportUrl)} · Photos {e.photoUrls.length}</span>],
      ]
    : [];
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={e?.title ?? 'Event'}
      size="lg"
      footer={
        e && (
          <div className="d-flex flex-wrap justify-content-between gap-2 w-100">
            <Button variant="secondary" onClick={() => void eventService.openReport(e._id).catch((err) => setError(formatErrorMessage(err, 'The report could not be opened.')))}>
              <i className="bi bi-file-earmark-text" aria-hidden /> Completion report
            </Button>
            <div className="d-flex gap-2">
              {e.access.canEdit && (
                <Button variant="secondary" onClick={() => onEdit(e)}>
                  Edit
                </Button>
              )}
              {e.access.coordinator && ['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(e.verificationStatus) && (
                <Button variant="danger" disabled={busy} onClick={() => window.confirm('Delete this event record?') && void act(() => eventService.remove(e._id), 'Event deleted')}>
                  Delete
                </Button>
              )}
              {e.access.canSubmit && (
                <Button disabled={busy} onClick={() => void act(() => eventService.submit(e._id), 'Submitted for approval')}>
                  Submit for approval
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      {!e && !error && <p className="text-muted">Loading…</p>}
      {e && (
        <div className="small">
          <p className="mb-2">
            <Badge variant={STATUS_VARIANT[e.verificationStatus] ?? 'neutral'}>{EVENT_VERIFICATION_LABELS[e.verificationStatus] ?? e.verificationStatus}</Badge>{' '}
            <span className="text-muted">{EVENT_STATUS_LABELS[e.eventStatus]} · {e.academicYear}</span>
          </p>
          {e.reviewRemarks && e.verificationStatus !== 'DRAFT' && (
            <div className={`alert ${e.verificationStatus === 'VERIFIED' ? 'alert-success' : 'alert-warning'} py-2`}>
              <strong>Reviewer:</strong> {e.reviewRemarks}
            </div>
          )}
          <dl className="row mb-2">
            {rows.map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="col-sm-3 text-muted fw-normal">{k}</dt>
                <dd className="col-sm-9 mb-1">{v}</dd>
              </React.Fragment>
            ))}
          </dl>
          {e.verificationStatus === 'VERIFIED' ? (
            <p className="text-success mb-0">
              <i className="bi bi-check-circle" aria-hidden /> On the profile of every faculty member listed, with their role ({PARTICIPATION_ROLE_LABELS.ORGANISED.toLowerCase()}, resource person or attended).
            </p>
          ) : (
            <p className="text-muted mb-0">Once the HOD verifies it, the event appears on every listed faculty member’s profile with their role. To submit, mark it completed and attach the final report and the attendance sheet or photographs.</p>
          )}
        </div>
      )}
      {error && (
        <div className="alert alert-danger py-2 mt-2 mb-0" role="alert">
          {error}
        </div>
      )}
    </Modal>
  );
};

const OrganisedEventsPage: React.FC = () => {
  const role = useAuthStore((st) => st.user?.role);
  const reviewer = ['ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(role ?? '');
  const isFaculty = role === 'FACULTY' || role === 'HOD';
  const { options: yearOptions } = useAcademicYears();
  const [scope, setScope] = useState<'mine' | 'all'>(reviewer ? 'all' : 'mine');
  const [academicYear, setAcademicYear] = useState('');
  const [eventType, setEventType] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<EventRow[] | null>(null);
  const [summary, setSummary] = useState<EventSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [editing, setEditing] = useState<OrganisedEvent | null | undefined>(undefined);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await eventService.list({ scope, academicYear, eventType, status }));
      if (reviewer && role !== 'ADMIN') setSummary(await eventService.summary({ academicYear }));
    } catch (e) {
      setError(formatErrorMessage(e, 'Events could not be loaded.'));
      setRows([]);
    }
  }, [scope, academicYear, eventType, status, reviewer, role]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="container-fluid py-3">
      <PageHeader
        title="Organised Events"
        subtitle="One shared record per event the institution organised. Once verified, it appears on every participating faculty member’s profile with their role."
        actions={
          isFaculty && (
            <Button onClick={() => setEditing(null)}>
              <i className="bi bi-plus-lg" aria-hidden /> Record an event
            </Button>
          )
        }
      />
      {summary && (
        <div className="row g-2 mb-3">
          <div className="col-6 col-md-3">
            <div className="card card-body py-2">
              <div className="text-muted small">Events organised (verified)</div>
              <div className="fs-4 fw-semibold">{summary.organised.events}</div>
              <div className="small text-muted">{summary.organised.participants} participants in all</div>
            </div>
          </div>
          <div className="col-6 col-md-3">
            <div className="card card-body py-2">
              <div className="text-muted small">National / international</div>
              <div className="fs-4 fw-semibold">{(summary.organised.byLevel.NATIONAL ?? 0) + (summary.organised.byLevel.INTERNATIONAL ?? 0)}</div>
            </div>
          </div>
          <div className="col-12 col-md-6">
            <div className="card card-body py-2">
              <div className="text-muted small mb-1">Faculty participation by role (verified entries · faculty)</div>
              <div className="d-flex flex-wrap gap-3 small">
                {(['ATTENDED', 'PRESENTED', 'ORGANISED', 'RESOURCE_PERSON'] as const).map((r) => (
                  <span key={r}>
                    <strong>{PARTICIPATION_ROLE_LABELS[r]}</strong>: {summary.facultyParticipation[r]?.entries ?? 0} · {summary.facultyParticipation[r]?.faculty ?? 0}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      <div className="d-flex flex-wrap gap-2 mb-2">
        {reviewer && isFaculty && (
          <div className="btn-group btn-group-sm" role="group" aria-label="Whose events">
            <button type="button" className={`btn ${scope === 'all' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
              {role === 'HOD' ? 'Department' : 'All'}
            </button>
            <button type="button" className={`btn ${scope === 'mine' ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>
              Mine
            </button>
          </div>
        )}
        <select aria-label="Academic year" className="form-select form-select-sm w-auto" value={academicYear} onChange={(e) => setAcademicYear(e.target.value)}>
          <option value="">All years</option>
          {yearOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select aria-label="Type" className="form-select form-select-sm w-auto" value={eventType} onChange={(e) => setEventType(e.target.value)}>
          <option value="">All types</option>
          {EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {ACTIVITY_TYPE_SHORT_LABELS[t]}
            </option>
          ))}
        </select>
        <select aria-label="Status" className="form-select form-select-sm w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {Object.entries(EVENT_VERIFICATION_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {rows === null ? (
        <p className="text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState title="No organised events" message="Record a workshop, FDP, seminar or conference your department organised: the team, resource persons, participants, money and reports in one place." />
      ) : (
        <div className="table-responsive">
          <table className="table table-sm table-hover align-middle small">
            <thead>
              <tr>
                <th>Event</th>
                <th>Type · level</th>
                <th>Dates</th>
                <th>Coordinator</th>
                <th className="text-end">Attended</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r._id} role="button" tabIndex={0} onClick={() => setViewing(r._id)} onKeyDown={(e) => e.key === 'Enter' && setViewing(r._id)}>
                  <td>
                    <div className="fw-semibold">{r.title}</div>
                    <div className="text-muted">
                      Team {r.teamSize} · {r.resourcePersons} resource person{r.resourcePersons === 1 ? '' : 's'}
                      {r.department?.code ? ` · ${r.department.code}` : ''}
                    </div>
                  </td>
                  <td>
                    {ACTIVITY_TYPE_SHORT_LABELS[r.eventType]} · {ACTIVITY_LEVEL_LABELS[r.level]}
                  </td>
                  <td className="text-nowrap">
                    {day(r.startDate)}
                    {r.endDate !== r.startDate ? ` – ${day(r.endDate)}` : ''}
                  </td>
                  <td>{r.coordinatorName}</td>
                  <td className="text-end">{r.attended ?? '—'}</td>
                  <td>
                    <Badge variant={STATUS_VARIANT[r.verificationStatus] ?? 'neutral'}>{EVENT_VERIFICATION_LABELS[r.verificationStatus] ?? r.verificationStatus}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {viewing && (
        <EventView
          id={viewing}
          onClose={() => setViewing(null)}
          onEdit={(e) => {
            setViewing(null);
            setEditing(e);
          }}
          onChanged={() => {
            setViewing(null);
            void load();
          }}
        />
      )}
      <EventEditor
        open={editing !== undefined}
        event={editing ?? null}
        onClose={() => setEditing(undefined)}
        onSaved={(e) => {
          setEditing(undefined);
          void load();
          setViewing(e._id);
        }}
      />
    </div>
  );
};

export default OrganisedEventsPage;
