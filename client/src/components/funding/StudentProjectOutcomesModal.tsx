import React, { useEffect, useState } from 'react';
import { Button, Modal, useToast } from '..';
import {
  EXPO_LEVELS,
  STUDENT_PROJECT_CATEGORIES,
  STUDENT_PROJECT_CATEGORY_LABELS,
  dateInput,
  fundingService,
  type StudentProjectCategory,
  type StudentProjectOutcomes,
} from '../../services/funding.service';
import type { StudentProject } from '../../types/student-project';
import { formatErrorMessage } from '../../utils/errorHandler';
import { PersonPicker, type PickedPerson } from '../research/PersonPicker';
import { LinkedOutcomesPanel } from './LinkedOutcomesPanel';

type Tab = 'details' | 'meetings' | 'expos' | 'outcomes';
type SP = StudentProject & StudentProjectOutcomes;
interface Meeting { date: string; mode: '' | 'IN_PERSON' | 'ONLINE'; notes: string; attendees: string; nextSteps: string }
interface Expo { event: string; date: string; level: string; result: string }
interface Award { title: string; awardedBy: string; date: string; evidenceUrl: string }
const opt = (s: string) => (s.trim() === '' ? undefined : s.trim());
const LEVEL_LABELS: Record<string, string> = { DEPARTMENT: 'Department', INSTITUTION: 'Institution', STATE: 'State', NATIONAL: 'National', INTERNATIONAL: 'International' };

/**
 * Research and project mentoring of a student project (kept apart from ordinary mentoring
 * sessions): category, objectives, the team from the student list, progress meetings, assessment,
 * report and evidence, expos and awards, and linked outcomes. Linking a student's paper or patent
 * here records the guide as supervisor; it does not make them an author.
 */
