/**
 * DEMO DATA FOR THE ADDENDUM FEATURES (development databases only)
 *
 *   npm run seed:addendum-demo -- --tenant demo            (shows what it would do)
 *   npm run seed:addendum-demo -- --tenant demo --apply    (adds it)
 *
 * Gives the newer screens something to show, going through the same services (and approvals)
 * a real user would:
 *   - an appraisal policy, recommended by the Dean and approved by the Principal;
 *   - the NBA accreditation starter mapping, put in use by the Principal;
 *   - three verified projects marked as seed grants, and verified papers linked to verified
 *     projects (so the funded / seed-funded paper classes have members);
 *   - a published institution activity form with entries in every state (verified by the HoD);
 *   - institution and CSE targets for 2026-2027 on the targets tracker;
 *   - draft period reports for reporting periods that have ended (left for approval).
 *
 * Re-runnable: everything it creates is tagged devSeed.batchId = "addendum-demo" and the
 * previous batch is removed first. `npm run seed:clean` removes it too. The seed-grant marks
 * and links are made on existing projects/papers; the same ones are chosen on every run.
 */
import './dev-seed/requireDevEnvironment.js';
import { Types } from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { DevSeedRecord } from './dev-seed/registry.js';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Project } from '../models/Project.js';
import { Publication } from '../models/Publication.js';
import { ResearchLink } from '../models/ResearchLink.js';
import { AppraisalPolicy } from '../models/AppraisalPolicy.js';
import { AccreditationTemplate } from '../models/AccreditationTemplate.js';
import { ActivityForm, ActivityEntry } from '../models/ActivityForm.js';
import { ReportSnapshot } from '../models/ReportSnapshot.js';
import { DepartmentTarget } from '../models/DepartmentTarget.js';
import { Notification } from '../models/Notification.js';
import { Department } from '../models/Department.js';
import { performanceTrackerService, targetInput } from '../services/performance-tracker.service.js';
import { appraisalPolicyService, policyInput } from '../services/appraisal-policy.service.js';
import { accreditationService } from '../services/accreditation.service.js';
import { researchLinkService } from '../services/research-link.service.js';
import { customActivityService, formInput, entryInput } from '../services/custom-activity.service.js';
import { reportScheduleService, scheduleInput } from '../services/report-schedule.service.js';
import type { AuthenticatedUser } from '../types/index.js';

const BATCH_ID = 'addendum-demo';
const APPLY = process.argv.includes('--apply');
const POLICY_NAME = 'Faculty Performance Index (demo)';
const FORM_NAME = 'Industry visit coordination';

async function tag(model: any, ids: Types.ObjectId[]) {
  if (!ids.length) return;
  const seededAt = new Date();
  await model.collection.updateMany({ _id: { $in: ids } }, { $set: { devSeed: { isDevSeed: true, batchId: BATCH_ID, seededAt } } });
  await DevSeedRecord.bulkWrite(
    ids.map((documentId) => ({
      updateOne: { filter: { collectionName: model.collection.collectionName, documentId }, update: { $set: { batchId: BATCH_ID, seededAt } }, upsert: true },
    }))
  );
}

async function actor(email: string): Promise<AuthenticatedUser> {
  const u = await User.findOne({ email }).lean();
  if (!u) throw new Error(`Demo account ${email} not found`);
  return {
    id: String(u._id),
    employeeId: u.employeeId,
    name: u.name,
    email: u.email,
    role: u.role,
    departmentId: u.departmentId ? String(u.departmentId) : undefined,
    status: u.status,
  } as AuthenticatedUser;
}

