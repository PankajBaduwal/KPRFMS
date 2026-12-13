// PHASE 88 — INTEGRATIONS AND GOVERNANCE (requirements addendum, phase 7)
// Integration switches and licensed Scopus / Web of Science sync (against a local stand-in, never the
// real services), QS import from a licensed file, reminders with escalation, retention / export /
// two-person erasure, custom fields and saved reports, and acceptance check 7: no cross-tenant access
// and appraisal records stay confidential.
import "./dev-seed/requireDevEnvironment.js";
import mongoose, { Types } from "mongoose";
import http from "http";
import zlib from "zlib";
import path from "path";
import fs from "fs";
import { tenantSecureRoot } from "../tenancy/files.js";
import dotenv from "dotenv";
import { User } from "../models/User.js";
import { Faculty } from "../models/Faculty.js";
import { Department } from "../models/Department.js";
import { Publication } from "../models/Publication.js";
import { Project } from "../models/Project.js";
import { Notification } from "../models/Notification.js";
import { AuditLog } from "../models/AuditLog.js";
import { CitationProfile } from "../models/CitationProfile.js";
import {
  PartnerInstitution,
  normalizeInstitutionName,
} from "../models/PartnerInstitution.js";
import {
  IntegrationSetting,
  ReminderRule,
  ReminderLog,
  AutomationState,
  DataPolicy,
  DataExport,
  ErasureRequest,
  CustomField,
  CustomFieldValues,
  SavedReport,
} from "../models/Governance.js";
import { hIndexOf, parseCsv } from "../services/integration.service.js";
import { runInTenant, type TenantContext } from "../tenancy/context.js";
import { tenantDbName } from "../tenancy/dbNames.js";
import { generateToken } from "../utils/jwt.js";
import { hashPassword } from "../utils/password.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
const ROOT = process.env.TEST_API_ROOT || "http://localhost:5055/api";
const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://localhost:27017/kpriet-fms";
const STUB_PORT = Number(process.env.TEST_STUB_PORT || 5098);
// Licensed-source checks run only when the API points at the local stand-in
const STUBBED = String(process.env.SCOPUS_API_BASE ?? "").startsWith(
  `http://127.0.0.1:${STUB_PORT}`,
);

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: unknown) {
  if (ok) {
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } else {
    console.error(
      `  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 700)}` : ""}`,
    );
    failed++;
  }
}

const A: TenantContext = {
  code: "testa",
  dbName: tenantDbName("testa"),
  institutionId: "",
};
const B: TenantContext = {
  code: "testb",
  dbName: tenantDbName("testb"),
  institutionId: "",
};
const inA = <R>(fn: () => Promise<R>) => runInTenant(A, fn);

async function call(
  tenant: string,
  p: string,
  method = "GET",
  token?: string,
  body?: unknown,
) {
  const res = await fetch(`${ROOT}/t/${tenant}${p}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let data: any = buf.toString("utf8");
  try {
    data = JSON.parse(data);
  } catch {
    /* not JSON */
  }
  return {
    status: res.status,
    data,
    buf,
    type: res.headers.get("content-type") ?? "",
  };
}
const a = (p: string, method = "GET", token?: string, body?: unknown) =>
  call("testa", p, method, token, body);
const bad = (r: { status: number }) => r.status === 400 || r.status === 422;

async function tokenIn(ctx: TenantContext, filter: Record<string, unknown>) {
  return runInTenant(ctx, async () => {
    const u = await User.findOne(filter).lean();
    if (!u) throw new Error(`No user ${JSON.stringify(filter)}`);
    return {
      user: u,
      token: generateToken({
        id: String(u._id),
        email: u.email,
        role: u.role,
        departmentId: u.departmentId ? String(u.departmentId) : undefined,
      } as any),
    };
  });
}

/** Reads every entry of a ZIP made by utils/zip.ts */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extra = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString("utf8");
    const body = buf.subarray(
      i + 30 + nameLen + extra,
      i + 30 + nameLen + extra + size,
    );
    out.set(name, method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body));
    i += 30 + nameLen + extra + size;
  }
  return out;
}

const AY = "2036-2037";
const DAY = 86_400_000;
const KEY = `p88-test-key-${Date.now()}`;

