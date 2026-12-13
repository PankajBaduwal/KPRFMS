// PHASE 83 — RESEARCH RECORDS (requirements addendum, phase 2)
// Shared publication records (one per paper, linked to each author's own claim), author and
// student links, DOI and title deduplication, separate indexing databases, collaboration classes,
// supervised student papers, structured patent inventors and copyright contributors with
// deduplication, and Scopus / Web of Science citation profiles kept apart.
import './dev-seed/requireDevEnvironment.js';
import mongoose, { Types } from 'mongoose';
import path from 'path';
import dotenv from 'dotenv';
import { User } from '../models/User.js';
import { Faculty } from '../models/Faculty.js';
import { Department } from '../models/Department.js';
import { Program } from '../models/Program.js';
import { Publication } from '../models/Publication.js';
import { CanonicalPublication } from '../models/CanonicalPublication.js';
import { Patent } from '../models/Patent.js';
import { Copyright } from '../models/Copyright.js';
import { CitationProfile } from '../models/CitationProfile.js';
import { ApprovalHistory } from '../models/ApprovalHistory.js';
import { AuditLog } from '../models/AuditLog.js';
import { Student } from '../models/Student.js';
import { PartnerInstitution } from '../models/PartnerInstitution.js';
import { runInTenant, type TenantContext } from '../tenancy/context.js';
import { tenantDbName } from '../tenancy/dbNames.js';
import { generateToken } from '../utils/jwt.js';
import { hashPassword } from '../utils/password.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
const ROOT = process.env.TEST_API_ROOT || 'http://localhost:5055/api';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/kpriet-fms';

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: unknown) {
  if (ok) {
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
    failed++;
  }
}

const A: TenantContext = { code: 'testa', dbName: tenantDbName('testa'), institutionId: '' };
const inA = <R>(fn: () => Promise<R>) => runInTenant(A, fn);