async function removePreviousBatch() {
  const byTag = { 'devSeed.batchId': BATCH_ID };
  const out: Record<string, number> = {};
  // Notifications that point at the drafts about to be removed (and any left pointing nowhere)
  const keep = (await ReportSnapshot.find({ 'devSeed.batchId': { $ne: BATCH_ID } }).select('_id').lean()).map((x) => `/portal/report-snapshots?open=${x._id}`);
  out['draft notifications'] = (await Notification.deleteMany({ actionUrl: { $regex: '^/portal/report-snapshots\\?open=', $nin: keep }, title: /^Draft report ready:/ })).deletedCount;
  for (const [name, model] of [
    ['appraisal policies', AppraisalPolicy],
    ['accreditation templates', AccreditationTemplate],
    ['activity entries', ActivityEntry],
    ['activity forms', ActivityForm],
    ['research links', ResearchLink],
    ['report drafts', ReportSnapshot],
    ['targets', DepartmentTarget],
  ] as const) {
    out[name] = (await (model as any).collection.deleteMany(byTag)).deletedCount;
  }
  await DevSeedRecord.deleteMany({ batchId: BATCH_ID });
  return out;
}

const policy = () =>
  policyInput.parse({
    name: POLICY_NAME,
    scheme: 'FPI',
    effectiveFrom: '2026-06-01',
    description: 'Demonstration policy: marks for research, teaching and service from verified records. Not an official scheme.',
    rounding: { decimals: 2, mode: 'ROUND' },
    totalCap: 100,
    categories: [
      { key: 'RESEARCH', label: 'Research and development', cap: 50, order: 1 },
      { key: 'TEACHING', label: 'Teaching and learning', cap: 35, order: 2 },
      { key: 'SERVICE', label: 'Institutional service', cap: 15, order: 3 },
    ],
    rules: [
      { key: 'PAPERS', label: 'Indexed papers', categoryKey: 'RESEARCH', metric: 'PUBLICATIONS', measure: 'COUNT', filter: { indexing: ['SCOPUS', 'WEB_OF_SCIENCE', 'SCI', 'SCIE'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 5 }, roleCredit: { CO_AUTHOR: 0.5 }, cap: 25, sign: 'ADD' },
      { key: 'FUNDED_PAPERS', label: 'Papers from funded projects', categoryKey: 'RESEARCH', metric: 'PUBLICATIONS', measure: 'COUNT', filter: { fundingClasses: ['FUNDED'] }, scoring: { mode: 'PROPORTIONAL', perUnit: 2 }, cap: 6, sign: 'ADD' },
      { key: 'GRANTS', label: 'Grant amount (per ₹1 lakh)', categoryKey: 'RESEARCH', metric: 'PROJECTS', measure: 'AMOUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 1, unitSize: 100000 }, cap: 15, sign: 'ADD' },
      { key: 'PATENTS', label: 'Patents', categoryKey: 'RESEARCH', metric: 'PATENTS', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 5 }, cap: 10, sign: 'ADD' },
      { key: 'FEEDBACK', label: 'Student feedback', categoryKey: 'TEACHING', metric: 'STUDENT_FEEDBACK', measure: 'VALUE', filter: {}, scoring: { mode: 'SLAB', slabs: [{ from: 0, to: 59.99, marks: 0 }, { from: 60, to: 74.99, marks: 10 }, { from: 75, to: 89.99, marks: 18 }, { from: 90, marks: 25 }] }, sign: 'ADD' },
      { key: 'COURSES', label: 'Courses and certifications', categoryKey: 'TEACHING', metric: 'COURSES', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 2 }, cap: 10, sign: 'ADD' },
      { key: 'EVENTS', label: 'Webinars, training and events', categoryKey: 'SERVICE', metric: 'ACTIVITIES', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 1 }, cap: 8, sign: 'ADD' },
      { key: 'OTHER_ACTIVITIES', label: 'Institution activity forms', categoryKey: 'SERVICE', metric: 'CUSTOM_ACTIVITIES', measure: 'COUNT', filter: {}, scoring: { mode: 'PROPORTIONAL', perUnit: 2 }, cap: 7, sign: 'ADD' },
    ],
    targets: [
      { key: 'MIN_ALL', label: 'At least 40 marks', minMarks: 40, scope: {} },
      { key: 'SENIOR', label: 'At least 60 marks (10+ years)', minMarks: 60, scope: { minExperienceYears: 10 } },
      { key: 'RESEARCH_MIN', label: 'At least 15 research marks', categoryKey: 'RESEARCH', minMarks: 15, scope: {} },
    ],
  });