/** Stand-in for the licensed Scopus and Web of Science APIs */
function startStub() {
  const seen: Array<{ path: string; key: string }> = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${STUB_PORT}`);
    const key = String(
      req.headers["x-els-apikey"] ?? req.headers["x-apikey"] ?? "",
    );
    seen.push({ path: url.pathname, key });
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (key !== KEY) return json(401, { error: "bad key" });
    const scopus = /^\/scopus\/content\/author\/author_id\/(.+)$/.exec(
      url.pathname,
    );
    if (scopus) {
      if (decodeURIComponent(scopus[1]) !== "57000000088") return json(404, {});
      return json(200, {
        "author-retrieval-response": [
          {
            coredata: {
              "citation-count": "321",
              "cited-by-count": "300",
              "document-count": "12",
            },
            "h-index": "7",
          },
        ],
      });
    }
    if (url.pathname === "/wos/documents") {
      if (!String(url.searchParams.get("q")).includes("P88-WOS-1"))
        return json(200, {
          metadata: { total: 0, page: 1, limit: 50 },
          hits: [],
        });
      return json(200, {
        metadata: { total: 3, page: 1, limit: 50 },
        hits: [
          { citations: [{ db: "WOS", count: 10 }] },
          { citations: [{ db: "WOS", count: 3 }] },
          {
            citations: [
              { db: "WOS", count: 1 },
              { db: "BCI", count: 99 },
            ],
          },
        ],
      });
    }
    json(404, {});
  });
  return new Promise<{ server: http.Server; seen: typeof seen }>(
    (resolve, reject) => {
      server.once("error", reject);
      server.listen(STUB_PORT, "127.0.0.1", () => resolve({ server, seen }));
    },
  );
}

function unitChecks() {
  console.log("\n--- 1. Helpers ---");
  assert(
    hIndexOf([10, 3, 1]) === 2 &&
      hIndexOf([]) === 0 &&
      hIndexOf([5, 5, 5, 5, 5]) === 5,
    "h-index from per-document citation counts",
  );
  const rows = parseCsv(
    'Institution,Rank\r\n"University of Tests, Oxford",=12\n"Quote ""U""",601-650\n\n',
  );
  assert(
    rows.length === 3 &&
      rows[1][0] === "University of Tests, Oxford" &&
      rows[2][0] === 'Quote "U"' &&
      rows[2][1] === "601-650",
    "CSV reader handles quotes, commas and blank lines",
    rows,
  );
}

async function run() {
  console.log(
    "================================================================",
  );
  console.log("  PHASE 88 — INTEGRATIONS AND GOVERNANCE");
  console.log(
    "================================================================",
  );
  unitChecks();

  await mongoose.connect(MONGODB_URI);
  const started = new Date();
  const stamp = String(Date.now()).slice(-6);
  const created = {
    users: [] as Types.ObjectId[],
    faculty: [] as Types.ObjectId[],
  };
  let stub: Awaited<ReturnType<typeof startStub>> | null = null;
  let settingsBefore: any = null;
  let partnerId: Types.ObjectId | null = null;

  const fx = await inA(async () => {
    const cse = await Department.findOne({ code: "CSE" }).lean();
    const ece = await Department.findOne({ code: "ECE" }).lean();
    if (!cse || !ece) throw new Error("Seed departments CSE/ECE missing");
    const pw = await hashPassword(`P88#Pw${stamp}!`);
    const mk = async (code: string, name: string, dept: typeof cse) => {
      const u = await User.create({
        employeeId: `P88${code}${stamp}`,
        name,
        email: `p88.${code.toLowerCase()}.${stamp}@college.edu`,
        phone: "9876543210",
        role: "FACULTY",
        status: "ACTIVE",
        departmentId: dept!._id,
        passwordHash: pw,
        lastLogin: new Date(),
        emailVerified: true,
      } as any);
      const f = await Faculty.create({
        userId: u._id,
        departmentId: dept!._id,
        employeeId: u.employeeId,
        name,
        designation: "Assistant Professor",
        basicInfo: {
          title: "Dr.",
          gender: "FEMALE",
          contactNumber: "9876543210",
          panNumber: "ABCDE1234F",
          permanentAddress: "1 Test Street",
        },
        employment: { joiningDate: new Date("2030-06-01") },
      } as any);
      created.users.push(u._id);
      created.faculty.push(f._id);
      return { u, f };
    };
    const x = await mk("X", `Dr. P88 Xena ${stamp}`, cse);
    const y = await mk("Y", `Dr. P88 Yusuf ${stamp}`, cse);
    const z = await mk("Z", `Dr. P88 Zara ${stamp}`, ece);
    const pub = (
      who: { u: any; f: any },
      dept: any,
      title: string,
      extra: Record<string, unknown>,
    ) =>
      Publication.create({
        facultyId: who.f._id,
        userId: who.u._id,
        departmentId: dept._id,
        title: `${title} ${stamp}`,
        journalOrConference: "Journal of Tests",
        publicationDate: new Date("2036-08-10"),
        academicYear: AY,
        publicationType: "JOURNAL",
        claimRole: "AUTHOR",
        indexing: "SCOPUS",
        authorPosition: "FIRST_AUTHOR",
        verificationStatus: "VERIFIED",
        ...extra,
      } as any);
    const canon = new Types.ObjectId();
    await pub(x, cse, "P88 Joint paper", { canonicalId: canon });
    await pub(y, cse, "P88 Joint paper", {
      canonicalId: canon,
      authorPosition: "CO_AUTHOR",
    });
    await pub(z, ece, "P88 ECE paper", {});
    const pending = await pub(x, cse, "P88 Waiting paper", {
      verificationStatus: "SUBMITTED",
    });
    await Publication.collection.updateOne(
      { _id: pending._id },
      { $set: { updatedAt: new Date(Date.now() - 30 * DAY) } },
    );
    const draft = await pub(y, cse, "P88 Forgotten draft", {
      verificationStatus: "DRAFT",
    });
    await Publication.collection.updateOne(
      { _id: draft._id },
      { $set: { createdAt: new Date(Date.now() - 40 * DAY) } },
    );
    const project = await Project.create({
      userId: x.u._id,
      facultyId: x.f._id,
      departmentId: cse._id,
      title: `P88 Grant ${stamp}`,
      fundingAgency: "DST",
      piName: x.u.name,
      requestedAmount: 0,
      receivedAmount: 0,
      sanctionedAmount: 500000,
      academicYear: AY,
      status: "SANCTIONED",
      grantCategory: "SPONSORED",
      verificationStatus: "VERIFIED",
      startDate: new Date("2036-07-15"),
      milestones: [
        {
          kind: "PROGRESS_REPORT",
          title: `P88 progress report ${stamp}`,
          dueDate: new Date(Date.now() - 20 * DAY),
        },
      ],
    } as any);
    await CitationProfile.create({
      facultyId: x.f._id,
      departmentId: cse._id,
      source: "SCOPUS",
      authorIdentifier: "57000000088",
      profileUrl:
        "https://www.scopus.com/authid/detail.uri?authorId=57000000088",
      snapshots: [],
    } as any);
    await CitationProfile.create({
      facultyId: x.f._id,
      departmentId: cse._id,
      source: "WOS",
      authorIdentifier: "P88-WOS-1",
      snapshots: [],
    } as any);
    const partner = await PartnerInstitution.create({
      name: `P88 University of Testing ${stamp}`,
      normalizedName: normalizeInstitutionName(
        `P88 University of Testing ${stamp}`,
      ),
      type: "FOREIGN_UNIVERSITY",
      country: "GB",
      qsRankings: [{ edition: 2025, rank: 140 }],
    } as any);
    partnerId = partner._id;
    return { cse, ece, x, y, z, pending, project };
  });

  const admin = await tokenIn(A, { email: "admin@college.edu" });
  const principal = await tokenIn(A, { email: "principal@college.edu" });
  const dean = await tokenIn(A, { email: "dean.acad@college.edu" });
  const hod = await tokenIn(A, { email: "hod.cse@college.edu" });
  const hodEce = await tokenIn(A, { email: "hod.ece@college.edu" }).catch(
    () => null,
  );
  const facX = await tokenIn(A, { _id: fx.x.u._id });
  const facY = await tokenIn(A, { _id: fx.y.u._id });
  const adminB = await tokenIn(B, { email: "admin@college.edu" }).catch(
    () => null,
  );

  try {
    // ------------------------------------------------------------------
    console.log("\n--- 2. Integrations ---");
    const list = await a("/integrations", "GET", admin.token);
    const providers = (list.data?.data ?? []).map((p: any) => p.provider);
    assert(
      list.status === 200 &&
        ["CROSSREF", "ORCID", "ROR", "SCOPUS", "WOS", "QS"].every((p) =>
          providers.includes(p),
        ),
      "Administrators see every connection",
      providers,
    );
    assert(
      (list.data?.data ?? []).find((p: any) => p.provider === "CROSSREF")
        ?.enabled === true,
      "Public sources are on until switched off",
    );
    assert(
      (await a("/integrations", "GET", hod.token)).status === 403 &&
        (await a("/integrations", "GET", facX.token)).status === 403,
      "HoDs and faculty cannot manage integrations",
    );
    const noKey = await a("/integrations/scopus", "PUT", admin.token, {
      enabled: true,
    });
    assert(
      noKey.status === 400,
      "A licensed source cannot be switched on without a key",
      noKey.status,
    );
    const saved = await a("/integrations/scopus", "PUT", admin.token, {
      enabled: true,
      apiKey: KEY,
      licenceReference: "Test licence",
      dailyLimit: 0,
    });
    const savedText = JSON.stringify(saved.data);
    assert(
      saved.status === 200 &&
        saved.data?.data?.hasKey === true &&
        saved.data.data.keyHint === `••••${KEY.slice(-4)}` &&
        !savedText.includes(KEY),
      "The key is stored, and only its last four characters are ever shown",
      saved.data?.data,
    );
    const stored = await inA(() =>
      IntegrationSetting.findOne({ provider: "SCOPUS" })
        .select("+apiKeyEnc")
        .lean(),
    );
    assert(
      Boolean(stored?.apiKeyEnc) && !String(stored?.apiKeyEnc).includes(KEY),
      "The stored key is sealed, not plain text",
    );
    const keyAudit = await inA(() =>
      AuditLog.find({
        action: "INTEGRATION_UPDATED",
        createdAt: { $gte: started },
      }).lean(),
    );
    assert(
      keyAudit.length > 0 && !JSON.stringify(keyAudit).includes(KEY),
      "The change is audited without the key",
      keyAudit.length,
    );
    await a("/integrations/wos", "PUT", admin.token, {
      enabled: true,
      apiKey: KEY,
    });

    if (STUBBED) {
      stub = await startStub();
      const sync = await a(
        "/integrations/scopus/sync",
        "POST",
        admin.token,
        {},
      );
      const prof = await inA(() =>
        CitationProfile.findOne({
          facultyId: fx.x.f._id,
          source: "SCOPUS",
        }).lean(),
      );
      const snap = prof?.snapshots?.[0];
      assert(
        sync.status === 200 && sync.data?.data?.added >= 1,
        "Scopus sync adds snapshots",
        sync.data?.data ?? sync.data,
      );
      assert(
        snap?.citations === 321 &&
          snap.documents === 12 &&
          snap.hIndex === 7 &&
          snap.method === "API" &&
          snap.verification === "VERIFIED",
        "The snapshot holds the licensed figures, dated and marked as from the API",
        snap,
      );
      assert(
        (snap?.byYear ?? []).length === 0,
        "Citations by year are not made up when the source does not give them",
      );
      assert(
        stub.seen.some((s) => s.path.includes("57000000088") && s.key === KEY),
        "The stored key is sent to the source",
      );
      const again = await a(
        "/integrations/scopus/sync",
        "POST",
        admin.token,
        {},
      );
      const prof2 = await inA(() =>
        CitationProfile.findOne({
          facultyId: fx.x.f._id,
          source: "SCOPUS",
        }).lean(),
      );
      assert(
        again.data?.data?.unchanged >= 1 && prof2?.snapshots.length === 1,
        "Unchanged figures add no new snapshot",
        again.data?.data,
      );
      const wos = await a("/integrations/wos/sync", "POST", admin.token, {
        facultyId: String(fx.x.f._id),
      });
      const wp = await inA(() =>
        CitationProfile.findOne({
          facultyId: fx.x.f._id,
          source: "WOS",
        }).lean(),
      );
      assert(
        wos.status === 200 &&
          wp?.snapshots?.[0]?.citations === 14 &&
          wp.snapshots[0].hIndex === 2 &&
          wp.snapshots[0].documents === 3,
        "Web of Science counts its own citations only, with the h-index worked out",
        wp?.snapshots?.[0],
      );
      const sp = await inA(() =>
        CitationProfile.findOne({
          facultyId: fx.x.f._id,
          source: "SCOPUS",
        }).lean(),
      );
      assert(
        sp?.snapshots?.[0]?.citations === 321,
        "Scopus and Web of Science stay separate",
      );
      await a("/integrations/scopus", "PUT", admin.token, {
        enabled: true,
        dailyLimit: 1,
      });
      const limited = await a(
        "/integrations/scopus/sync",
        "POST",
        admin.token,
        {},
      );
      assert(
        limited.status === 200 &&
          /limit/i.test(String(limited.data?.data?.stopped ?? "")),
        "The day's call limit stops a sync",
        limited.data?.data,
      );
      await a("/integrations/scopus", "PUT", admin.token, {
        enabled: true,
        dailyLimit: 0,
      });
    } else {
      assert(
        true,
        "Licensed-source checks skipped: the API is not pointed at the local stand-in",
      );
    }
    assert(
      (await a("/integrations/scopus/sync", "POST", hod.token, {})).status ===
        403,
      "Only the Principal or an administrator can run a sync",
    );

    const off = await a("/integrations/crossref", "PUT", admin.token, {
      enabled: false,
    });
    const lookup = await a(
      "/publications/lookup/doi?doi=10.1000/p88",
      "GET",
      facX.token,
    );
    assert(
      off.status === 200 &&
        lookup.status === 403 &&
        lookup.data?.code === "INTEGRATION_DISABLED",
      "Switching Crossref off stops DOI lookups",
      [off.status, lookup.status, lookup.data?.code],
    );
    await a("/integrations/crossref", "PUT", admin.token, { enabled: true });

    const partnerName = `P88 University of Testing ${stamp}`;
    const csv = `Institution,Rank,Country\n"${partnerName}",=88,United Kingdom\nNowhere University ${stamp},12,India\n"${partnerName} duplicate",bad,UK\n`;
    const qsOff = await a("/integrations/qs/import", "POST", admin.token, {
      edition: 2027,
      csv,
    });
    assert(
      qsOff.status === 409,
      "QS must be switched on before importing",
      qsOff.status,
    );
    await a("/integrations/qs", "PUT", admin.token, { enabled: true });
    const preview = await a("/integrations/qs/import", "POST", admin.token, {
      edition: 2027,
      csv,
    });
    assert(
      preview.status === 200 &&
        preview.data?.data?.matched?.length === 1 &&
        preview.data.data.matched[0].rank === 88 &&
        preview.data.data.unmatched === 2 &&
        preview.data.data.applied === false,
      "A QS file is previewed: matched by name, the rest listed",
      preview.data?.data,
    );
    const applied = await a("/integrations/qs/import", "POST", admin.token, {
      edition: 2027,
      csv,
      apply: true,
    });
    const partner = await inA(() =>
      PartnerInstitution.findById(partnerId).lean(),
    );
    const editions = (partner?.qsRankings ?? [])
      .map((q: any) => `${q.edition}:${q.rank ?? q.band}`)
      .sort();
    assert(
      applied.status === 200 && editions.join() === "2025:140,2027:88",
      "Applying adds the edition and keeps earlier editions",
      editions,
    );

    // ------------------------------------------------------------------
    console.log("\n--- 3. Reminders and escalation ---");
    const rules = await a("/reminders/rules", "GET", admin.token);
    assert(
      rules.status === 200 &&
        rules.data?.data?.rules?.length === 5 &&
        rules.data.data.rules.every((r: any) => r.enabled === false),
      "Five reminder rules, all off until the institution switches them on",
      rules.data?.data?.rules?.map((r: any) => r.kind),
    );
    assert(
      (
        await a("/reminders/rules/PENDING_APPROVALS", "PUT", hod.token, {
          enabled: true,
        })
      ).status === 403,
      "HoDs cannot change reminder rules",
    );
    await a("/reminders/rules/PENDING_APPROVALS", "PUT", dean.token, {
      enabled: true,
      afterDays: 7,
      repeatEveryDays: 7,
      escalateAfterDays: 5,
      escalateTo: ["DEAN"],
    });
    await a("/reminders/rules/UNSUBMITTED_DRAFTS", "PUT", dean.token, {
      enabled: true,
      afterDays: 14,
      repeatEveryDays: 0,
      escalateAfterDays: 10,
      escalateTo: ["HOD"],
    });
    const grantRule = await a(
      "/reminders/rules/GRANT_REPORTS",
      "PUT",
      dean.token,
      {
        enabled: true,
        leadDays: 14,
        repeatEveryDays: 7,
        escalateAfterDays: 7,
        escalateTo: ["HOD", "PRINCIPAL"],
      },
    );
    assert(
      grantRule.status === 200 &&
        grantRule.data?.data?.enabled === true &&
        grantRule.data.data.escalateTo.join() === "HOD,PRINCIPAL",
      "The Dean sets a rule",
      grantRule.data?.data,
    );
    const bogus = await a("/reminders/rules/GRANT_REPORTS", "PUT", dean.token, {
      enabled: true,
      escalateTo: ["REGISTRAR"],
    });
    assert(bad(bogus), "Only known roles can be escalated to", bogus.status);

    const prev = await a("/reminders/preview", "POST", admin.token);
    const planned: any[] = prev.data?.data?.planned ?? [];
    const cseSubject = `dept:${fx.cse._id}`;
    const toHod = planned.find(
      (p) =>
        p.kind === "PENDING_APPROVALS" &&
        p.subject === cseSubject &&
        p.recipientId === String(hod.user._id) &&
        p.level === 0,
    );
    const toDean = planned.find(
      (p) =>
        p.kind === "PENDING_APPROVALS" &&
        p.subject === cseSubject &&
        p.recipientId === String(dean.user._id) &&
        p.level === 1,
    );
    assert(
      prev.status === 200 &&
        Boolean(toHod) &&
        Boolean(toDean) &&
        /Escalated/.test(toDean?.title ?? ""),
      "A record waiting 30 days reminds the HoD and escalates to the Dean",
      { toHod, toDean },
    );
    const draftRem = planned.find(
      (p) =>
        p.kind === "UNSUBMITTED_DRAFTS" &&
        p.recipientId === String(fx.y.u._id) &&
        p.level === 0,
    );
    const draftEsc = planned.find(
      (p) =>
        p.kind === "UNSUBMITTED_DRAFTS" &&
        p.subject === `faculty:${fx.y.f._id}` &&
        p.recipientId === String(hod.user._id) &&
        p.level === 1,
    );
    assert(
      Boolean(draftRem) && Boolean(draftEsc),
      "A draft left for 40 days reminds its owner, then their HoD",
      { draftRem, draftEsc },
    );
    const grantPi = planned.find(
      (p) =>
        p.kind === "GRANT_REPORTS" &&
        p.recipientId === String(fx.x.u._id) &&
        p.subject.includes(String(fx.project._id)),
    );
    const grantEsc = planned
      .filter(
        (p) =>
          p.kind === "GRANT_REPORTS" &&
          p.subject.includes(String(fx.project._id)) &&
          p.level === 1,
      )
      .map((p) => p.recipientId);
    assert(
      Boolean(grantPi) &&
        /Overdue/.test(grantPi?.title ?? "") &&
        grantEsc.includes(String(hod.user._id)) &&
        grantEsc.includes(String(principal.user._id)),
      "An overdue progress report reminds the PI and escalates to the HoD and Principal",
      { grantPi, grantEsc },
    );
    assert(
      !planned.some((p) => p.recipientId === String(fx.z.u._id)),
      "People with nothing open get nothing",
    );
    const notifBefore = await inA(() =>
      Notification.countDocuments({
        type: "REMINDER",
        createdAt: { $gte: started },
      }),
    );
    assert(notifBefore === 0, "A preview sends nothing", notifBefore);
    assert(
      (await a("/reminders/preview", "POST", hod.token)).status === 403,
      "HoDs cannot run reminders",
    );

    const runOut = await a("/reminders/run", "POST", admin.token);
    const hodNotes = await inA(() =>
      Notification.find({
        type: "REMINDER",
        recipientId: hod.user._id,
        createdAt: { $gte: started },
      }).lean(),
    );
    assert(
      runOut.status === 200 &&
        runOut.data?.data?.sent >= 3 &&
        hodNotes.length >= 2 &&
        hodNotes.every((n) => n.actionUrl?.startsWith("/portal/")),
      "Running sends them as notifications with a link",
      [runOut.data?.data?.sent, hodNotes.length],
    );
    const again = await a("/reminders/run", "POST", admin.token);
    const againMine = (again.data?.data?.planned ?? []).filter(
      (p: any) =>
        [String(hod.user._id), String(fx.x.u._id), String(fx.y.u._id)].includes(
          p.recipientId,
        ) &&
        (p.subject === cseSubject ||
          p.subject.includes(String(fx.project._id)) ||
          p.subject === `faculty:${fx.y.f._id}`),
    );
    assert(
      again.status === 200 &&
        againMine.length === 0 &&
        again.data.data.notRepeatedYet >= 3,
      "Running again the same day repeats nothing",
      againMine,
    );
    const later = await a("/reminders/log", "GET", dean.token);
    assert(
      later.status === 200 &&
        (later.data?.data?.log ?? []).length >= 3 &&
        Boolean(later.data.data.lastRunAt),
      "The reminder log shows what was sent and when",
      later.data?.data?.log?.length,
    );

    // ------------------------------------------------------------------
    console.log("\n--- 4. Retention, export and erasure ---");
    const gov = await a("/governance", "GET", admin.token);
    assert(
      gov.status === 200 &&
        gov.data?.data?.policy?.readNotificationsDays >= 30 &&
        gov.data.data.floors.readNotificationsDays === 30,
      "Retention rules with floors",
      gov.data?.data?.policy,
    );
    assert(
      (await a("/governance", "GET", hod.token)).status === 403 &&
        (await a("/governance", "GET", dean.token)).status === 403,
      "Only the Principal or an administrator manage data governance",
    );
    const tooShort = await a("/governance/policy", "PUT", admin.token, {
      readNotificationsDays: 5,
      allNotificationsDays: 365,
      reminderLogDays: 180,
      exportFilesDays: 3,
      personalDataYearsAfterExit: 2,
      autoPurge: false,
    });
    assert(
      bad(tooShort),
      "Retention cannot go below its floor",
      tooShort.status,
    );
    const pol = await a("/governance/policy", "PUT", admin.token, {
      readNotificationsDays: 60,
      allNotificationsDays: 365,
      reminderLogDays: 180,
      exportFilesDays: 3,
      personalDataYearsAfterExit: 2,
      autoPurge: false,
    });
    assert(
      pol.status === 200 && pol.data?.data?.readNotificationsDays === 60,
      "The policy is saved",
      pol.data?.message,
    );
    const oldNote = await inA(() =>
      Notification.create({
        recipientId: fx.z.u._id,
        title: `P88 old note ${stamp}`,
        message: "old",
        type: "SYSTEM_NOTIFICATION",
        isRead: true,
      } as any),
    );
    await inA(() =>
      Notification.collection.updateOne(
        { _id: oldNote._id },
        { $set: { createdAt: new Date(Date.now() - 100 * DAY) } },
      ),
    );
    const freshNote = await inA(() =>
      Notification.create({
        recipientId: fx.z.u._id,
        title: `P88 new note ${stamp}`,
        message: "new",
        type: "SYSTEM_NOTIFICATION",
        isRead: true,
      } as any),
    );
    const pp = await a("/governance/purge/preview", "POST", admin.token);
    assert(
      pp.status === 200 &&
        pp.data?.data?.counts?.notifications >= 1 &&
        (await inA(() => Notification.exists({ _id: oldNote._id }))) !== null,
      "A dry run counts and removes nothing",
      pp.data?.data?.counts,
    );
    const purge = await a("/governance/purge", "POST", admin.token);
    const gone = await inA(() => Notification.exists({ _id: oldNote._id }));
    const kept = await inA(() => Notification.exists({ _id: freshNote._id }));
    const purgeAudit = await inA(() =>
      AuditLog.exists({
        action: "DATA_RETENTION_PURGE",
        createdAt: { $gte: started },
      }),
    );
    assert(
      purge.status === 200 && !gone && Boolean(kept) && Boolean(purgeAudit),
      "The purge removes only what has expired, and is audited",
      [purge.status, gone, kept],
    );
    assert(
      purge.data?.data?.counts?.auditLog === undefined,
      "The audit log is never purged",
    );

    const exp = await a("/governance/exports", "POST", admin.token, {
      reason: `P88 export check ${stamp}`,
      includeFiles: false,
    });
    const expId = exp.data?.data?._id;
    assert(
      exp.status === 201 &&
        exp.data?.data?.status === "READY" &&
        (exp.data.data.collections ?? []).some((c: any) => c.name === "users"),
      "The institution can export all its data",
      exp.data?.message,
    );
    assert(
      (
        await a("/governance/exports", "POST", hod.token, {
          reason: "not allowed",
        })
      ).status === 403,
      "HoDs cannot export the institution’s data",
    );
    const dl = await a(
      `/governance/exports/${expId}/download`,
      "GET",
      principal.token,
    );
    const files = dl.status === 200 ? unzip(dl.buf) : new Map();
    const usersJson = files.get("data/users.jsonl")?.toString("utf8") ?? "";
    const integrationsJson =
      files.get("data/integration_settings.jsonl")?.toString("utf8") ?? "";
    assert(
      dl.status === 200 &&
        dl.type.includes("zip") &&
        files.has("README.txt") &&
        usersJson.includes(fx.x.u.email),
      "The export downloads as a ZIP with every collection",
      [dl.status, [...files.keys()].length],
    );
    assert(
      !usersJson.includes("passwordHash") &&
        !usersJson.includes('"twoFactor"') &&
        !integrationsJson.includes("apiKeyEnc") &&
        !integrationsJson.includes(KEY),
      "Passwords, two-factor secrets and API keys are left out of the export",
    );
    assert(
      ![...files.keys()].some((n) => n.includes("sessions")),
      "Live sign-in sessions are left out",
    );
    const dlAudit = await inA(() =>
      AuditLog.exists({
        action: "DATA_EXPORT_DOWNLOADED",
        createdAt: { $gte: started },
      }),
    );
    assert(Boolean(dlAudit), "Downloads are audited");

    const active = await a("/governance/erasure", "POST", admin.token, {
      facultyId: String(fx.z.f._id),
      reason: "Left the institution in 2030",
    });
    assert(
      active.status === 409,
      "Personal details of an active member cannot be erased",
      active.status,
    );
    await inA(() =>
      User.updateOne({ _id: fx.z.u._id }, { $set: { status: "INACTIVE" } }),
    );
    const cands = await a("/governance/erasure/candidates", "GET", admin.token);
    assert(
      cands.status === 200 &&
        (cands.data?.data ?? []).some(
          (c: any) => c.facultyId === String(fx.z.f._id),
        ),
      "Departed members are listed",
    );
    const req = await a("/governance/erasure", "POST", admin.token, {
      facultyId: String(fx.z.f._id),
      reason: "Left the institution in 2030",
    });
    const rid = req.data?.data?._id;
    assert(
      req.status === 201 && req.data?.data?.status === "REQUESTED",
      "An administrator requests erasure",
      req.data?.message,
    );
    const self = await a(
      `/governance/erasure/${rid}/decide`,
      "POST",
      admin.token,
      { approve: true },
    );
    assert(
      self.status === 403,
      "The person who asked cannot approve it",
      self.status,
    );
    const appr = await a(
      `/governance/erasure/${rid}/decide`,
      "POST",
      principal.token,
      { approve: true, comment: "Agreed" },
    );
    const zf = await inA(() => Faculty.findById(fx.z.f._id).lean());
    const zu = await inA(() => User.findById(fx.z.u._id).lean());
    const zPub = await inA(() =>
      Publication.findOne({ facultyId: fx.z.f._id }).lean(),
    );
    assert(
      appr.status === 200 && appr.data?.data?.status === "APPLIED",
      "The Principal approves and it is applied",
      appr.data?.message,
    );
    assert(
      !zf?.basicInfo?.panNumber &&
        !zf?.basicInfo?.contactNumber &&
        !zf?.basicInfo?.permanentAddress &&
        !(zu as any)?.phone &&
        String(zu?.email).endsWith("@erased.invalid"),
      "PAN, phone, address and email are erased",
      { basic: zf?.basicInfo, email: zu?.email },
    );
    assert(
      zf?.name === fx.z.f.name && Boolean(zPub),
      "The name and research records are kept as the institution’s scholarly record",
    );

    // ------------------------------------------------------------------
    console.log("\n--- 5. Custom fields and saved reports ---");
    const settings = await a("/admin/settings", "GET", admin.token);
    settingsBefore = settings.data?.data;
    const offModule = settingsBefore
      ? await a("/admin/settings", "PUT", admin.token, {
          ...settingsBefore,
          enabledModules: (settingsBefore.enabledModules ?? []).filter(
            (m: string) => m !== "customBuilder",
          ),
        })
      : null;
    const blocked = await a("/custom-fields", "GET", admin.token);
    assert(
      offModule?.status === 200 &&
        blocked.status === 403 &&
        blocked.data?.code === "MODULE_DISABLED",
      "The builder is an optional module: off means no access",
      [offModule?.status, blocked.status],
    );
    await a("/admin/settings", "PUT", admin.token, {
      ...settingsBefore,
      enabledModules: [
        ...new Set([
          ...(settingsBefore?.enabledModules ?? []),
          "customBuilder",
        ]),
      ],
    });

    const field = await a("/custom-fields", "POST", admin.token, {
      recordType: "PUBLICATION",
      label: `Funding acknowledged ${stamp}`,
      key: `funding_ack_${stamp}`,
      type: "SELECT",
      options: ["DST", "AICTE", "None"],
      required: true,
      help: "Which scheme the paper acknowledges",
    });
    const fkey = `funding_ack_${stamp}`;
    assert(
      field.status === 201 && field.data?.data?.key === fkey,
      "An administrator adds a choice field to publications",
      field.data?.message,
    );
    await a("/custom-fields", "POST", admin.token, {
      recordType: "PUBLICATION",
      label: `Lab ${stamp}`,
      key: `lab_${stamp}`,
      type: "TEXT",
    });
    assert(
      (
        await a("/custom-fields", "POST", hod.token, {
          recordType: "PUBLICATION",
          label: "HoD field",
          type: "TEXT",
        })
      ).status === 403,
      "HoDs cannot design fields",
    );
    const oneOption = await a("/custom-fields", "POST", admin.token, {
      recordType: "PUBLICATION",
      label: "Bad",
      type: "SELECT",
      options: ["Only"],
    });
    assert(
      bad(oneOption),
      "A choice field needs at least two options",
      oneOption.status,
    );

    const path_ = `/custom-fields/values/PUBLICATION/${fx.pending._id}`;
    const mine = await a(path_, "GET", facX.token);
    assert(
      mine.status === 200 &&
        mine.data?.data?.canEdit === true &&
        mine.data.data.missingRequired.length >= 1,
      "The owner sees the fields, with required ones flagged",
      mine.data?.data?.missingRequired,
    );
    const wrong = await a(path_, "PUT", facX.token, {
      values: { [fkey]: "NASA" },
    });
    assert(bad(wrong), "Values are checked against the options", wrong.status);
    const missing = await a(path_, "PUT", facX.token, {
      values: { [`lab_${stamp}`]: "AI Lab" },
    });
    assert(bad(missing), "Required fields must be filled", missing.status);
    const ok = await a(path_, "PUT", facX.token, {
      values: { [fkey]: "DST", [`lab_${stamp}`]: "AI Lab" },
    });
    assert(
      ok.status === 200 &&
        ok.data?.data?.values?.[fkey] === "DST" &&
        ok.data.data.history?.[0]?.changes?.length === 2,
      "The owner saves them, and the change is kept in history",
      ok.data?.data,
    );
    assert(
      (await a(path_, "GET", facY.token)).status === 404,
      "Another faculty member cannot see them",
    );
    if (hodEce) {
      const ece = await a(path_, "GET", hodEce.token);
      assert(
        [401, 403, 404].includes(ece.status),
        "Another department's HoD cannot see them",
        [ece.status, ece.data?.code, ece.data?.message],
      );
      if (ece.status !== 404) console.log(`  (ECE HoD refused earlier, with ${ece.status} ${ece.data?.code ?? ""})`);
    }
    const hodView = await a(path_, "GET", hod.token);
    assert(
      hodView.status === 200 && hodView.data?.data?.values?.[fkey] === "DST",
      "The reviewing HoD sees them",
    );
    await inA(() =>
      Publication.updateOne(
        { _id: fx.pending._id },
        { $set: { verificationStatus: "VERIFIED" } },
      ),
    );
    const lockedSave = await a(path_, "PUT", facX.token, {
      values: { [fkey]: "AICTE" },
    });
    assert(
      lockedSave.status === 403,
      "Once verified, the owner cannot change them",
      lockedSave.status,
    );
    const adminSave = await a(path_, "PUT", principal.token, {
      values: { [fkey]: "AICTE" },
    });
    const lateAudit = await inA(() =>
      AuditLog.exists({
        action: "CUSTOM_VALUES_CHANGED_AFTER_VERIFICATION",
        createdAt: { $gte: started },
      }),
    );
    assert(
      adminSave.status === 200 && Boolean(lateAudit),
      "The Principal can still correct them, and that is audited separately",
      adminSave.status,
    );
    const typeChange = await a(
      `/custom-fields/${field.data?.data?._id}`,
      "PUT",
      admin.token,
      { recordType: "PUBLICATION", label: "Changed type", type: "TEXT" },
    );
    assert(
      typeChange.status === 409,
      "A field’s type cannot change once created",
      typeChange.status,
    );
    const dropUsed = await a(
      `/custom-fields/${field.data?.data?._id}`,
      "PUT",
      admin.token,
      {
        recordType: "PUBLICATION",
        label: `Funding acknowledged ${stamp}`,
        type: "SELECT",
        options: ["DST", "None"],
        required: true,
      },
    );
    assert(
      dropUsed.status === 409,
      "An option already used cannot be removed",
      dropUsed.status,
    );
    const delUsed = await a(
      `/custom-fields/${field.data?.data?._id}`,
      "DELETE",
      admin.token,
    );
    assert(
      delUsed.status === 409,
      "A field holding values is retired, not deleted",
      delUsed.status,
    );

    const cols = [
      {
        label: "Publications",
        metric: "PUBLICATIONS",
        filter: {},
        aggregate: "COUNT_UNIQUE",
      },
      {
        label: "Publication entries",
        metric: "PUBLICATIONS",
        filter: {},
        aggregate: "COUNT_CLAIMS",
      },
    ];
    const badCol = await a("/custom-reports", "POST", dean.token, {
      name: "Bad",
      groupBy: "NONE",
      years: 1,
      visibility: "PRIVATE",
      columns: [
        {
          label: "Marks",
          metric: "APPRAISAL_MARKS",
          filter: {},
          aggregate: "SUM_VALUE",
        },
      ],
    });
    assert(
      bad(badCol),
      "Appraisal marks cannot be put in a custom report",
      badCol.status,
    );
    const shared = await a("/custom-reports", "POST", dean.token, {
      name: `P88 Leadership report ${stamp}`,
      groupBy: "DEPARTMENT",
      years: 1,
      visibility: "LEADERSHIP",
      columns: cols,
    });
    const priv = await a("/custom-reports", "POST", dean.token, {
      name: `P88 Private report ${stamp}`,
      groupBy: "FACULTY",
      years: 1,
      visibility: "PRIVATE",
      columns: cols,
    });
    assert(
      shared.status === 201 && priv.status === 201,
      "The Dean saves reports",
      [shared.data?.message, priv.data?.message],
    );
    assert(
      (
        await a("/custom-reports", "POST", facX.token, {
          name: "Mine",
          groupBy: "NONE",
          years: 1,
          visibility: "PRIVATE",
          columns: cols,
        })
      ).status === 403,
      "Faculty cannot make custom reports",
    );
    const runD = await a(
      `/custom-reports/${shared.data?.data?._id}/run?academicYear=${AY}`,
      "GET",
      dean.token,
    );
    const cseRow = (runD.data?.data?.rows ?? []).find((r: any) =>
      String(r.label).includes("(CSE)"),
    );
    assert(
      runD.status === 200 &&
        cseRow &&
        cseRow.cells[1].verified - cseRow.cells[0].verified >= 1,
      "A joint paper counts once in the publications column, twice as entries",
      cseRow?.cells?.map((c: any) => [c.verified, c.provisional]),
    );
    const runH = await a(
      `/custom-reports/${shared.data?.data?._id}/run?academicYear=${AY}`,
      "GET",
      hod.token,
    );
    assert(
      runH.status === 200 &&
        runH.data?.data?.rows?.length === 1 &&
        String(runH.data.data.rows[0].label).includes("(CSE)"),
      "A HoD running a shared report sees only their own department",
      runH.data?.data?.rows?.map((r: any) => r.label),
    );
    const hodOther = await a(
      `/custom-reports/${shared.data?.data?._id}/run?academicYear=${AY}&departmentId=${fx.ece._id}`,
      "GET",
      hod.token,
    );
    assert(
      hodOther.status === 403,
      "and cannot ask for another department",
      hodOther.status,
    );
    assert(
      (
        await a(
          `/custom-reports/${priv.data?.data?._id}/run?academicYear=${AY}`,
          "GET",
          hod.token,
        )
      ).status === 404,
      "Someone else's private report is not visible",
    );
    const csv2 = await a(
      `/custom-reports/${shared.data?.data?._id}/export?academicYear=${AY}&format=csv`,
      "GET",
      dean.token,
    );
    const xlsx = await a(
      `/custom-reports/${shared.data?.data?._id}/export?academicYear=${AY}&format=xlsx`,
      "GET",
      dean.token,
    );
    assert(
      csv2.status === 200 &&
        csv2.buf.toString("utf8").includes("Publications (verified)") &&
        xlsx.status === 200 &&
        xlsx.buf.subarray(0, 2).toString() === "PK",
      "Saved reports export to CSV and Excel",
      [csv2.status, xlsx.status],
    );
    const editOther = await a(
      `/custom-reports/${shared.data?.data?._id}`,
      "PUT",
      principal.token,
      {
        name: "Taken over",
        groupBy: "NONE",
        years: 1,
        visibility: "LEADERSHIP",
        columns: cols,
      },
    );
    assert(
      editOther.status === 403,
      "Only the person who made a report can change it",
      editOther.status,
    );

    // ------------------------------------------------------------------
    console.log(
      "\n--- 6. Acceptance check 7: other institutions and confidential appraisals ---",
    );
    if (adminB) {
      const crossInt = await a("/integrations", "GET", adminB.token);
      const crossGov = await a(
        `/governance/exports/${expId}/download`,
        "GET",
        adminB.token,
      );
      const crossVal = await a(path_, "GET", adminB.token);
      const crossRep = await a(
        `/custom-reports/${shared.data?.data?._id}/run?academicYear=${AY}`,
        "GET",
        adminB.token,
      );
      assert(
        [crossInt, crossGov, crossVal, crossRep].every(
          (r) => r.status === 401 || r.status === 403,
        ),
        "An administrator of another institution reaches none of these",
        [crossInt.status, crossGov.status, crossVal.status, crossRep.status],
      );
      const ownB = await call(
        "testb",
        `/governance/exports/${expId}/download`,
        "GET",
        adminB.token,
      );
      assert(
        ownB.status === 404,
        "Through their own institution, the other's export does not exist",
        ownB.status,
      );
      const ownBVal = await call("testb", path_, "GET", adminB.token);
      assert(
        ownBVal.status === 404 || ownBVal.status === 403,
        "nor do the other's records",
        ownBVal.status,
      );
    } else {
      assert(true, "Tenant B not seeded: isolation checks skipped");
    }
    const peer = await a(
      `/scorecards/faculty/${fx.x.f._id}?academicYear=${AY}`,
      "GET",
      facY.token,
    );
    assert(
      peer.status === 403,
      "A colleague cannot open another faculty member's appraisal",
      peer.status,
    );
    if (hodEce) {
      const otherHod = await a(
        `/scorecards/faculty/${fx.x.f._id}?academicYear=${AY}`,
        "GET",
        hodEce.token,
      );
      assert(
        otherHod.status === 403,
        "Another department's HoD cannot open it either",
        otherHod.status,
      );
    }
    const listPeer = await a(
      `/scorecards?academicYear=${AY}`,
      "GET",
      facY.token,
    );
    assert(
      listPeer.status === 403 ||
        (listPeer.status === 200 &&
          !JSON.stringify(listPeer.data).includes(String(fx.x.f._id))),
      "Faculty cannot list other people’s appraisals",
      listPeer.status,
    );
    const trackerFac = await a(
      `/performance/tracker?academicYear=${AY}`,
      "GET",
      facX.token,
    );
    assert(
      trackerFac.status === 403,
      "Faculty cannot open the department tracker with its appraisal column",
      trackerFac.status,
    );
  } finally {
    if (stub) await new Promise((r) => stub!.server.close(() => r(undefined)));
    if (settingsBefore)
      await a("/admin/settings", "PUT", admin.token, settingsBefore).catch(
        () => undefined,
      );
    await inA(async () => {
      await IntegrationSetting.deleteMany({});
      await ReminderRule.deleteMany({});
      await ReminderLog.deleteMany({});
      await AutomationState.deleteMany({});
      await DataPolicy.deleteMany({});
      const exports = await DataExport.find({
        reason: { $regex: stamp },
      }).lean();
      for (const e of exports)
        if (e.fileName)
          fs.rmSync(
            path.join(tenantSecureRoot(), "exports", path.basename(e.fileName)),
            { force: true },
          );
      await DataExport.deleteMany({ reason: { $regex: stamp } });
      await ErasureRequest.deleteMany({ facultyId: { $in: created.faculty } });
      await CustomFieldValues.deleteMany({ recordId: fx.pending._id });
      await CustomField.deleteMany({ key: { $regex: stamp } });
      await SavedReport.deleteMany({ name: { $regex: stamp } });
      await Notification.deleteMany({
        $or: [
          { type: "REMINDER", createdAt: { $gte: started } },
          { title: { $regex: stamp } },
        ],
      });
      await CitationProfile.deleteMany({ facultyId: { $in: created.faculty } });
      if (partnerId) await PartnerInstitution.deleteOne({ _id: partnerId });
      await Publication.deleteMany({ title: { $regex: stamp } });
      await Project.deleteMany({ title: { $regex: stamp } });
      await Faculty.deleteMany({ _id: { $in: created.faculty } });
      await User.deleteMany({ _id: { $in: created.users } });
    });
    await mongoose.disconnect();
  }

  console.log(
    "\n================================================================",
  );
  console.log(`  RESULTS: ${passed} passed, ${failed} failed`);
  console.log(
    "================================================================",
  );
  if (failed > 0) process.exit(1);
}

run().catch(async (e) => {
  console.error("Test run crashed:", e);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