export const StudentProjectOutcomesModal: React.FC<{ project: StudentProject | null; canEdit: boolean; onClose: () => void; onSaved?: () => void }> = ({ project, canEdit, onClose, onSaved }) => {
  const { addToast } = useToast();
  const [tab, setTab] = useState<Tab>('details');
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState<'' | StudentProjectCategory>('');
  const [objectives, setObjectives] = useState('');
  const [endDate, setEndDate] = useState('');
  const [students, setStudents] = useState<PickedPerson[]>([]);
  const [picker, setPicker] = useState<PickedPerson | null>(null);
  const [outcome, setOutcome] = useState('');
  const [grade, setGrade] = useState('');
  const [score, setScore] = useState('');
  const [assessedOn, setAssessedOn] = useState('');
  const [reportUrl, setReportUrl] = useState('');
  const [evidence, setEvidence] = useState('');
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [expos, setExpos] = useState<Expo[]>([]);
  const [awards, setAwards] = useState<Award[]>([]);
  const today = new Date().toISOString().slice(0, 10);

  const adopt = (p: SP) => {
    setCategory(p.category ?? '');
    setObjectives(p.objectives ?? '');
    setEndDate(dateInput(p.endDate));
    setStudents((p.students ?? []).map((s) => ({ id: String(s.studentId), name: s.name, detail: s.registerNumber })));
    setOutcome(p.assessment?.outcome ?? '');
    setGrade(p.assessment?.grade ?? '');
    setScore(p.assessment?.score != null ? String(p.assessment.score) : '');
    setAssessedOn(dateInput(p.assessment?.assessedOn));
    setReportUrl(p.reportUrl ?? '');
    setEvidence((p.evidenceUrls ?? []).join('\n'));
    setMeetings((p.progressMeetings ?? []).map((m) => ({ date: dateInput(m.date), mode: m.mode ?? '', notes: m.notes, attendees: (m.attendees ?? []).join(', '), nextSteps: m.nextSteps ?? '' })));
    setExpos((p.expos ?? []).map((e) => ({ event: e.event, date: dateInput(e.date), level: e.level ?? '', result: e.result ?? '' })));
    setAwards((p.awards ?? []).map((a) => ({ title: a.title, awardedBy: a.awardedBy, date: dateInput(a.date), evidenceUrl: a.evidenceUrl ?? '' })));
  };
  useEffect(() => {
    if (!project) return;
    setTab('details');
    adopt(project as SP);
  }, [project]);

  if (!project) return null;
  const ro = !canEdit;

  const matchStudents = async () => {
    try {
      const res = await fundingService.linkStudents(project._id);
      const r = res.data as { linked: number; unmatched: string[]; students?: Array<{ studentId: string; name: string; registerNumber: string }> };
      setStudents((r.students ?? []).map((s) => ({ id: String(s.studentId), name: s.name, detail: s.registerNumber })));
      addToast(r.unmatched.length ? `Matched ${r.linked}. Not in the student list: ${r.unmatched.join(', ')}` : `Matched all ${r.linked} students`, r.unmatched.length ? 'warning' : 'success');
      onSaved?.();
    } catch (e) {
      addToast(formatErrorMessage(e), 'error');
    }
  };

  const save = async () => {
    for (const [i, m] of meetings.entries()) if (!m.date || m.notes.trim().length < 3) return addToast(`Meeting ${i + 1}: give the date and a short note.`, 'error');
    for (const [i, e] of expos.entries()) if (e.event.trim().length < 2 || !e.date) return addToast(`Expo ${i + 1}: give the event and date.`, 'error');
    for (const [i, a] of awards.entries()) if (a.title.trim().length < 2 || a.awardedBy.trim().length < 2 || !a.date) return addToast(`Award ${i + 1}: give the award, who gave it and the date.`, 'error');
    const assessment = { outcome: opt(outcome), grade: opt(grade), score: score.trim() === '' ? undefined : Number(score), assessedOn: opt(assessedOn) };
    setSaving(true);
    try {
      const res = await fundingService.updateStudentProject(project._id, {
        ...(category ? { category } : {}),
        objectives: objectives.trim(),
        endDate: endDate || null,
        studentIds: students.map((s) => s.id),
        assessment,
        reportUrl: reportUrl.trim(),
        evidenceUrls: evidence.split('\n').map((x) => x.trim()).filter(Boolean),
        progressMeetings: meetings.map((m) => ({ date: m.date, ...(m.mode ? { mode: m.mode } : {}), notes: m.notes.trim(), attendees: m.attendees.split(',').map((x) => x.trim()).filter(Boolean), nextSteps: opt(m.nextSteps) })),
        expos: expos.map((e) => ({ event: e.event.trim(), date: e.date, ...(e.level ? { level: e.level } : {}), result: opt(e.result) })),
        awards: awards.map((a) => ({ title: a.title.trim(), awardedBy: a.awardedBy.trim(), date: a.date, evidenceUrl: a.evidenceUrl.trim() })),
      });
      adopt({ ...project, ...res.data } as SP);
      addToast('Project details saved', 'success');
      onSaved?.();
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
      title="Student project: research details"
      size="xl"
      footer={
        <div className="d-flex justify-content-end gap-2 w-100">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {!ro && tab !== 'outcomes' && (
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          )}
        </div>
      }
    >
      <div className="d-flex flex-column gap-3 small">
        <div>
          <div className="fw-bold fs-6">{project.projectTitle}</div>
          <div className="text-muted">
            {project.projectType} · Batch {project.batch} · Guide {project.guide}
          </div>
        </div>
        <ul className="nav nav-tabs" role="tablist">
          {(
            [
              ['details', 'Details & team'],
              ['meetings', `Progress meetings (${meetings.length})`],
              ['expos', `Expos & awards (${expos.length + awards.length})`],
              ['outcomes', 'Outcomes'],
            ] as Array<[Tab, string]>
          ).map(([k, l]) => (
            <li key={k} className="nav-item" role="presentation">
              <button type="button" role="tab" aria-selected={tab === k} className={`nav-link ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
                {l}
              </button>
            </li>
          ))}
        </ul>

        {tab === 'details' && (
          <div className="d-flex flex-column gap-3">
            <div className="row g-2">
              <div className="col-md-4">
                <label className="form-label mb-1" htmlFor="spo-cat">Category</label>
                <select id="spo-cat" className="form-select form-select-sm" value={category} onChange={(e) => setCategory(e.target.value as StudentProjectCategory)} disabled={ro}>
                  <option value="">—</option>
                  {STUDENT_PROJECT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {STUDENT_PROJECT_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label mb-1" htmlFor="spo-end">End date</label>
                <input id="spo-end" type="date" className="form-control form-control-sm" value={endDate} onChange={(e) => setEndDate(e.target.value)} disabled={ro} />
              </div>
              <div className="col-12">
                <label className="form-label mb-1" htmlFor="spo-obj">Objectives</label>
                <textarea id="spo-obj" className="form-control form-control-sm" rows={2} value={objectives} onChange={(e) => setObjectives(e.target.value)} disabled={ro} maxLength={3000} />
              </div>
            </div>

            <section>
              <div className="d-flex justify-content-between align-items-center mb-1 flex-wrap gap-2">
                <h3 className="h6 fw-bold mb-0">Student team</h3>
                {!ro && (project.registerNumbers ?? []).length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => void matchStudents()}>
                    <i className="bi bi-person-check me-1" aria-hidden="true" /> Match register numbers
                  </Button>
                )}
              </div>
              {students.length === 0 && <p className="text-muted mb-2">Not linked to the student list yet{(project.teamMembers ?? []).length ? ` (recorded as: ${project.teamMembers.join(', ')})` : ''}.</p>}
              <div className="d-flex flex-wrap gap-2 mb-2">
                {students.map((s) => (
                  <span key={s.id} className="border rounded px-2 py-1 bg-body-tertiary">
                    {s.name} <span className="text-muted">{s.detail}</span>
                    {!ro && (
                      <button type="button" className="btn btn-link btn-sm p-0 ms-1 text-muted" onClick={() => setStudents(students.filter((x) => x.id !== s.id))} aria-label={`Remove ${s.name}`}>
                        <i className="bi bi-x" aria-hidden="true" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {!ro && (
                <div style={{ maxWidth: 420 }}>
                  <PersonPicker
                    kind="STUDENT"
                    value={picker}
                    onChange={(p) => {
                      if (p && !students.some((s) => s.id === p.id)) setStudents([...students, p]);
                      setPicker(null);
                    }}
                  />
                </div>
              )}
            </section>

            <section>
              <h3 className="h6 fw-bold mb-1">Assessment</h3>
              <div className="row g-2">
                <div className="col-md-6">
                  <input className="form-control form-control-sm" value={outcome} onChange={(e) => setOutcome(e.target.value)} disabled={ro} placeholder="Outcome (e.g. working prototype, paper under review)" aria-label="Assessment outcome" />
                </div>
                <div className="col-md-2 col-4">
                  <input className="form-control form-control-sm" value={grade} onChange={(e) => setGrade(e.target.value)} disabled={ro} placeholder="Grade" aria-label="Grade" maxLength={20} />
                </div>
                <div className="col-md-2 col-4">
                  <input className="form-control form-control-sm" inputMode="decimal" value={score} onChange={(e) => setScore(e.target.value)} disabled={ro} placeholder="Score /100" aria-label="Score out of 100" />
                </div>
                <div className="col-md-2 col-4">
                  <input type="date" max={today} className="form-control form-control-sm" value={assessedOn} onChange={(e) => setAssessedOn(e.target.value)} disabled={ro} aria-label="Assessed on" />
                </div>
              </div>
            </section>

            <div className="row g-2">
              <div className="col-md-6">
                <label className="form-label mb-1" htmlFor="spo-rep">Project report (link)</label>
                <input id="spo-rep" className="form-control form-control-sm" value={reportUrl} onChange={(e) => setReportUrl(e.target.value)} disabled={ro} placeholder="https://…" />
              </div>
              <div className="col-md-6">
                <label className="form-label mb-1" htmlFor="spo-ev">Other evidence (one link per line)</label>
                <textarea id="spo-ev" className="form-control form-control-sm" rows={2} value={evidence} onChange={(e) => setEvidence(e.target.value)} disabled={ro} />
              </div>
            </div>
          </div>
        )}

        {tab === 'meetings' && (
          <div className="d-flex flex-column gap-2">
            <p className="text-muted mb-0">Project and research mentoring meetings. Ordinary mentoring sessions stay under Student Mentoring.</p>
            {meetings.map((m, i) => {
              const set = (p: Partial<Meeting>) => setMeetings(meetings.map((x, j) => (j === i ? { ...x, ...p } : x)));
              return (
                <div key={i} className="border rounded p-2">
                  <div className="row g-2">
                    <div className="col-md-2 col-6">
                      <input type="date" max={today} className="form-control form-control-sm" value={m.date} onChange={(e) => set({ date: e.target.value })} disabled={ro} aria-label={`Meeting ${i + 1} date`} />
                    </div>
                    <div className="col-md-2 col-6">
                      <select className="form-select form-select-sm" value={m.mode} onChange={(e) => set({ mode: e.target.value as Meeting['mode'] })} disabled={ro} aria-label={`Meeting ${i + 1} mode`}>
                        <option value="">Mode</option>
                        <option value="IN_PERSON">In person</option>
                        <option value="ONLINE">Online</option>
                      </select>
                    </div>
                    <div className="col">
                      <input className="form-control form-control-sm" value={m.attendees} onChange={(e) => set({ attendees: e.target.value })} disabled={ro} placeholder="Attended (register numbers, comma separated)" aria-label={`Meeting ${i + 1} attendees`} />
                    </div>
                    {!ro && (
                      <div className="col-auto">
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setMeetings(meetings.filter((_, j) => j !== i))} aria-label={`Remove meeting ${i + 1}`}>
                          <i className="bi bi-trash" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    <div className="col-md-7">
                      <textarea className="form-control form-control-sm" rows={2} value={m.notes} onChange={(e) => set({ notes: e.target.value })} disabled={ro} placeholder="What was discussed" aria-label={`Meeting ${i + 1} notes`} />
                    </div>
                    <div className="col-md-5">
                      <textarea className="form-control form-control-sm" rows={2} value={m.nextSteps} onChange={(e) => set({ nextSteps: e.target.value })} disabled={ro} placeholder="Next steps" aria-label={`Meeting ${i + 1} next steps`} />
                    </div>
                  </div>
                </div>
              );
            })}
            {!ro && (
              <div>
                <Button size="sm" variant="outline" onClick={() => setMeetings([...meetings, { date: today, mode: '', notes: '', attendees: '', nextSteps: '' }])}>
                  <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add meeting
                </Button>
              </div>
            )}
          </div>
        )}

        {tab === 'expos' && (
          <div className="d-flex flex-column gap-3">
            <section>
              <h3 className="h6 fw-bold mb-2">Expo participation</h3>
              {expos.map((x, i) => {
                const set = (p: Partial<Expo>) => setExpos(expos.map((y, j) => (j === i ? { ...y, ...p } : y)));
                return (
                  <div key={i} className="row g-2 mb-2">
                    <div className="col-md-4">
                      <input className="form-control form-control-sm" value={x.event} onChange={(e) => set({ event: e.target.value })} disabled={ro} placeholder="Event" aria-label={`Expo ${i + 1} event`} />
                    </div>
                    <div className="col-md-2">
                      <input type="date" max={today} className="form-control form-control-sm" value={x.date} onChange={(e) => set({ date: e.target.value })} disabled={ro} aria-label={`Expo ${i + 1} date`} />
                    </div>
                    <div className="col-md-2">
                      <select className="form-select form-select-sm" value={x.level} onChange={(e) => set({ level: e.target.value })} disabled={ro} aria-label={`Expo ${i + 1} level`}>
                        <option value="">Level</option>
                        {EXPO_LEVELS.map((l) => (
                          <option key={l} value={l}>
                            {LEVEL_LABELS[l]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col">
                      <input className="form-control form-control-sm" value={x.result} onChange={(e) => set({ result: e.target.value })} disabled={ro} placeholder="Result (e.g. First prize)" aria-label={`Expo ${i + 1} result`} />
                    </div>
                    {!ro && (
                      <div className="col-auto">
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setExpos(expos.filter((_, j) => j !== i))} aria-label={`Remove expo ${i + 1}`}>
                          <i className="bi bi-trash" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {!ro && (
                <Button size="sm" variant="outline" onClick={() => setExpos([...expos, { event: '', date: today, level: '', result: '' }])}>
                  <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add expo
                </Button>
              )}
            </section>
            <section>
              <h3 className="h6 fw-bold mb-2">Awards</h3>
              {awards.map((x, i) => {
                const set = (p: Partial<Award>) => setAwards(awards.map((y, j) => (j === i ? { ...y, ...p } : y)));
                return (
                  <div key={i} className="row g-2 mb-2">
                    <div className="col-md-4">
                      <input className="form-control form-control-sm" value={x.title} onChange={(e) => set({ title: e.target.value })} disabled={ro} placeholder="Award" aria-label={`Award ${i + 1}`} />
                    </div>
                    <div className="col-md-3">
                      <input className="form-control form-control-sm" value={x.awardedBy} onChange={(e) => set({ awardedBy: e.target.value })} disabled={ro} placeholder="Awarded by" aria-label={`Award ${i + 1} body`} />
                    </div>
                    <div className="col-md-2">
                      <input type="date" max={today} className="form-control form-control-sm" value={x.date} onChange={(e) => set({ date: e.target.value })} disabled={ro} aria-label={`Award ${i + 1} date`} />
                    </div>
                    <div className="col">
                      <input className="form-control form-control-sm" value={x.evidenceUrl} onChange={(e) => set({ evidenceUrl: e.target.value })} disabled={ro} placeholder="Certificate link" aria-label={`Award ${i + 1} evidence`} />
                    </div>
                    {!ro && (
                      <div className="col-auto">
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setAwards(awards.filter((_, j) => j !== i))} aria-label={`Remove award ${i + 1}`}>
                          <i className="bi bi-trash" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {!ro && (
                <Button size="sm" variant="outline" onClick={() => setAwards([...awards, { title: '', awardedBy: '', date: today, evidenceUrl: '' }])}>
                  <i className="bi bi-plus-lg me-1" aria-hidden="true" /> Add award
                </Button>
              )}
            </section>
          </div>
        )}

        {tab === 'outcomes' && (
          <>
            <p className="text-muted mb-0">Link the students&apos; publications, patents and prototypes from this project. The guide is recorded as supervisor, not as an author.</p>
            <LinkedOutcomesPanel kind="STUDENT_PROJECT" id={project._id} />
          </>
        )}
      </div>
    </Modal>
  );
};