const form = () =>
  formInput.parse({
    name: FORM_NAME,
    description: 'Industrial visits a faculty member organised or accompanied students on.',
    category: 'STUDENT_SUPPORT',
    evidenceRequired: false,
    hoursFieldKey: 'duration_hours',
    fields: [
      { key: 'company', label: 'Company / organisation', type: 'TEXT', required: true },
      { key: 'visit_type', label: 'Role', type: 'SELECT', options: ['Organised', 'Accompanied'], required: true },
      { key: 'students', label: 'Students', type: 'NUMBER', required: true },
      { key: 'duration_hours', label: 'Duration (hours)', type: 'NUMBER' },
      { key: 'report_link', label: 'Visit report link', type: 'LINK', help: 'Optional' },
    ],
  });

const VISITS = [
  { company: 'Larsen & Toubro, Coimbatore', role: 'Organised', students: 58, hours: 6, days: 120, end: 'VERIFY' },
  { company: 'Roots Industries', role: 'Accompanied', students: 42, hours: 5, days: 95, end: 'VERIFY' },
  { company: 'ELGI Equipments', role: 'Organised', students: 61, hours: 6, days: 70, end: 'VERIFY' },
  { company: 'Tidel Park, Coimbatore', role: 'Accompanied', students: 35, hours: 4, days: 40, end: 'SUBMIT' },
  { company: 'Pricol Ltd.', role: 'Organised', students: 50, hours: 5, days: 25, end: 'RETURN' },
  { company: 'Shanthi Gears', role: 'Accompanied', students: 38, hours: 4, days: 10, end: 'DRAFT' },
] as const;