async function call(tenant: string, p: string, method = 'GET', token?: string, body?: unknown) {
  const res = await fetch(`${ROOT}/t/${tenant}${p}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, data };
}
const a = (p: string, method = 'GET', token?: string, body?: unknown) => call('testa', p, method, token, body);

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return { user: u, token: generateToken({ id: String(u._id), email: u.email, role: u.role, departmentId: u.departmentId ? String(u.departmentId) : undefined } as any) };
  });
}

// Test papers live in an academic year nothing else uses, so summary counts are exact
const AY = '2031-2032';
const PUB_DATE = '2031-08-15';

async function run() {
  console.log('================================================================');
  console.log('  PHASE 83 — RESEARCH RECORDS: SHARED PAPERS, AUTHORS, DEDUP, INVENTORS, CITATIONS');
  console.log('================================================================');
  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const created = { users: [] as Types.ObjectId[], faculty: [] as Types.ObjectId[], programs: [] as Types.ObjectId[], students: [] as Types.ObjectId[], partners: [] as Types.ObjectId[] };

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: 'CSE' }).lean();
    const ece = await Department.findOne({ code: 'ECE' }).lean();
    if (!cse || !ece) throw new Error('Seed departments CSE/ECE missing');
    const facAUser = await User.findOne({ email: 'faculty.cse@college.edu' }).lean();
    const facA = await Faculty.findOne({ userId: facAUser!._id }).lean();
    const pw = await hashPassword(`P83#Pw${stamp}!`);
    const mk = async (code: string, name: string, dept: typeof cse) => {
      const u = await User.create({ employeeId: `P83${code}${stamp}`, name, email: `p83.${code.toLowerCase()}.${stamp}@college.edu`, role: 'FACULTY', status: 'ACTIVE', departmentId: dept!._id, passwordHash: pw, lastLogin: new Date(), emailVerified: true } as any);
      const f = await Faculty.create({ userId: u._id, departmentId: dept!._id, employeeId: u.employeeId, name, designation: 'Assistant Professor' } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    const b = await mk('B', `Dr. P83 Bala ${stamp}`, cse);
    const e = await mk('E', `Dr. P83 Esther ${stamp}`, ece);
    const prog = await Program.create({ name: 'P83 B.E. CSE', code: `P83CSE${stamp}`, departmentId: cse._id, departmentCode: 'CSE', degreeLevel: 'UG', durationYears: 4, totalSemesters: 8 });
    created.programs.push(prog._id);
    const st = await Student.create({ registerNumber: `P83S${stamp}`, name: `P83 Student ${stamp}`, programId: prog._id, programCode: prog.code, departmentId: cse._id, batch: '2028-2032', admissionYear: 2028, status: 'ACTIVE' } as any);
    const st2 = await Student.create({ registerNumber: `P83T${stamp}`, name: `P83 Student Two ${stamp}`, programId: prog._id, programCode: prog.code, departmentId: cse._id, batch: '2028-2032', admissionYear: 2028, status: 'ACTIVE' } as any);
    created.students.push(st._id, st2._id);
    const us = await PartnerInstitution.create({ name: `P83 Foreign University ${stamp}`, normalizedName: `p83 foreign university ${stamp}`, type: 'FOREIGN_UNIVERSITY', country: 'US', qsRankings: [{ edition: 2026, rank: 80 }] } as any);
    const ind = await PartnerInstitution.create({ name: `P83 Industry ${stamp}`, normalizedName: `p83 industry ${stamp}`, type: 'INDUSTRY', country: 'IN', qsRankings: [] } as any);
    created.partners.push(us._id, ind._id);
    return { cse, ece, facAUser: facAUser!, facA: facA!, b, e, st, st2, us, ind };
  });

  const admin = await tokenIn(A, { email: 'admin@college.edu' });
  const dean = await tokenIn(A, { email: 'dean.acad@college.edu' });
  const hod = await tokenIn(A, { email: 'hod.cse@college.edu' });
  const facA = await tokenIn(A, { email: 'faculty.cse@college.edu' });
  const facB = await tokenIn(A, { _id: fx.b.u._id });
  const facE = await tokenIn(A, { _id: fx.e.u._id });
  const id = (x: unknown) => String(x);
  const doi1 = `10.5555/p83.${stamp}.one`;
  const doi2 = `10.5555/p83.${stamp}.two`;

  const base = (title: string, extra: Record<string, unknown> = {}) => ({
    title,
    publicationType: 'JOURNAL',
    journalOrConference: 'P83 Journal of Tests',
    publicationDate: PUB_DATE,
    academicYear: AY,
    ...extra,
  });
  const summary = async () => (await a(`/research-records/summary?academicYear=${AY}`, 'GET', admin.token)).data?.data;
  const pendingSummary = async () => (await a(`/research-records/summary?academicYear=${AY}&includePending=true`, 'GET', admin.token)).data?.data;

  try {
    // ================================================================
    console.log('\n--- One shared record per paper, with linked authors ---');
    const authors1 = [
      { kind: 'FACULTY', facultyId: id(fx.facA._id), isCorresponding: true },
      { kind: 'FACULTY', facultyId: id(fx.e.f._id) },
      { kind: 'STUDENT', studentId: id(fx.st._id) },
      { kind: 'EXTERNAL', name: 'Prof. Jane Roe', affiliations: [{ name: 'Foreign Univ', partnerInstitutionId: id(fx.us._id) }], orcid: '0000-0002-1825-0097' },
    ];
    const indexing1 = [
      { database: 'SCIE', quartile: 'Q1', quartileSource: 'JCR', subjectCategory: 'Computer Science, AI', rankingYear: 2030, impactFactor: 4.2 },
      { database: 'SCOPUS', quartile: 'Q1', quartileSource: 'SJR', citeScore: 7.1 },
    ];
    const p1 = await a('/publications', 'POST', facA.token, base(`P83 Joint Paper ${stamp}`, { doi: doi1, authors: authors1, indexingEntries: indexing1 }));
    assert(p1.status === 201 && p1.data?.data?.sharedRecord?.linkedToExisting === false, 'Recording a new paper creates its shared record', p1.data);
    const claimA = p1.data?.data;
    assert(claimA?.indexing === 'SCIE' && claimA?.quartile === 'Q1' && claimA?.impactFactor === 4.2, 'The older single indexing fields are filled from the best database', { i: claimA?.indexing, q: claimA?.quartile, f: claimA?.impactFactor });
    assert(claimA?.authorPosition === 'FIRST_AUTHOR' && claimA?.numberOfAuthors === 4, 'Author position and count come from the author list', { pos: claimA?.authorPosition, n: claimA?.numberOfAuthors });

    const rec1 = await a(`/research-records/by-claim/${claimA?._id}`, 'GET', facA.token);
    const r1 = rec1.data?.data;
    const canonId = r1?._id;
    assert(rec1.status === 200 && r1?.authors?.length === 4, 'The shared record lists all four authors in order', r1?.authors?.map((x: any) => x.name));
    assert(r1?.authors?.[1]?.confirmation === 'PENDING' && r1?.authors?.[0]?.confirmation === 'CONFIRMED', 'A listed colleague who has not recorded it yet is pending confirmation', r1?.authors?.map((x: any) => x.confirmation));
    assert(r1?.authors?.[2]?.registerNumber === `P83S${stamp}` && r1?.authors?.[2]?.batch === '2028-2032', 'Student authors carry register number, programme and batch', r1?.authors?.[2]);
    const tags: string[] = r1?.collaborationTags ?? [];
    assert(['FACULTY_STUDENT', 'INTER_DEPARTMENTAL', 'INTERNATIONAL'].every((t) => tags.includes(t)) && !tags.includes('FACULTY_ONLY'), 'Collaboration classes are worked out from the authors', tags);
    assert(r1?.indexing?.length === 2 && r1.indexing.map((x: any) => x.database).join() === 'SCIE,SCOPUS', 'SCIE and Scopus are kept as separate entries', r1?.indexing);
    assert((r1?.departmentIds ?? []).length === 2, 'The paper belongs to both CSE and ECE', r1?.departmentIds);

    const conf = await a('/research-records/confirmations', 'GET', facE.token);
    assert(conf.status === 200 && conf.data.data.some((x: any) => x._id === canonId), 'The ECE colleague sees the paper waiting for their confirmation', conf.data?.data?.length);
    const notClaimant = await a(`/research-records/${canonId}`, 'PUT', facE.token, { venue: 'Changed' });
    assert(notClaimant.status === 403, 'A listed author who has not recorded the paper cannot edit it', notClaimant.status);

    console.log('\n--- DOI matching links the second claimant to the same record ---');
    const p2 = await a('/publications', 'POST', facB.token, base(`a slightly different title ${stamp}`, { doi: `https://doi.org/${doi1.toUpperCase()}`, authorPosition: 'CO_AUTHOR' }));
    const claimB = p2.data?.data;
    assert(p2.status === 201 && claimB?.sharedRecord?.linkedToExisting === true && claimB?.sharedRecord?.canonicalId === canonId, 'The same DOI (any spelling) links to the existing record', claimB?.sharedRecord);
    assert(claimB?.title === `P83 Joint Paper ${stamp}`, 'The second claim takes the shared title, not the retyped one', claimB?.title);
    const rec1b = (await a(`/research-records/${canonId}`, 'GET', facB.token)).data?.data;
    assert(rec1b?.authors?.length === 5 && rec1b.authors[4].facultyId?._id === id(fx.b.f._id) && rec1b.authors[4].confirmation === 'CONFIRMED', 'The second claimant is added to the author list', rec1b?.authors?.map((x: any) => x.name));
    const again = await a('/publications', 'POST', facA.token, base(`P83 Joint Paper ${stamp}`, { doi: doi1 }));
    assert(again.status === 409 && again.data?.code === 'DUPLICATE_CLAIM', 'A faculty member cannot record the same paper twice', again.data);

    const confirmed = await a(`/research-records/${canonId}/confirm`, 'POST', facE.token);
    const claimE = confirmed.data?.data;
    assert(confirmed.status === 201 && claimE?.verificationStatus === 'DRAFT' && claimE?.authorPosition === 'SECOND_AUTHOR' && claimE?.academicYear === AY, 'Confirming adds the paper to their records as a draft, at their position', claimE);
    const confirmAgain = await a(`/research-records/${canonId}/confirm`, 'POST', facE.token);
    assert(confirmAgain.status === 409, 'Confirming twice is refused', confirmAgain.status);

    console.log('\n--- Counted once institution-wide, shown in each profile ---');
    for (const [c, t] of [
      [claimA, facA.token],
      [claimB, facB.token],
    ] as const) {
      await a(`/publications/${c._id}/submit`, 'POST', t);
      await a(`/approvals/PUBLICATION/${c._id}/approve`, 'POST', hod.token, { comments: 'ok' });
    }
    await a(`/publications/${claimE._id}/submit`, 'POST', facE.token);
    await a(`/approvals/PUBLICATION/${claimE._id}/approve`, 'POST', dean.token, { comments: 'ok' });
    const s1 = await summary();
    assert(s1?.publications?.unique === 1 && s1?.publications?.profileEntries === 3, 'Three verified profile entries are one publication', { u: s1?.publications?.unique, e: s1?.publications?.profileEntries });
    const byDept = Object.fromEntries((s1?.publications?.byDepartment ?? []).map((d: any) => [d.code, d.publications]));
    assert(byDept.CSE === 1 && byDept.ECE === 1 && s1?.publications?.sumOfDepartmentCounts === 2 && s1?.publications?.sharedAcrossDepartments === 1, 'Each department counts it, and the overlap is disclosed', s1?.publications);
    assert(s1?.publications?.byCollaboration?.INTERNATIONAL === 1 && s1?.publications?.byCollaboration?.FACULTY_STUDENT === 1, 'Collaboration classes are counted per paper', s1?.publications?.byCollaboration);
    assert(s1?.publications?.byIndexing?.SCIE === 1 && s1?.publications?.byIndexing?.SCOPUS === 1, 'Indexing is counted per database (they overlap)', s1?.publications?.byIndexing);
    assert(s1?.publications?.collaboration?.byQsRank?.TOP_100 === 1 && s1?.publications?.collaboration?.byQsRank?.TOP_50 === 0 && s1?.publications?.collaboration?.foreign === 1, 'QS Top 100 and foreign partner counts', s1?.publications?.collaboration);
    assert((s1?.publications?.departmentPairs ?? []).some((p: any) => [p.a, p.b].sort().join() === 'CSE,ECE' && p.publications === 1), 'The CSE–ECE pair appears in the department matrix', s1?.publications?.departmentPairs);
    const analytics = await a(`/publications/analytics?academicYear=${AY}`, 'GET', admin.token);
    assert(analytics.status === 200 && analytics.data?.data?.totalPublications === 1 && analytics.data?.data?.verifiedPublications === 1, 'Publication analytics count the paper once', analytics.data?.data);
    const hodSummary = await a(`/research-records/summary?academicYear=${AY}`, 'GET', hod.token);
    assert(hodSummary.status === 200 && hodSummary.data?.data?.scope?.departmentId === id(fx.cse._id), 'An HOD’s summary is limited to their department', hodSummary.data?.data?.scope);
    const facSummary = await a(`/research-records/summary`, 'GET', facA.token);
    assert(facSummary.status === 403, 'Faculty cannot open the institution summary', facSummary.status);

    console.log('\n--- Verified shared records are locked to reviewers ---');
    const lockedEdit = await a(`/research-records/${canonId}`, 'PUT', facA.token, { venue: 'Other Journal' });
    assert(lockedEdit.status === 403, 'Once verified, a claimant cannot edit the shared record', lockedEdit.status);
    const noReason = await a(`/research-records/${canonId}`, 'PUT', hod.token, { venue: 'P83 Journal of Tests (corrected)' });
    assert(noReason.status === 400, 'A reviewer’s correction needs a reason', noReason.status);
    const corrected = await a(`/research-records/${canonId}`, 'PUT', hod.token, { venue: 'P83 Journal of Tests (corrected)', reason: 'Journal name was misspelt' });
    assert(corrected.status === 200 && corrected.data?.data?.venue === 'P83 Journal of Tests (corrected)', 'The HOD corrects the shared record with a reason', corrected.status);
    const syncedB = await inA(() => Publication.findById(claimB._id).select('journalOrConference').lean());
    assert(syncedB?.journalOrConference === 'P83 Journal of Tests (corrected)', 'The correction reaches every claimant’s record', syncedB);
    const audit = await inA(() => AuditLog.findOne({ action: 'PUBLICATION_RECORD_CORRECTED', resourceId: canonId }).lean());
    assert(!!audit && (audit as any).reason === 'Journal name was misspelt', 'The correction is in the audit log with its reason', audit && (audit as any).reason);
    const dropClaimant = await a(`/research-records/${canonId}`, 'PUT', hod.token, { authors: authors1, reason: 'Trying to drop Bala' });
    assert(dropClaimant.status === 400, 'Someone who recorded the paper cannot be silently removed from its authors', dropClaimant.status);
    const affFix = await a(`/research-records/${canonId}`, 'PUT', dean.token, {
      authors: [...authors1.slice(0, 3), { ...authors1[3], affiliations: [{ name: 'Industry Lab', partnerInstitutionId: id(fx.ind._id) }] }, { kind: 'FACULTY', facultyId: id(fx.b.f._id) }],
      reason: 'Co-author affiliation was wrong',
    });
    const fixedTags: string[] = affFix.data?.data?.collaborationTags ?? [];
    assert(affFix.status === 200 && fixedTags.includes('INDUSTRY') && fixedTags.includes('NATIONAL') && !fixedTags.includes('INTERNATIONAL'), 'Correcting an affiliation updates the collaboration classes', fixedTags);
    const sharedEdit = await a(`/publications/${claimB._id}`, 'PUT', facB.token, { title: 'Bala retitles it' });
    assert(sharedEdit.status === 400 || sharedEdit.status === 409, 'A claimant cannot change shared details of a verified paper through their own record', sharedEdit.status);

    console.log('\n--- "This is not me" ---');
    const p3 = await a('/publications', 'POST', facA.token, base(`P83 Second Paper ${stamp}`, { doi: doi2, authors: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'FACULTY', facultyId: id(fx.b.f._id) }] }));
    const canon2 = p3.data?.data?.sharedRecord?.canonicalId;
    const shortReason = await a(`/research-records/${canon2}/decline`, 'POST', facB.token, { reason: 'no' });
    assert(shortReason.status === 400 || shortReason.status === 422, 'Declining needs a reason', shortReason.status);
    const declined = await a(`/research-records/${canon2}/decline`, 'POST', facB.token, { reason: 'Different person with the same name' });
    const rec2 = (await a(`/research-records/${canon2}`, 'GET', facA.token)).data?.data;
    assert(declined.status === 200 && rec2?.authors?.[1]?.kind === 'EXTERNAL' && rec2?.authors?.[1]?.confirmation === 'DECLINED', 'The author row stays but is no longer linked to them', rec2?.authors?.[1]);
    const bConf = (await a('/research-records/confirmations', 'GET', facB.token)).data?.data ?? [];
    assert(!bConf.some((x: any) => x._id === canon2), 'It no longer waits for their confirmation', bConf.length);
    await a(`/publications/${p3.data?.data?._id}`, 'DELETE', facA.token);
    const gone = await inA(() => CanonicalPublication.findById(canon2).lean());
    assert(gone === null, 'Deleting the only claim removes the shared record', !!gone);

    console.log('\n--- Look-alike titles go to duplicate review ---');
    const t1 = await a('/publications', 'POST', facA.token, base(`Deep Learning for Crop Yield: A Survey ${stamp}`));
    const t2 = await a('/publications', 'POST', facE.token, base(`Deep learning for crop yield — a survey ${stamp}`));
    assert(t2.status === 201 && t2.data?.data?.sharedRecord?.possibleDuplicates === 1 && t2.data?.data?.sharedRecord?.linkedToExisting === false, 'A paper with the same title (no DOI) is flagged, not merged automatically', t2.data?.data?.sharedRecord);
    const keepId = t1.data?.data?.sharedRecord?.canonicalId;
    const dropId = t2.data?.data?.sharedRecord?.canonicalId;
    const hodQueue = await a('/research-records/duplicates', 'GET', hod.token);
    assert(hodQueue.status === 200 && !hodQueue.data.data.some((d: any) => d.record._id === dropId), 'The CSE HOD does not see an ECE-only record in their duplicate queue', hodQueue.data?.data?.length);
    const deanQueue = await a('/research-records/duplicates', 'GET', dean.token);
    const item = deanQueue.data?.data?.find((d: any) => d.record._id === dropId);
    assert(!!item && item.candidates.some((c: any) => c._id === keepId), 'The Dean sees the pair side by side', item);
    const facQueue = await a('/research-records/duplicates', 'GET', facA.token);
    assert(facQueue.status === 403, 'Faculty cannot resolve duplicates', facQueue.status);
    const merged = await a('/research-records/merge', 'POST', dean.token, { keepId, mergeId: dropId, reason: 'Same survey paper' });
    const mr = merged.data?.data;
    assert(merged.status === 200 && mr?._id === keepId && mr?.claims?.length === 2, 'Merging moves both claims onto one record', mr?.claims?.length);
    assert((mr?.authors ?? []).length === 2 && (mr?.collaborationTags ?? []).includes('INTER_DEPARTMENTAL'), 'Authors are combined and the classes recomputed', { a: mr?.authors?.map((x: any) => x.name), t: mr?.collaborationTags });
    const oldId = await a(`/research-records/${dropId}`, 'GET', dean.token);
    assert(oldId.status === 200 && oldId.data?.data?._id === keepId, 'The merged record’s old id leads to the kept record', oldId.data?.data?._id);
    const t3 = await a('/publications', 'POST', facA.token, base(`Deep Learning for Crop Yield A Survey ${stamp}`, { publicationType: 'CONFERENCE' }));
    const t3Id = t3.data?.data?.sharedRecord?.canonicalId;
    const bothMine = await a('/research-records/merge', 'POST', dean.token, { keepId, mergeId: t3Id, reason: 'Same again' });
    assert(bothMine.status === 400, 'Records the same person claimed twice are not merged automatically', bothMine.status);
    const distinct = await a(`/research-records/${t3Id}/distinct`, 'POST', dean.token, { reason: 'The conference version is a separate paper' });
    const after = await a('/research-records/duplicates', 'GET', dean.token);
    assert(distinct.status === 200 && !after.data.data.some((d: any) => d.record._id === t3Id), 'Marking as different removes it from the queue', distinct.status);

    console.log('\n--- Supervised student-only papers ---');
    const supNoStudent = await a('/publications', 'POST', facA.token, base(`P83 Student Paper ${stamp}`, { claimRole: 'SUPERVISOR', authors: [{ kind: 'EXTERNAL', name: 'Someone' }] }));
    assert(supNoStudent.status === 400, 'A supervised paper must list a student author', supNoStudent.status);
    const supSelf = await a('/publications', 'POST', facA.token, base(`P83 Student Paper ${stamp}`, { claimRole: 'SUPERVISOR', authors: [{ kind: 'STUDENT', studentId: id(fx.st._id) }, { kind: 'FACULTY', facultyId: id(fx.facA._id) }] }));
    assert(supSelf.status === 400, 'A supervisor who is also an author records it as their own paper', supSelf.status);
    const notListed = await a('/publications', 'POST', facA.token, base(`P83 Missing Me ${stamp}`, { authors: [{ kind: 'STUDENT', studentId: id(fx.st._id) }] }));
    assert(notListed.status === 400, 'An author claim must include the claimant in the author list', notListed.status);
    const dirBefore = (await a(`/faculty/directory?departmentId=${fx.cse._id}`, 'GET', hod.token)).data?.data?.find((f: any) => f._id === id(fx.facA._id))?.publicationsCount;
    const sup = await a('/publications', 'POST', facA.token, base(`P83 Student Paper ${stamp}`, { claimRole: 'SUPERVISOR', authors: [{ kind: 'STUDENT', studentId: id(fx.st._id) }, { kind: 'STUDENT', studentId: id(fx.st2._id) }] }));
    assert(sup.status === 201 && sup.data?.data?.claimRole === 'SUPERVISOR', 'The supervisor records a student-only paper', sup.data);
    await a(`/publications/${sup.data?.data?._id}/submit`, 'POST', facA.token);
    const supRec = (await a(`/research-records/by-claim/${sup.data?.data?._id}`, 'GET', facA.token)).data?.data;
    assert((supRec?.collaborationTags ?? []).includes('STUDENT_ONLY') && (supRec?.collaborationTags ?? []).includes('INTRA_DEPARTMENTAL'), 'It is classed as student-only', supRec?.collaborationTags);
    const dirAfter = (await a(`/faculty/directory?departmentId=${fx.cse._id}`, 'GET', hod.token)).data?.data?.find((f: any) => f._id === id(fx.facA._id))?.publicationsCount;
    assert(typeof dirBefore === 'number' && dirAfter === dirBefore, 'It does not count as the supervisor’s own publication', { dirBefore, dirAfter });
    const ps = await pendingSummary();
    assert((ps?.publications?.byCollaboration?.STUDENT_ONLY ?? 0) >= 1, 'It counts as an institutional student-only output', ps?.publications?.byCollaboration);

    console.log('\n--- Validation ---');
    const noFacId = await a('/publications', 'POST', facA.token, base(`P83 Bad ${stamp}`, { authors: [{ kind: 'FACULTY' }] }));
    assert(noFacId.status === 400 || noFacId.status === 422, 'An internal author must be chosen from the faculty list', noFacId.status);
    const twiceAuthor = await a('/publications', 'POST', facA.token, base(`P83 Bad2 ${stamp}`, { authors: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'FACULTY', facultyId: id(fx.facA._id) }] }));
    assert(twiceAuthor.status === 400, 'The same person cannot be listed twice', twiceAuthor.status);
    const twiceIndex = await a('/publications', 'POST', facA.token, base(`P83 Bad3 ${stamp}`, { indexingEntries: [{ database: 'SCOPUS' }, { database: 'SCOPUS' }] }));
    assert(twiceIndex.status === 400, 'A database cannot be listed twice', twiceIndex.status);
    const badOrcid = await a('/publications', 'POST', facA.token, base(`P83 Bad4 ${stamp}`, { authors: [{ kind: 'FACULTY', facultyId: id(fx.facA._id), orcid: '1234' }] }));
    assert(badOrcid.status === 400 || badOrcid.status === 422, 'ORCID iDs are checked', badOrcid.status);
    const leftovers = await inA(() => Publication.countDocuments({ title: { $regex: `^P83 Bad.* ${stamp}$` } }));
    assert(leftovers === 0, 'Refused claims leave nothing behind', leftovers);

    console.log('\n--- Records from before shared records ---');
    const legacy = await inA(() =>
      Publication.create({ facultyId: fx.facA._id, userId: fx.facAUser._id, departmentId: fx.cse._id, title: `P83 Legacy ${stamp}`, journalOrConference: 'Old Journal', publicationDate: new Date(PUB_DATE), academicYear: AY, authorPosition: 'SECOND_AUTHOR', coAuthors: ['R. Kumar', 'S. Devi'], indexing: 'WEB_OF_SCIENCE', quartile: 'Q2', verificationStatus: 'DRAFT' } as any)
    );
    const legRec = (await a(`/research-records/by-claim/${legacy._id}`, 'GET', facA.token)).data?.data;
    assert(legRec?.authors?.length === 3 && legRec.authors[1].kind === 'FACULTY' && legRec.authors[0].name === 'R. Kumar', 'An old record is linked on first open, keeping the stated author position', legRec?.authors?.map((x: any) => `${x.order}:${x.name}:${x.kind}`));
    assert(legRec?.indexing?.[0]?.database === 'WOS_UNSPECIFIED' && legRec?.indexing?.[0]?.quartile === 'Q2', 'Old "Web of Science" indexing is kept without guessing the collection', legRec?.indexing);

    // ================================================================
    console.log('\n--- Patents: structured inventors and deduplication ---');
    const patBody = (extra: Record<string, unknown>) => ({ title: `P83 Smart Sensor ${stamp}`, applicationNumber: `2031 41 0${stamp}`, filingDate: '2031-07-01', jurisdiction: 'Indian', academicYear: AY, ...extra });
    const pat1 = await a('/patents', 'POST', facA.token, patBody({ inventorLinks: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'STUDENT', studentId: id(fx.st._id) }, { kind: 'EXTERNAL', name: 'K. Ravi', affiliation: 'P83 Industry' }], applicants: ['KPR Test College'], licenceStatus: 'UNDER_NEGOTIATION' }));
    const pd = pat1.data?.data;
    assert(pat1.status === 201 && pd?.inventorMix === 'FACULTY_STUDENT' && pd?.inventors?.length === 3 && pd?.familyKey === `INDIAN:203141${'0' + stamp}`, 'A patent with faculty and student inventors is joint', { mix: pd?.inventorMix, key: pd?.familyKey });
    assert(pd?.inventorLinks?.[1]?.registerNumber === `P83S${stamp}`, 'Student inventors carry their register number', pd?.inventorLinks?.[1]);
    const patDup = await a('/patents', 'POST', facA.token, patBody({ applicationNumber: `203141-0${stamp}`, inventors: ['x'] }));
    assert(patDup.status === 409, 'The same application number (any formatting) cannot be recorded twice by one person', patDup.status);
    const patB = await a('/patents', 'POST', facB.token, patBody({ inventorLinks: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'FACULTY', facultyId: id(fx.b.f._id) }] }));
    assert(patB.status === 201 && patB.data?.data?.familyKey === pd?.familyKey, 'A co-inventor can record the same patent', patB.status);
    await a(`/patents/${pd?._id}/submit`, 'POST', facA.token);
    await a(`/patents/${patB.data?.data?._id}/submit`, 'POST', facB.token);
    const patSum = await pendingSummary();
    assert(patSum?.patents?.unique === 1 && patSum?.patents?.profileEntries === 2, 'Two profile entries for one patent count once', patSum?.patents);
    const supPatBad = await a('/patents', 'POST', facA.token, patBody({ applicationNumber: `2031 41 9${stamp}`, claimRole: 'SUPERVISOR', inventors: ['Some Student'] }));
    assert(supPatBad.status === 400, 'A supervised patent must link its student inventors', supPatBad.status);
    const supPat = await a('/patents', 'POST', facA.token, patBody({ applicationNumber: `2031 41 9${stamp}`, claimRole: 'SUPERVISOR', inventorLinks: [{ kind: 'STUDENT', studentId: id(fx.st._id) }, { kind: 'STUDENT', studentId: id(fx.st2._id) }] }));
    assert(supPat.status === 201 && supPat.data?.data?.inventorMix === 'STUDENT_ONLY', 'A supervised student patent is student-only', supPat.data?.data?.inventorMix);
    const legacyPat = await a('/patents', 'POST', facA.token, patBody({ applicationNumber: `2031 41 8${stamp}`, inventors: ['M. Lee', (fx.facA as any).name] }));
    assert(legacyPat.status === 201 && legacyPat.data?.data?.inventorLinks?.[1]?.kind === 'FACULTY' && legacyPat.data?.data?.inventorMix === 'FACULTY_ONLY', 'Plain inventor names link the claimant by name', legacyPat.data?.data?.inventorLinks);

    console.log('\n--- Copyrights ---');
    const cr = await a('/copyrights', 'POST', facA.token, { title: `P83 Software ${stamp}`, registrationNumber: `SW-${stamp}/2031`, applicants: ['KPR Test College'], registrationDate: '2031-06-01', category: 'SOFTWARE', academicYear: AY, registrationStatus: 'APPLIED', contributorLinks: [{ kind: 'FACULTY', facultyId: id(fx.facA._id) }, { kind: 'STUDENT', studentId: id(fx.st._id) }] });
    assert(cr.status === 201 && cr.data?.data?.contributorMix === 'FACULTY_STUDENT' && cr.data?.data?.registrationStatus === 'APPLIED', 'Copyright contributors and "applied" status are recorded', cr.data);
    const crDup = await a('/copyrights', 'POST', facA.token, { title: `P83 Software again ${stamp}`, registrationNumber: `SW ${stamp} 2031`, applicants: ['KPR Test College'], registrationDate: '2031-06-01', category: 'SOFTWARE', academicYear: AY });
    assert(crDup.status === 409, 'The same registration number cannot be recorded twice by one person', crDup.status);

    console.log('\n--- Backfill of older records ---');
    const oldPat = await inA(() =>
      Patent.create({ facultyId: fx.facA._id, userId: fx.facAUser._id, departmentId: fx.cse._id, title: `P83 Old Patent ${stamp}`, applicationNumber: `2031/41/7${stamp}`, inventors: ['Z. Old Inventor', (fx.facA as any).name], filingDate: new Date(PUB_DATE), status: 'FILED', jurisdiction: 'Indian', academicYear: AY, verificationStatus: 'DRAFT' } as any)
    );
    const oldPub = await inA(() =>
      Publication.create({ facultyId: fx.facA._id, userId: fx.facAUser._id, departmentId: fx.cse._id, title: `P83 Old Unlinked ${stamp}`, journalOrConference: 'Old Journal', publicationDate: new Date(PUB_DATE), academicYear: AY, verificationStatus: 'DRAFT' } as any)
    );
    const bfFac = await a('/research-records/backfill', 'POST', facA.token);
    assert(bfFac.status === 403, 'Only the Administrator runs the backfill', bfFac.status);
    const bf = await a('/research-records/backfill', 'POST', admin.token);
    assert(bf.status === 200 && bf.data?.data?.linked >= 1 && bf.data?.data?.patents >= 1, 'The backfill links older papers and patents', bf.data?.data);
    const pat = await inA(() => Patent.findById(oldPat._id).lean());
    assert(pat?.familyKey === `INDIAN:2031417${stamp}` && pat?.inventorMix === 'FACULTY_ONLY' && pat?.inventorLinks?.[1]?.kind === 'FACULTY', 'An older patent gets its duplicate key and inventor mix', { k: pat?.familyKey, m: pat?.inventorMix });
    const pubAfter = await inA(() => Publication.findById(oldPub._id).select('canonicalId').lean());
    assert(!!pubAfter?.canonicalId, 'An older paper gets its shared record', pubAfter);

    // ================================================================
    console.log('\n--- Citation profiles: Scopus and Web of Science kept apart ---');
    const badId = await a(`/citation-profiles/faculty/${fx.facA._id}`, 'PUT', facA.token, { source: 'SCOPUS', authorIdentifier: 'abc' });
    assert(badId.status === 400, 'A malformed Scopus Author ID is refused', badId.status);
    const scopusId = `57${stamp}0123`;
    const sp = await a(`/citation-profiles/faculty/${fx.facA._id}`, 'PUT', facA.token, { source: 'SCOPUS', authorIdentifier: scopusId, profileUrl: 'https://www.scopus.com/authid/detail.uri?authorId=1' });
    assert(sp.status === 200 && sp.data?.data?.source === 'SCOPUS', 'Faculty record their Scopus Author ID', sp.status);
    const taken = await a(`/citation-profiles/faculty/${fx.b.f._id}`, 'PUT', facB.token, { source: 'SCOPUS', authorIdentifier: scopusId });
    assert(taken.status === 409, 'Two faculty cannot share one Scopus Author ID', taken.status);
    const notMine = await a(`/citation-profiles/faculty/${fx.facA._id}`, 'PUT', facB.token, { source: 'WOS', authorIdentifier: 'AAA-1111-2031' });
    assert(notMine.status === 403, 'Nobody else can change a faculty member’s author IDs', notMine.status);
    const profileId = sp.data?.data?._id;
    const today = new Date().toISOString().slice(0, 10);
    const yr = new Date().getUTCFullYear();
    const snap = (extra: Record<string, unknown>) => ({ asOf: today, documents: 20, citations: 300, hIndex: 9, byYear: [{ year: yr - 1, citations: 120 }, { year: yr, citations: 100 }], evidenceUrl: 'https://example.org/scopus.pdf', ...extra });
    assert((await a(`/citation-profiles/${profileId}/snapshots`, 'POST', facA.token, snap({ hIndex: 25 }))).status === 400, 'An h-index above the document count is refused');
    assert((await a(`/citation-profiles/${profileId}/snapshots`, 'POST', facA.token, snap({ byYear: [{ year: yr, citations: 301 }] }))).status === 400, 'Yearly citations cannot exceed the total');
    assert((await a(`/citation-profiles/${profileId}/snapshots`, 'POST', facA.token, snap({ byYear: [{ year: yr + 1, citations: 1 }] }))).status === 400, 'Years after the "as of" date are refused');
    assert((await a(`/citation-profiles/${profileId}/snapshots`, 'POST', facA.token, snap({ i10Index: 5 }))).status === 400, 'The i10-index is only for Google Scholar');
    const s1Snap = await a(`/citation-profiles/${profileId}/snapshots`, 'POST', facA.token, snap({}));
    const snapId = s1Snap.data?.data?.snapshots?.[0]?._id;
    assert(s1Snap.status === 201 && s1Snap.data?.data?.latest?.verification === 'PENDING', 'Citation figures are saved for review', s1Snap.data?.data?.latest);
    const selfVerify = await a(`/citation-profiles/${profileId}/snapshots/${snapId}/verify`, 'POST', facA.token, { decision: 'VERIFIED' });
    assert(selfVerify.status === 403, 'Faculty cannot verify their own figures', selfVerify.status);
    const before = (await a('/citation-profiles/report?source=SCOPUS', 'GET', hod.token)).data?.data?.faculty?.find((f: any) => f.profileId === profileId);
    assert(before && before.verified === null && before.pendingNewer === true, 'Unverified figures are not reported as verified', before);
    const pend = await a('/citation-profiles/pending', 'GET', hod.token);
    assert(pend.status === 200 && pend.data.data.some((p: any) => String(p.snapshot._id) === snapId), 'The HOD sees the figures waiting for review', pend.data?.data?.length);
    const ver = await a(`/citation-profiles/${profileId}/snapshots/${snapId}/verify`, 'POST', hod.token, { decision: 'VERIFIED' });
    assert(ver.status === 200 && ver.data?.data?.latestVerified?.hIndex === 9, 'The HOD verifies the figures', ver.data?.data?.latestVerified);
    const wos = await a(`/citation-profiles/faculty/${fx.facA._id}`, 'PUT', facA.token, { source: 'WOS', authorIdentifier: `ABC-${stamp.slice(0, 4)}-2031` });
    const wosSnap = await a(`/citation-profiles/${wos.data?.data?._id}/snapshots`, 'POST', facA.token, snap({ citations: 250, hIndex: 8, byYear: [] }));
    await a(`/citation-profiles/${wos.data?.data?._id}/snapshots/${wosSnap.data?.data?.snapshots?.[0]?._id}/verify`, 'POST', dean.token, { decision: 'VERIFIED' });
    const repS = (await a('/citation-profiles/report?source=SCOPUS', 'GET', dean.token)).data?.data;
    const repW = (await a('/citation-profiles/report?source=WOS', 'GET', dean.token)).data?.data;
    const mineS = repS?.faculty?.find((f: any) => f.profileId === profileId);
    const mineW = repW?.faculty?.find((f: any) => f.profileId === wos.data?.data?._id);
    assert(mineS?.verified?.citations === 300 && mineW?.verified?.citations === 250, 'Scopus and Web of Science figures are reported separately, never added', { s: mineS?.verified?.citations, w: mineW?.verified?.citations });
    assert(repS?.summary && !('totalCitations' in repS.summary) && !('sumHIndex' in repS.summary) && typeof repS.note === 'string', 'The report gives no summed citations or h-indices', repS?.summary);
    const corrNoReason = await a(`/citation-profiles/${profileId}/snapshots`, 'POST', facA.token, snap({ citations: 310, correctsSnapshotId: snapId }));
    assert(corrNoReason.status === 400, 'A correction needs a reason', corrNoReason.status);
    const corr = await a(`/citation-profiles/${profileId}/snapshots`, 'POST', facA.token, snap({ citations: 310, correctsSnapshotId: snapId, correctionReason: 'Scopus merged a duplicate profile' }));
    assert(corr.status === 201 && corr.data?.data?.snapshots?.length === 2 && corr.data?.data?.latest?.citations === 310 && corr.data?.data?.latestVerified === null, 'A correction is added as new figures; the old ones are kept but no longer stand', corr.data?.data?.latest);

    console.log('\n--- Tenant isolation ---');
    const otherTenant = await call('testb', `/research-records/${canonId}`, 'GET', (await tokenIn({ code: 'testb', dbName: tenantDbName('testb'), institutionId: '' }, { email: 'admin@college.edu' })).token);
    assert(otherTenant.status === 404 || otherTenant.status === 401 || otherTenant.status === 403, 'Another institution cannot open this record', otherTenant.status);
  } finally {
    await inA(async () => {
      const facIds = [fx.facA._id, ...created.faculty];
      const pubs = await Publication.find({ facultyId: { $in: facIds }, academicYear: AY }).select('_id canonicalId').lean();
      await ApprovalHistory.deleteMany({ recordId: { $in: pubs.map((p) => p._id) } });
      await Publication.deleteMany({ _id: { $in: pubs.map((p) => p._id) } });
      await CanonicalPublication.deleteMany({ $or: [{ _id: { $in: pubs.map((p) => p.canonicalId).filter(Boolean) } }, { title: { $regex: stamp } }] });
      await Patent.deleteMany({ facultyId: { $in: facIds }, academicYear: AY });
      await Copyright.deleteMany({ facultyId: { $in: facIds }, academicYear: AY });
      await CitationProfile.deleteMany({ facultyId: { $in: facIds } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
      await Student.deleteMany({ _id: { $in: created.students } });
      await Program.deleteMany({ _id: { $in: created.programs } });
      await PartnerInstitution.deleteMany({ _id: { $in: created.partners } });
    });
    await mongoose.disconnect();
  }

  console.log('\n================================================================');
  console.log(`  PHASE 83 RESULT: ${passed} passed, ${failed} failed`);
  console.log('================================================================');
  if (failed > 0) process.exit(1);
}

run().catch(async (err) => {
  console.error('Phase 83 execution failed:', err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
