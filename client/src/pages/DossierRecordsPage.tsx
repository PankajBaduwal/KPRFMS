import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { documentService } from '../services/document.service';
import { useAuthStore } from '../stores/authStore';
import { useAcademicYears } from '../hooks/useAcademicYears';
import { useOpenFromQuery } from '../hooks/useOpenFromQuery';
import { formatErrorMessage } from '../utils/errorHandler';
import { DocumentPreviewModal, Modal } from '../components';
import type { DocumentItem } from '../types/document';
import '../styles/funding.css';
import '../styles/dossier.css';

/**
 * Courses & certifications and achievements: the owner keeps the records and submits them with
 * evidence; the HOD (or Dean / Principal) verifies, returns or rejects. One page serves all three,
 * including committee service (role, tenure, meetings, activity reports and outcomes).
 */

type Kind = 'courses' | 'achievements' | 'committees';
interface Options {
  courseKinds: string[];
  courseCategories: string[];
  courseModes: string[];
  achievementCategories: string[];
  achievementLevels: string[];
  evidenceRequiredAchievements: string[];
  committeeTypes: string[];
  committeeLevels: string[];
  committeeRoles: string[];
}
interface Meeting {
  date: string;
  attended: boolean;
  notes?: string;
  minutesUrl?: string;
}
interface CommitteeReport {
  title: string;
  date: string;
  url: string;
}
interface Rec {
  _id: string;
  status: string;
  title: string;
  academicYear: string;
  facultyName: string;
  reviewComment?: string;
  documentIds: string[];
  // course
  kind?: string;
  category?: string;
  provider?: string;
  platform?: string;
  startDate?: string;
  completionDate?: string;
  durationHours?: number;
  mode?: string;
  skills?: string[];
  certificateId?: string;
  credentialUrl?: string;
  result?: string;
  description?: string;
  // achievement
  body?: string;
  date?: string;
  endDate?: string;
  role?: string;
  level?: string;
  // committee
  committeeType?: string;
  appointmentReference?: string;
  responsibilities?: string;
  meetings?: Meeting[];
  reports?: CommitteeReport[];
  outcomes?: string;
}
interface Detail extends Rec {
  documents: Array<{ _id: string; title: string; originalFilename: string; mimeType: string; fileSize: number; createdAt: string }>;
  canReview: boolean;
  history: Array<{ action: string; byName?: string; at: string; comment?: string; to?: string }>;
}
interface Stats {
  academicYear: string;
  recorded: { courses: number; certifications: number; hours: number };
  verified: { courses: number; certifications: number; hours: number };
  thisYear: { recorded: number; verified: number };
  awaitingVerification: number;
  needsCorrection: number;
}

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Awaiting verification',
  UNDER_REVIEW: 'Under review',
  RETURNED_FOR_CORRECTION: 'Returned for correction',
  VERIFIED: 'Verified',
  REJECTED: 'Not accepted',
};
/** "MEMBER_SECRETARY" → "Member secretary"; accreditation codes keep their capitals */
const LABEL_EXCEPTIONS: Record<string, string> = { IQAC: 'IQAC', NAAC: 'NAAC', NBA: 'NBA', NIRF: 'NIRF', INNOVATION_IIC: 'Innovation council (IIC)' };
const human = (s?: string): string => (s ? (LABEL_EXCEPTIONS[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ')) : '');
const day = (d?: string) => (d ? new Date(d).toLocaleDateString() : '—');
const toInput = (d?: string) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const EDITABLE = ['DRAFT', 'RETURNED_FOR_CORRECTION', 'VERIFIED'];

const RecordForm: React.FC<{ kind: Kind; options: Options; record: Rec | null; defaultCategory?: string; onClose: () => void; onSaved: () => void }> = ({ kind, options, record, defaultCategory, onClose, onSaved }) => {
  const isCourse = kind === 'courses';
  const isCommittee = kind === 'committees';
  const [meetings, setMeetings] = useState<Meeting[]>(() => (record?.meetings ?? []).map((m) => ({ ...m, date: toInput(m.date) })));
  const [reports, setReports] = useState<CommitteeReport[]>(() => (record?.reports ?? []).map((x) => ({ ...x, date: toInput(x.date) })));
  const [f, setF] = useState<Record<string, string>>((): Record<string, string> => {
    const r = record ?? ({} as Rec);
    if (isCommittee)
      return {
        committeeType: r.committeeType ?? 'IQAC',
        title: r.title ?? '',
        level: r.level ?? 'INSTITUTION',
        role: r.role ?? 'MEMBER',
        body: r.body ?? '',
        appointmentReference: r.appointmentReference ?? '',
        startDate: toInput(r.startDate),
        endDate: toInput(r.endDate),
        responsibilities: r.responsibilities ?? '',
        outcomes: r.outcomes ?? '',
      };
    return isCourse
      ? {
          kind: r.kind ?? 'COURSE',
          title: r.title ?? '',
          category: r.category ?? 'TECHNICAL',
          provider: r.provider ?? '',
          platform: r.platform ?? '',
          startDate: toInput(r.startDate),
          completionDate: toInput(r.completionDate),
          durationHours: r.durationHours != null ? String(r.durationHours) : '',
          mode: r.mode ?? 'ONLINE',
          skills: (r.skills ?? []).join(', '),
          certificateId: r.certificateId ?? '',
          credentialUrl: r.credentialUrl ?? '',
          result: r.result ?? '',
          description: r.description ?? '',
        }
      : {
          category: r.category ?? (defaultCategory && options.achievementCategories.includes(defaultCategory) ? defaultCategory : 'AWARD'),
          title: r.title ?? '',
          body: r.body ?? '',
          date: toInput(r.date),
          endDate: toInput(r.endDate),
          role: r.role ?? '',
          level: r.level ?? '',
          description: r.description ?? '',
        };
  });
  const [docIds, setDocIds] = useState<string[]>(record?.documentIds?.map(String) ?? []);
  const [docNames, setDocNames] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Evidence already in the vault can serve several records (one appointment order, many committees)
  const myId = useAuthStore((st) => st.user?.id);
  const [vault, setVault] = useState<Array<{ _id: string; title: string }> | null>(null);
  const openVault = async () => {
    try {
      const r = await documentService.getDocuments({ ownerId: myId, limit: 100, sortBy: 'createdAt', sortOrder: 'desc' } as any);
      setVault(r.items.filter((d: any) => String(d.ownerId?._id ?? d.ownerId) === myId).map((d: any) => ({ _id: d._id, title: d.title })));
    } catch (e) {
      setError(formatErrorMessage(e, 'Your documents could not be listed.'));
    }
  };
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const evidenceNeeded = isCourse || isCommittee || options.evidenceRequiredAchievements.includes(f.category);
  const noun = isCourse ? 'course or certification' : isCommittee ? 'committee membership' : 'achievement';

  const upload = async (file: File) => {
    setError(null);
    setUploading(1);
    try {
      const doc = await documentService.uploadDocument(
        file,
        { title: `${isCourse ? 'Certificate' : isCommittee ? 'Appointment order' : 'Evidence'}: ${f.title || file.name}`.slice(0, 280), documentType: 'CERTIFICATE' as any, relatedEntityType: isCourse ? 'FACULTY_COURSE' : isCommittee ? 'FACULTY_COMMITTEE' : 'FACULTY_ACHIEVEMENT', relatedEntityId: record?._id },
        (p) => setUploading(Math.max(p, 1))
      );
      setDocIds((x) => [...x, String(doc._id)]);
      setDocNames((x) => ({ ...x, [String(doc._id)]: file.name }));
    } catch (e) {
      setError(formatErrorMessage(e, 'The file could not be uploaded.'));
    } finally {
      setUploading(0);
    }
  };

  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      const body: Record<string, unknown> = { ...f, documentIds: docIds };
      for (const k of Object.keys(body)) if (body[k] === '') delete body[k];
      if (isCourse) {
        body.skills = f.skills ? f.skills.split(',').map((s) => s.trim()).filter(Boolean) : [];
        if (f.durationHours) body.durationHours = Number(f.durationHours);
      }
      if (isCommittee) {
        body.meetings = meetings.filter((m) => m.date).map((m) => ({ ...m, notes: m.notes || undefined, minutesUrl: m.minutesUrl || undefined }));
        body.reports = reports.filter((x) => x.title || x.url);
        if (record && !f.endDate) body.endDate = null;
      }
      if (record) {
        await apiClient.patch(`/dossier/${kind}/${record._id}`, body);
        if (submit) await apiClient.post(`/dossier/${kind}/${record._id}/submit`);
      } else {
        await apiClient.post(`/dossier/${kind}`, { ...body, submit });
      }
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (e) => setError(formatErrorMessage(e, 'The record could not be saved.')),
  });

  const input = (k: string, label: string, type = 'text', required = false) => (
    <label key={k}>
      <span>
        {label}
        {required && <span className="ds-req"> *</span>}
      </span>
      <input type={type} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} required={required} />
    </label>
  );
  const select = (k: string, label: string, values: string[], blank?: string) => (
    <label key={k}>
      {label}
      <select value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)}>
        {blank !== undefined && <option value="">{blank}</option>}
        {values.map((v) => (
          <option key={v} value={v}>
            {human(v)}
          </option>
        ))}
      </select>
    </label>
  );
  const canSave = Boolean(f.title?.trim()) && (isCommittee ? Boolean(f.startDate) : isCourse ? Boolean(f.provider?.trim() && f.completionDate) : Boolean(f.body?.trim() && f.date));
  const reverify = record?.status === 'VERIFIED';

  return (
    <Modal isOpen onClose={onClose} title={`${record ? 'Edit' : 'Add'} ${noun}`} size="lg">
      <div className="fd-dialog">
        {reverify && <p className="ds-note">This record is verified. Saving a change sends it back to your HOD; the verified version stays on file until the change is approved.</p>}
        {record?.status === 'RETURNED_FOR_CORRECTION' && record.reviewComment && (
          <p className="ds-note is-warn">
            <strong>Reviewer’s comment:</strong> {record.reviewComment}
          </p>
        )}
        <div className="ds-grid">
          {isCommittee
            ? [
                input('title', 'Committee name', 'text', true),
                select('committeeType', 'Committee type', options.committeeTypes),
                select('role', 'Your role', options.committeeRoles),
                select('level', 'Level', options.committeeLevels),
                input('body', 'Appointed by (e.g. Principal, University)'),
                input('appointmentReference', 'Appointment order no.'),
                input('startDate', 'Tenure from', 'date', true),
                input('endDate', 'Tenure until (empty if continuing)', 'date'),
              ]
            : isCourse
            ? [
                select('kind', 'Type', options.courseKinds),
                input('title', 'Title', 'text', true),
                select('category', 'Category', options.courseCategories),
                input('provider', 'Provider / issuing body', 'text', true),
                input('platform', 'Platform (e.g. NPTEL, Coursera)'),
                select('mode', 'Mode', options.courseModes),
                input('startDate', 'Start date', 'date'),
                input('completionDate', 'Completion date', 'date', true),
                input('durationHours', 'Duration (hours)', 'number'),
                input('result', 'Result / grade'),
                input('certificateId', 'Certificate ID'),
                input('credentialUrl', 'Credential URL', 'url'),
              ]
            : [
                select('category', 'Category', options.achievementCategories),
                input('title', 'Title', 'text', true),
                input('body', f.category === 'MEMBERSHIP' ? 'Professional body' : 'Awarding / organising body', 'text', true),
                select('level', 'Level', options.achievementLevels, 'Not specified'),
                input('date', f.category === 'MEMBERSHIP' || f.category === 'EDITORIAL_ROLE' || f.category === 'RESPONSIBILITY' ? 'From' : 'Date', 'date', true),
                input('endDate', 'Until (if it ended)', 'date'),
                input('role', 'Role (e.g. keynote speaker, member, editor)'),
              ]}
        </div>
        {isCourse && input('skills', 'Skills learned (comma separated)')}
        {isCommittee ? (
          <>
            <label>
              Responsibilities
              <textarea rows={2} value={f.responsibilities ?? ''} onChange={(e) => set('responsibilities', e.target.value)} maxLength={3000} />
            </label>
            <fieldset className="ds-evidence">
              <strong>Meetings</strong>
              <span className="fd-muted">Each meeting held during your tenure and whether you attended.</span>
              {meetings.map((m, i) => (
                <div key={i} className="ds-line">
                  <input type="date" aria-label={`Meeting ${i + 1} date`} value={m.date} onChange={(e) => setMeetings((x) => x.map((y, j) => (j === i ? { ...y, date: e.target.value } : y)))} />
                  <label className="ds-check">
                    <input type="checkbox" checked={m.attended} onChange={(e) => setMeetings((x) => x.map((y, j) => (j === i ? { ...y, attended: e.target.checked } : y)))} /> Attended
                  </label>
                  <input placeholder="Notes" aria-label={`Meeting ${i + 1} notes`} value={m.notes ?? ''} onChange={(e) => setMeetings((x) => x.map((y, j) => (j === i ? { ...y, notes: e.target.value } : y)))} />
                  <input placeholder="Minutes link" aria-label={`Meeting ${i + 1} minutes link`} value={m.minutesUrl ?? ''} onChange={(e) => setMeetings((x) => x.map((y, j) => (j === i ? { ...y, minutesUrl: e.target.value } : y)))} />
                  <button type="button" className="ds-link" onClick={() => setMeetings((x) => x.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </div>
              ))}
              <button type="button" className="fd-btn" onClick={() => setMeetings((x) => [...x, { date: '', attended: true }])}>
                <i className="bi bi-plus" aria-hidden /> Add meeting
              </button>
            </fieldset>
            <fieldset className="ds-evidence">
              <strong>Activity reports</strong>
              {reports.map((x, i) => (
                <div key={i} className="ds-line">
                  <input placeholder="Report title" aria-label={`Report ${i + 1} title`} value={x.title} onChange={(e) => setReports((r) => r.map((y, j) => (j === i ? { ...y, title: e.target.value } : y)))} />
                  <input type="date" aria-label={`Report ${i + 1} date`} value={x.date} onChange={(e) => setReports((r) => r.map((y, j) => (j === i ? { ...y, date: e.target.value } : y)))} />
                  <input placeholder="Link to the report" aria-label={`Report ${i + 1} link`} value={x.url} onChange={(e) => setReports((r) => r.map((y, j) => (j === i ? { ...y, url: e.target.value } : y)))} />
                  <button type="button" className="ds-link" onClick={() => setReports((r) => r.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </div>
              ))}
              <button type="button" className="fd-btn" onClick={() => setReports((r) => [...r, { title: '', date: '', url: '' }])}>
                <i className="bi bi-plus" aria-hidden /> Add report
              </button>
            </fieldset>
            <label>
              Outcomes
              <textarea rows={2} value={f.outcomes ?? ''} onChange={(e) => set('outcomes', e.target.value)} maxLength={3000} />
            </label>
          </>
        ) : (
          <label>
            Description
            <textarea rows={3} value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} maxLength={3000} />
          </label>
        )}

        <div className="ds-evidence">
          <strong>Evidence</strong>
          <span className="fd-muted">{isCommittee ? 'The appointment order is required before you can submit this for verification.' : evidenceNeeded ? 'A certificate or letter is required before you can submit this for verification.' : 'Optional for this category.'} Files go to your secure document vault; only you and your reviewers can open them.</span>
          {docIds.length > 0 && (
            <ul>
              {docIds.map((id) => (
                <li key={id}>
                  <i className="bi bi-file-earmark-check" aria-hidden /> {docNames[id] ?? 'Attached file'}
                  <button type="button" className="ds-link" onClick={() => setDocIds((x) => x.filter((y) => y !== id))}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label className="fd-btn ds-upload">
            {uploading ? `Uploading… ${uploading}%` : 'Upload file'}
            <input type="file" accept=".pdf,.png,.jpg,.jpeg" hidden disabled={uploading > 0} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          {vault === null ? (
            <button type="button" className="fd-btn" onClick={openVault}>
              Choose from my documents
            </button>
          ) : (
            <span className="d-inline-flex align-items-center gap-2">
              <label className="visually-hidden" htmlFor="ds-vault">
                Choose one of your documents
              </label>
              <select
                id="ds-vault"
                className="form-select form-select-sm w-auto"
                value=""
                onChange={(e) => {
                  const d = vault.find((x) => x._id === e.target.value);
                  if (!d) return;
                  setDocIds((x) => (x.includes(d._id) ? x : [...x, d._id]));
                  setDocNames((n) => ({ ...n, [d._id]: d.title }));
                }}
              >
                <option value="">{vault.length ? 'Choose a document…' : 'You have no documents yet'}</option>
                {vault
                  .filter((d) => !docIds.includes(d._id))
                  .map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.title}
                    </option>
                  ))}
              </select>
            </span>
          )}
        </div>

        {error && (
          <p className="fd-error" role="alert">
            {error}
          </p>
        )}
        <div className="fd-actions">
          <button type="button" className="fd-btn" onClick={onClose}>
            Cancel
          </button>
          {!reverify && (
            <button type="button" className="fd-btn" disabled={!canSave || save.isPending || uploading > 0} onClick={() => save.mutate(false)}>
              Save draft
            </button>
          )}
          <button type="button" className="fd-btn fd-primary" disabled={!canSave || save.isPending || uploading > 0 || (evidenceNeeded && docIds.length === 0)} onClick={() => save.mutate(!reverify)}>
            {save.isPending ? 'Saving…' : reverify ? 'Save and send for re-verification' : 'Submit for verification'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

const RecordDetail: React.FC<{ kind: Kind; id: string; onClose: () => void; onChanged: () => void; onEdit: (r: Rec) => void }> = ({ kind, id, onClose, onChanged, onEdit }) => {
  const me = useAuthStore((s) => s.user?.id);
  const q = useQuery({ queryKey: ['dossier-record', kind, id], queryFn: async () => (await apiClient.get(`/dossier/${kind}/${id}`)).data.data as Detail });
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DocumentItem | null>(null);
  const decide = useMutation({
    mutationFn: async (action: 'VERIFY' | 'RETURN' | 'REJECT') => apiClient.post(`/dossier/${kind}/${id}/review`, { action, comment: comment || undefined }),
    onSuccess: () => {
      onChanged();
      onClose();
    },
    onError: (e) => setError(formatErrorMessage(e, 'The decision could not be saved.')),
  });
  const act = useMutation({
    mutationFn: async (what: 'submit' | 'delete') => (what === 'submit' ? apiClient.post(`/dossier/${kind}/${id}/submit`) : apiClient.delete(`/dossier/${kind}/${id}`)),
    onSuccess: () => {
      onChanged();
      onClose();
    },
    onError: (e) => setError(formatErrorMessage(e, 'That could not be done.')),
  });
  const r = q.data;
  const own = r && String((r as any).userId) === me;
  const rows: Array<[string, React.ReactNode]> = r
    ? kind === 'courses'
      ? [
          ['Type', human(r.kind)],
          ['Category', human(r.category)],
          ['Provider', [r.provider, r.platform].filter(Boolean).join(' · ')],
          ['Mode', human(r.mode)],
          ['Dates', `${r.startDate ? `${day(r.startDate)} – ` : ''}${day(r.completionDate)}`],
          ['Duration', r.durationHours ? `${r.durationHours} hours` : '—'],
          ['Result', r.result || '—'],
          ['Certificate ID', r.certificateId || '—'],
          ['Credential', r.credentialUrl ? <a key="url" href={r.credentialUrl} target="_blank" rel="noreferrer noopener">{r.credentialUrl}</a> : '—'],
          ['Skills', r.skills?.length ? r.skills.join(', ') : '—'],
        ]
      : kind === 'committees'
      ? [
          ['Committee type', human(r.committeeType)],
          ['Role', human(r.role)],
          ['Level', human(r.level)],
          ['Appointed by', [r.body, r.appointmentReference].filter(Boolean).join(' · ') || '—'],
          ['Tenure', `${day(r.startDate)} – ${r.endDate ? day(r.endDate) : 'continuing'}`],
          ['Meetings', r.meetings?.length ? `${r.meetings.filter((m) => m.attended).length} attended of ${r.meetings.length}` : '—'],
          [
            'Activity reports',
            r.reports?.length ? (
              <ul key="rep" className="ds-plain">
                {r.reports.map((x, i) => (
                  <li key={i}>
                    {/^https?:\/\//i.test(x.url) ? (
                      <a href={x.url} target="_blank" rel="noreferrer noopener">
                        {x.title}
                      </a>
                    ) : (
                      x.title
                    )}{' '}
                    <span className="fd-muted">({day(x.date)})</span>
                  </li>
                ))}
              </ul>
            ) : (
              '—'
            ),
          ],
          ['Responsibilities', r.responsibilities || '—'],
          ['Outcomes', r.outcomes || '—'],
        ]
      : [
          ['Category', human(r.category)],
          ['Body', r.body],
          ['Level', human(r.level) || '—'],
          ['Date', `${day(r.date)}${r.endDate ? ` – ${day(r.endDate)}` : ''}`],
          ['Role', r.role || '—'],
        ]
    : [];
  return (
    <Modal isOpen onClose={onClose} title={r?.title ?? 'Record'} size="lg">
      {q.isLoading && <p className="fd-muted">Loading…</p>}
      {q.isError && <p className="fd-error">{formatErrorMessage(q.error, 'The record could not be loaded.')}</p>}
      {r && (
        <div className="fd-dialog">
          <p className="fd-muted">
            {r.facultyName} · {r.academicYear} · <span className={`ds-status st-${r.status.toLowerCase()}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
          </p>
          <dl className="ds-dl">
            {rows.map(([k, v]) => (
              <React.Fragment key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </React.Fragment>
            ))}
          </dl>
          {r.description && <p className="ds-desc">{r.description}</p>}
          <div className="ds-evidence">
            <strong>Evidence</strong>
            {r.documents.length === 0 ? (
              <span className="fd-muted">No file attached.</span>
            ) : (
              <ul>
                {r.documents.map((d) => (
                  <li key={d._id}>
                    <i className="bi bi-file-earmark-text" aria-hidden /> {d.originalFilename}
                    <button type="button" className="ds-link" onClick={() => setPreview({ ...(d as any), _id: d._id, id: d._id } as DocumentItem)}>
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {r.reviewComment && (
            <p className={`ds-note ${r.status === 'VERIFIED' ? '' : 'is-warn'}`}>
              <strong>Reviewer:</strong> {r.reviewComment}
            </p>
          )}
          {r.history?.length > 0 && (
            <details className="ds-history">
              <summary>History ({r.history.length})</summary>
              <ol>
                {r.history.map((h, i) => (
                  <li key={i}>
                    {new Date(h.at).toLocaleString()} — {human(h.action)}
                    {h.byName ? ` by ${h.byName}` : ''}
                    {h.comment ? `: “${h.comment}”` : ''}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {r.canReview && (
            <div className="ds-review">
              <label>
                Comment <span className="fd-muted">(required to return or reject)</span>
                <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
              </label>
              <div className="fd-actions">
                <button type="button" className="fd-btn" disabled={decide.isPending || comment.trim().length < 5} onClick={() => decide.mutate('REJECT')}>
                  Reject
                </button>
                <button type="button" className="fd-btn" disabled={decide.isPending || comment.trim().length < 5} onClick={() => decide.mutate('RETURN')}>
                  Return for correction
                </button>
                <button type="button" className="fd-btn fd-primary" disabled={decide.isPending} onClick={() => decide.mutate('VERIFY')}>
                  Verify
                </button>
              </div>
            </div>
          )}
          {error && (
            <p className="fd-error" role="alert">
              {error}
            </p>
          )}
          {own && (
            <div className="fd-actions">
              {['DRAFT', 'RETURNED_FOR_CORRECTION', 'REJECTED'].includes(r.status) && (
                <button type="button" className="fd-btn" disabled={act.isPending} onClick={() => window.confirm('Delete this record?') && act.mutate('delete')}>
                  Delete
                </button>
              )}
              {EDITABLE.includes(r.status) && (
                <button type="button" className="fd-btn" onClick={() => onEdit(r)}>
                  Edit
                </button>
              )}
              {['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(r.status) && (
                <button type="button" className="fd-btn fd-primary" disabled={act.isPending} onClick={() => act.mutate('submit')}>
                  Submit for verification
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <DocumentPreviewModal isOpen={Boolean(preview)} document={preview} onClose={() => setPreview(null)} onDownload={(d) => documentService.downloadDocument(d._id, (d as any).originalFilename ?? 'evidence')} />
    </Modal>
  );
};

export const DossierRecordsPage: React.FC<{ kind: Kind }> = ({ kind }) => {
  const isCourse = kind === 'courses';
  const isCommittee = kind === 'committees';
  const role = useAuthStore((s) => s.user?.role);
  const { years } = useAcademicYears();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const facultyId = params.get('facultyId') ?? '';
  const category = params.get('category') ?? '';
  const [status, setStatus] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [type, setType] = useState('');
  const [editing, setEditing] = useState<Rec | null | undefined>(undefined);
  const [viewing, setViewing] = useState<string | null>(null);
  const isFaculty = role === 'FACULTY' || role === 'HOD' || role === 'DEAN';
  // Leaders open on their department (HOD) or the institution (Dean, Principal, Admin); HODs and Deans can switch to their own
  const isLeader = role === 'HOD' || role === 'DEAN' || role === 'PRINCIPAL' || role === 'ADMIN';
  const [mine, setMine] = useState(false);
  const team = !facultyId && isLeader && !(mine && isFaculty);
  const teamLabel = role === 'HOD' ? 'My department' : 'All departments';
  const scope = team ? 'team' : undefined;
  useOpenFromQuery({ course: () => setEditing(null), certification: () => setEditing(null), achievement: () => setEditing(null), award: () => setEditing(null) });

  const options = useQuery({ queryKey: ['dossier-options'], queryFn: async () => (await apiClient.get('/dossier/options')).data.data as Options, staleTime: Infinity });
  const list = useQuery({
    queryKey: ['dossier', kind, facultyId, scope, status, academicYear, category, type],
    queryFn: async () =>
      (await apiClient.get(`/dossier/${kind}`, { params: { facultyId: facultyId || undefined, scope, status: status || undefined, academicYear: academicYear || undefined, category: category || undefined, kind: type || undefined } })).data.data as Rec[],
  });
  const stats = useQuery({
    queryKey: ['dossier-course-stats', facultyId, scope],
    queryFn: async () => (await apiClient.get('/dossier/courses/stats', { params: { facultyId: facultyId || undefined, scope } })).data.data as Stats,
    enabled: isCourse,
  });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['dossier'] });
    queryClient.invalidateQueries({ queryKey: ['dossier-course-stats'] });
    queryClient.invalidateQueries({ queryKey: ['dossier-record'] });
    queryClient.invalidateQueries({ queryKey: ['dossier-summary'] });
  };
  const setCategory = (v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set('category', v);
    else next.delete('category');
    setParams(next, { replace: true });
  };
  const s = stats.data;
  const items = list.data ?? [];
  const title = isCommittee ? 'Committee Service' : isCourse ? 'Courses & Certifications' : category === 'INVITED_TALK' ? 'Invited Talks' : category === 'AWARD' ? 'Awards & Honours' : 'Achievements & Recognition';

  return (
    <div className="fd">
      <header className="fd-head">
        <div>
          <h1>{title}</h1>
          <p className="fd-muted">
            {facultyId
              ? `Records of ${items[0]?.facultyName ?? 'this faculty member'}. Only verified records count in reports and rankings.`
              : team
                ? `Submitted records of ${role === 'HOD' ? 'faculty in your department' : 'faculty across the institution'}. Drafts stay private until their owner submits them; open a record to review it.`
                : isCommittee
                ? 'Committees you serve on: your role, tenure, meetings attended, activity reports and outcomes. Attach the appointment order and submit; your HOD verifies it.'
                : isCourse
                ? 'Online courses, training programmes and professional certifications you have completed. Attach the certificate and submit; your HOD verifies it.'
                : 'Awards, honours, memberships, editorial roles, invited talks and responsibilities. Submit each with its evidence for verification.'}
          </p>
        </div>
        <div className="fd-filters">
          {facultyId && (
            <Link className="fd-btn" to={`/portal/dossier?facultyId=${facultyId}`}>
              Open dossier
            </Link>
          )}
          {!facultyId && isLeader && isFaculty && (
            <div className="ds-toggle" role="group" aria-label="Whose records">
              <button type="button" className={`fd-btn ${team ? 'fd-primary' : ''}`} aria-pressed={team} onClick={() => setMine(false)}>
                {teamLabel}
              </button>
              <button type="button" className={`fd-btn ${!team ? 'fd-primary' : ''}`} aria-pressed={!team} onClick={() => setMine(true)}>
                My records
              </button>
            </div>
          )}
          {!facultyId && !team && isFaculty && options.data && (
            <button type="button" className="fd-btn fd-primary" onClick={() => setEditing(null)}>
              <i className="bi bi-plus-lg" aria-hidden /> Add {isCourse ? 'course' : isCommittee ? 'committee' : 'achievement'}
            </button>
          )}
        </div>
      </header>

      {isCourse && s && (
        <section className="fd-tiles" aria-label="Course statistics">
          <div className="fd-tile">
            <span>Courses (verified / recorded)</span>
            <strong>
              {s.verified.courses} / {s.recorded.courses}
            </strong>
          </div>
          <div className="fd-tile">
            <span>Certifications (verified / recorded)</span>
            <strong>
              {s.verified.certifications} / {s.recorded.certifications}
            </strong>
          </div>
          <div className="fd-tile">
            <span>Learning hours (verified)</span>
            <strong>{s.verified.hours}</strong>
            <small>{s.recorded.hours} recorded</small>
          </div>
          <div className="fd-tile">
            <span>This year ({s.academicYear})</span>
            <strong>{s.thisYear.recorded}</strong>
            <small>{s.thisYear.verified} verified</small>
          </div>
          <div className={`fd-tile ${s.awaitingVerification ? 'is-warn' : ''}`}>
            <span>Awaiting verification</span>
            <strong>{s.awaitingVerification}</strong>
          </div>
          <div className={`fd-tile ${s.needsCorrection ? 'is-warn' : ''}`}>
            <span>Returned for correction</span>
            <strong>{s.needsCorrection}</strong>
          </div>
        </section>
      )}

      <section className="fd-card">
        <div className="ds-filters">
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">All statuses</option>
            {Object.entries(STATUS_LABEL).filter(([k]) => !team || k !== 'DRAFT').map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} aria-label="Academic year">
            <option value="">All years</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          {isCourse ? (
            <>
              <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
                <option value="">Courses and certifications</option>
                {(options.data?.courseKinds ?? []).map((k) => (
                  <option key={k} value={k}>
                    {human(k)}
                  </option>
                ))}
              </select>
              <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
                <option value="">All categories</option>
                {(options.data?.courseCategories ?? []).map((k) => (
                  <option key={k} value={k}>
                    {human(k)}
                  </option>
                ))}
              </select>
            </>
          ) : isCommittee ? null : (
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {(options.data?.achievementCategories ?? []).map((k) => (
                <option key={k} value={k}>
                  {human(k)}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="fd-table-wrap">
          <table className="fd-table">
            <thead>
              <tr>
                {team && <th>Faculty</th>}
                <th>Title</th>
                <th>{isCourse ? 'Provider' : isCommittee ? 'Role' : 'Body'}</th>
                <th>{isCourse || isCommittee ? 'Type' : 'Category'}</th>
                <th>Date</th>
                {isCourse && <th className="num">Hours</th>}
                <th>Evidence</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.isLoading && (
                <tr>
                  <td colSpan={8} className="fd-muted">
                    Loading…
                  </td>
                </tr>
              )}
              {list.isError && (
                <tr>
                  <td colSpan={8} className="fd-error">
                    {formatErrorMessage(list.error, 'Records could not be loaded.')}
                  </td>
                </tr>
              )}
              {list.data && items.length === 0 && (
                <tr>
                  <td colSpan={8} className="fd-muted">
                    Nothing recorded yet{status || academicYear || category || type ? ' for these filters' : ''}.
                  </td>
                </tr>
              )}
              {items.map((r) => (
                <tr key={r._id} className="ds-row" onClick={() => setViewing(r._id)}>
                  {team && <td>{r.facultyName}</td>}
                  <td>
                    <button type="button" className="ds-title" onClick={() => setViewing(r._id)}>
                      {r.title}
                    </button>
                    <div className="fd-muted">{isCourse ? human(r.category) : isCommittee ? human(r.level) : r.role || human(r.level)}</div>
                  </td>
                  <td>{isCourse ? [r.provider, r.platform].filter(Boolean).join(' · ') : isCommittee ? human(r.role) : r.body}</td>
                  <td>{human(isCourse ? r.kind : isCommittee ? r.committeeType : r.category)}</td>
                  <td className="fd-dates">{isCommittee ? `${day(r.startDate)} – ${r.endDate ? day(r.endDate) : 'now'}` : day(isCourse ? r.completionDate : r.date)}</td>
                  {isCourse && <td className="num">{r.durationHours ?? '—'}</td>}
                  <td>{r.documentIds?.length ? <i className="bi bi-paperclip" aria-label="Evidence attached" /> : <span className="fd-muted">—</span>}</td>
                  <td>
                    <span className={`ds-status st-${r.status.toLowerCase()}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {editing !== undefined && options.data && <RecordForm kind={kind} options={options.data} record={editing} defaultCategory={isCourse || isCommittee ? undefined : category} onClose={() => setEditing(undefined)} onSaved={refresh} />}
      {viewing && (
        <RecordDetail
          kind={kind}
          id={viewing}
          onClose={() => setViewing(null)}
          onChanged={refresh}
          onEdit={(r) => {
            setViewing(null);
            setEditing(r);
          }}
        />
      )}
    </div>
  );
};

export const CoursesPage: React.FC = () => <DossierRecordsPage kind="courses" />;
export const AchievementsPage: React.FC = () => <DossierRecordsPage kind="achievements" />;
export const CommitteesPage: React.FC = () => <DossierRecordsPage kind="committees" />;