async function main() {
  await connectDatabase();
  try {
    const [principal, dean] = await Promise.all([actor('principal@college.edu'), actor('dean.acad@college.edu')]);

    // Verified projects with verified papers by the same investigator, chosen the same way every run
    const projects = await Project.find({ verificationStatus: 'VERIFIED', status: { $in: ['SANCTIONED', 'ONGOING', 'COMPLETED'] } })
      .sort({ _id: 1 })
      .select('title facultyId grantCategory status sanctionedAmount')
      .lean();
    const pairs: Array<{ project: (typeof projects)[number]; papers: Types.ObjectId[] }> = [];
    for (const p of projects) {
      if (!p.facultyId) continue;
      // Links point at the shared (canonical) paper, which every co-author's claim belongs to
      const papers = await Publication.find({ facultyId: p.facultyId, verificationStatus: 'VERIFIED', canonicalId: { $exists: true, $ne: null } }).sort({ _id: 1 }).limit(2).select('canonicalId').lean();
      const canon = [...new Set(papers.map((x) => String(x.canonicalId)))].map((id) => new Types.ObjectId(id));
      if (canon.length) pairs.push({ project: p, papers: canon });
      if (pairs.length === 6) break;
    }
    // Prefer projects that have linked papers, so seed-funded papers show up too
    const seedProjects = [...pairs.map((x) => x.project), ...projects.filter((p) => !pairs.some((x) => String(x.project._id) === String(p._id)))].slice(0, 3);
    const faculty = await Faculty.find({ departmentId: { $exists: true } }).sort({ _id: 1 }).select('userId departmentId name').lean();
    const formAuthors: AuthenticatedUser[] = [];
    for (const f of faculty) {
      const u = await User.findOne({ _id: f.userId, role: 'FACULTY', status: 'ACTIVE' }).select('email').lean();
      if (u && formAuthors.length < VISITS.length) formAuthors.push(await actor(u.email));
    }
    const due = await reportScheduleService.run({ dryRun: true, user: dean });
    // Whole-institution drafts only, so the approvers are not flooded with one per department
    due.planned = due.planned.filter((p) => !p.departmentId);

    console.log(`\nDemo data for the addendum features${APPLY ? '' : ' (dry run: pass --apply to write)'}`);
    console.log(`  Appraisal policy "${POLICY_NAME}": recommended by ${dean.name}, approved by ${principal.name}`);
    console.log(`  NBA accreditation starter mapping, put in use by ${principal.name}`);
    console.log(`  Seed grants: ${seedProjects.map((p) => `"${p.title}"`).join('; ') || 'none found'}`);
    console.log(`  Paper-project links: ${pairs.reduce((n, x) => n + x.papers.length, 0)} papers on ${pairs.length} projects`);
    console.log(`  Activity form "${FORM_NAME}" with ${Math.min(VISITS.length, formAuthors.length)} entries`);
    console.log('  Targets for 2026-2027: 5 for the whole institution, 3 for CSE');
    console.log(`  Draft period reports: ${due.planned.length} (${due.planned.map((p) => `${p.periodName} · ${p.scope}`).join('; ') || 'no period has ended recently'})`);
    if (!APPLY) return;

    const removed = await removePreviousBatch();
    console.log('\nRemoved previous demo batch:', JSON.stringify(removed));

    // 1. Appraisal policy (two-person: the Dean recommends, the Principal approves)
    const p = await appraisalPolicyService.create(policy(), dean);
    await appraisalPolicyService.recommend(String(p._id), 'Demo policy ready for approval', dean);
    await appraisalPolicyService.approve(String(p._id), 'Approved for the demonstration institute', principal);
    await tag(AppraisalPolicy, [p._id as Types.ObjectId]);
    console.log('  ✓ appraisal policy approved');

    // 2. Accreditation mapping from the NBA starter
    const t = await accreditationService.fromStarter('NBA_UG_ENGG_C5', dean);
    await accreditationService.activate(String(t._id), 'In use for the demo', principal);
    await tag(AccreditationTemplate, [t._id as Types.ObjectId]);
    console.log('  ✓ NBA mapping in use');

    // 3. Seed grants and paper-project links
    await Project.updateMany({ _id: { $in: seedProjects.map((x) => x._id) } }, { $set: { grantCategory: 'SEED' } });
    const linkIds: Types.ObjectId[] = [];
    for (const { project, papers } of pairs) {
      for (const paper of papers) {
        try {
          const l = await researchLinkService.link({ sourceKind: 'PROJECT', sourceId: String(project._id), outcomeKind: 'PUBLICATION', outcomeId: String(paper) }, principal);
          linkIds.push(l._id as Types.ObjectId);
        } catch (e) {
          // A link made by hand earlier stays as it is
          if (!(e instanceof Error && /already linked/i.test(e.message))) throw e;
        }
      }
    }
    await tag(ResearchLink, linkIds);
    console.log(`  ✓ ${seedProjects.length} seed grants, ${linkIds.length} paper-project links`);

    // 4. Activity form and entries in every state
    const f = await customActivityService.createForm(form(), dean);
    await customActivityService.setStatus(String(f._id), 'PUBLISHED', dean);
    await tag(ActivityForm, [f._id as Types.ObjectId]);
    const entryIds: Types.ObjectId[] = [];
    for (let i = 0; i < Math.min(VISITS.length, formAuthors.length); i++) {
      const v = VISITS[i];
      const who = formAuthors[i];
      const date = new Date(Date.now() - v.days * 86400000).toISOString().slice(0, 10);
      const e = await customActivityService.createEntry(
        entryInput.parse({ formId: String(f._id), title: `Industrial visit to ${v.company}`, date, values: { company: v.company, visit_type: v.role, students: v.students, duration_hours: v.hours }, submit: v.end !== 'DRAFT' }),
        who
      );
      entryIds.push(e._id as Types.ObjectId);
      if (v.end === 'VERIFY' || v.end === 'RETURN') {
        const hod = await User.findOne({ role: 'HOD', departmentId: who.departmentId, status: 'ACTIVE' }).select('email').lean();
        const reviewer = hod ? await actor(hod.email) : dean;
        await customActivityService.reviewEntry(String(e._id), v.end === 'VERIFY' ? { action: 'VERIFY', comment: 'Checked against the visit report' } : { action: 'RETURN', comment: 'Please add the number of students who attended' }, reviewer);
      }
    }
    await tag(ActivityEntry, entryIds);
    console.log(`  ✓ activity form published with ${entryIds.length} entries`);

    // 5. Targets on the tracker (set by the Principal for the institution, the Dean for CSE)
    const AY = '2026-2027';
    const cse = await Department.findOne({ code: 'CSE' }).select('_id').lean();
    const goals: Array<[string | null, string, Record<string, unknown>, number, AuthenticatedUser]> = [
      [null, 'Publications', { metric: 'PUBLICATIONS', filter: {}, aggregate: 'COUNT_UNIQUE' }, 60, principal],
      [null, 'Scopus / Web of Science papers', { metric: 'PUBLICATIONS', filter: { indexing: ['SCOPUS', 'WEB_OF_SCIENCE', 'SCI', 'SCIE'] }, aggregate: 'COUNT_UNIQUE' }, 40, principal],
      [null, 'Research funding sanctioned (₹)', { metric: 'PROJECTS', filter: {}, aggregate: 'SUM_AMOUNT' }, 15000000, principal],
      [null, 'Patents', { metric: 'PATENTS', filter: {}, aggregate: 'COUNT_UNIQUE' }, 6, principal],
      [null, 'Conferences, FDPs and talks', { metric: 'ACTIVITIES', filter: {}, aggregate: 'COUNT_CLAIMS' }, 60, principal],
      [cse ? String(cse._id) : null, 'CSE publications', { metric: 'PUBLICATIONS', filter: {}, aggregate: 'COUNT_UNIQUE' }, 20, dean],
      [cse ? String(cse._id) : null, 'CSE funding sanctioned (₹)', { metric: 'PROJECTS', filter: {}, aggregate: 'SUM_AMOUNT' }, 5000000, dean],
      [cse ? String(cse._id) : null, 'CSE courses and certifications', { metric: 'COURSES', filter: {}, aggregate: 'COUNT_CLAIMS' }, 30, dean],
    ];
    const targetIds: Types.ObjectId[] = [];
    for (const [departmentId, label, spec, target, by] of goals) {
      if (departmentId === null && label.startsWith('CSE')) continue;
      const t = await performanceTrackerService.createTarget(targetInput.parse({ academicYear: AY, departmentId, label, ...spec, target }), by);
      targetIds.push(t._id as Types.ObjectId);
    }
    await tag(DepartmentTarget, targetIds);
    console.log(`  ✓ ${targetIds.length} targets set for ${AY}`);

    // 6. Draft reports for ended periods (approval stays with the Dean / Principal)
    const before = new Set((await ReportSnapshot.find({}).select('_id').lean()).map((s) => String(s._id)));
    // The schedule is saved for the whole institution but stays switched off (nothing runs daily)
    await reportScheduleService.update(scheduleInput.parse({ enabled: false, periodTypes: ['QUARTER'], scope: 'INSTITUTION', daysAfterEnd: 7 }), dean);
    const r = await reportScheduleService.run({ dryRun: false, user: dean });
    const made = (await ReportSnapshot.find({}).select('_id').lean()).filter((s) => !before.has(String(s._id))).map((s) => s._id as Types.ObjectId);
    await tag(ReportSnapshot, made);
    console.log(`  ✓ ${r.prepared} draft period reports prepared${r.failed.length ? ` (${r.failed.length} failed: ${r.failed.join('; ')})` : ''}`);
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
