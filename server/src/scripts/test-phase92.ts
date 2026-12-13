// PHASE 92 — INVITATIONS THROUGH RESEND, 24-HOUR ONE-TIME PASSWORDS
// (1) email goes through Resend's API when RESEND_API_KEY is set (Resend is replaced by a stand-in
//     here; nothing is sent for real) and a refusal is reported without the key;
// (2) an institution administrator's "Add user" emails a one-time password instead of showing one,
//     and the person must choose their own password on first sign-in;
// (3) a one-time password works for 24 hours and is refused after that.
import "./dev-seed/requireDevEnvironment.js";
import mongoose, { Types } from "mongoose";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { User } from "../models/User.js";
import { Faculty } from "../models/Faculty.js";
import { Department } from "../models/Department.js";
import { env } from "../config/env.js";
import { mailService, mailTransport } from "../services/mail.service.js";
import { ONE_TIME_PASSWORD_TTL_MS } from "../services/auth.service.js";
import { runInTenant, type TenantContext } from "../tenancy/context.js";
import { tenantDbName } from "../tenancy/dbNames.js";
import { generateToken } from "../utils/jwt.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
const ROOT = process.env.TEST_API_ROOT || "http://localhost:5055/api";
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/kpriet-fms";
const OUTBOX = path.resolve(process.cwd(), process.env.MAIL_OUTBOX_DIR || "mail-outbox");
const HOUR = 3_600_000;

let passed = 0;
let failed = 0;
function assert(ok: boolean, name: string, detail?: unknown) {
  if (ok) {
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 600)}` : ""}`);
    failed++;
  }
}

/** Cookie-jar client (keeps the CSRF cookie and sends its header like the web app). */
class Client {
  cookies = new Map<string, string>();
  constructor(private bearer?: string) {}
  async request(method: string, url: string, body?: unknown, opts: { csrf?: boolean } = {}) {
    if (!this.cookies.has("fms_csrf_token") && opts.csrf !== false) await this.request("GET", "/health", undefined, { csrf: false });
    const headers: Record<string, string> = {};
    if (body) headers["Content-Type"] = "application/json";
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (opts.csrf !== false && this.cookies.has("fms_csrf_token")) headers["x-csrf-token"] = this.cookies.get("fms_csrf_token")!;
    if (this.bearer) headers.Authorization = `Bearer ${this.bearer}`;
    const res = await fetch(`${ROOT}${url}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const [k, ...v] = pair.split("=");
      if (/expires=Thu, 01 Jan 1970/i.test(c) || v.join("=") === "") this.cookies.delete(k);
      else this.cookies.set(k, v.join("="));
    }
    const json = (await res.json().catch(() => null)) as any;
    return { status: res.status, data: json?.data, message: json?.message as string | undefined };
  }
}

function latestMail(to: string): { subject: string; text: string; code?: string } | undefined {
  if (!fs.existsSync(OUTBOX)) return undefined;
  return fs
    .readdirSync(OUTBOX)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), "utf8")))
    .reverse()
    .find((m) => m.to === to);
}

const A: TenantContext = { code: "testa", dbName: tenantDbName("testa"), institutionId: "" };
const inA = <R>(fn: () => Promise<R> | R) => runInTenant(A, async () => fn());

async function run() {
  console.log("================================================================");
  console.log("  PHASE 92 — RESEND DELIVERY, 24-HOUR ONE-TIME PASSWORDS");
  console.log("================================================================");

  await mongoose.connect(MONGODB_URI);
  const stamp = String(Date.now()).slice(-6);
  const emails: string[] = [];

  // ------------------------------------------------------------------
  console.log("\n--- 1. Delivery through Resend (stand-in; nothing is really sent) ---");
  const realFetch = globalThis.fetch;
  const savedKey = env.RESEND_API_KEY;
  const fakeKey = `re_test_${stamp}_secretpart`;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  let reply: { status: number; body: unknown } = { status: 200, body: { id: "stub-1" } };
  try {
    assert(mailTransport() === (env.SMTP_HOST ? "smtp" : "outbox"), "Without a Resend key, email uses SMTP or the outbox as before", mailTransport());
    (env as any).RESEND_API_KEY = fakeKey;
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    assert(mailTransport() === "resend", "With RESEND_API_KEY set, Resend is used ahead of SMTP and the outbox");

    const ok = await mailService.send({ to: `resend.${stamp}@college.edu`, subject: "Hello", lines: ["Line one"], code: "Abc123!xyz" });
    const sent = calls[0];
    const body = sent ? JSON.parse(String(sent.init.body)) : {};
    const auth = sent ? (sent.init.headers as Record<string, string>).Authorization : "";
    assert(ok === true && calls.length === 1, "A message accepted by Resend counts as sent", { ok, calls: calls.length });
    assert(sent?.url === "https://api.resend.com/emails" && sent?.init.method === "POST", "It is posted to Resend's email API", sent?.url);
    assert(auth === `Bearer ${fakeKey}`, "The API key goes only in the Authorization header");
    assert(
      Array.isArray(body.to) && body.to[0] === `resend.${stamp}@college.edu` && body.subject.endsWith("Hello") && /Abc123!xyz/.test(body.html) && /Abc123!xyz/.test(body.text),
      "Recipient, subject, and both HTML and plain-text bodies (with the code) are sent",
      { to: body.to, subject: body.subject }
    );
    const address = /<([^>]+)>/.exec(env.MAIL_FROM)?.[1] ?? env.MAIL_FROM;
    assert(typeof body.from === "string" && body.from.includes(`<${address}>`), "The sender uses the MAIL_FROM address", body.from);
    assert(!JSON.stringify(body).includes(fakeKey), "The key is never part of the message itself");

    reply = { status: 403, body: { name: "validation_error", message: "The college.edu domain is not verified." } };
    const refused = await mailService.send({ to: `resend2.${stamp}@college.edu`, subject: "Hello", lines: ["x"] });
    assert(refused === false, "A message Resend refuses counts as not sent (callers report it), without throwing", refused);
    const t = await mailService.test(`resend3.${stamp}@college.edu`);
    assert(t.via === "resend" && t.ok === false && /not verified/.test(t.error ?? "") && !(t.error ?? "").includes(fakeKey), "The console test reports Resend's reason, never the key", t);
    reply = { status: 200, body: { id: "stub-2" } };
    const t2 = await mailService.test(`resend4.${stamp}@college.edu`);
    assert(t2.via === "resend" && t2.ok === true, "The console test reports success through Resend", t2);
  } finally {
    globalThis.fetch = realFetch;
    (env as any).RESEND_API_KEY = savedKey;
  }

  const cleanup = async () => {
    await inA(async () => {
      const ids = (await User.find({ email: { $in: emails } }).select("_id").lean()).map((u) => u._id as Types.ObjectId);
      await Faculty.deleteMany({ userId: { $in: ids } });
      await User.deleteMany({ _id: { $in: ids } });
    });
  };

  try {
    const adminUser = await inA(() => User.findOne({ email: "admin@college.edu" }).lean());
    if (!adminUser) throw new Error("Seed admin missing");
    const adminToken = await inA(() => generateToken({ id: String(adminUser._id), email: adminUser.email, role: adminUser.role } as any));
    const admin = new Client(adminToken);
    const cse = await inA(() => Department.findOne({ code: "CSE" }).lean());
    if (!cse) throw new Error("Seed department CSE missing");

    // ------------------------------------------------------------------
    console.log("\n--- 2. An institution administrator adds a person: emailed invitation ---");
    const person = { employeeId: `P92A${stamp}`, name: `Dr. P92 Asha ${stamp}`, email: `p92.asha.${stamp}@college.edu`, role: "FACULTY", departmentId: String(cse._id), designation: "Assistant Professor", password: "Chosen@ByAdmin2026" };
    emails.push(person.email);
    const before = Date.now();
    const created = await admin.request("POST", "/t/testa/admin/users", person);
    assert(created.status === 201 && created.data?.invitationSent === true, "The account is created and its invitation is emailed", created);
    assert(created.data && !("generatedPassword" in created.data) && !JSON.stringify(created.data).includes("Chosen@ByAdmin2026"), "No password is returned to the administrator");
    assert(/one-time password was emailed/.test(created.message ?? ""), "The administrator is told it was emailed", created.message);
    const stored = await inA(() => User.findOne({ email: person.email }).select("mustChangePassword oneTimePasswordExpiresAt invitedAt").lean());
    const exp = stored?.oneTimePasswordExpiresAt ? new Date(stored.oneTimePasswordExpiresAt).getTime() : 0;
    assert(stored?.mustChangePassword === true, "The person must choose their own password");
    assert(ONE_TIME_PASSWORD_TTL_MS === 24 * HOUR && exp >= before + 24 * HOUR - 60_000 && exp <= Date.now() + 24 * HOUR + 60_000, "The one-time password expires 24 hours after it is sent", new Date(exp));
    const mail = latestMail(person.email);
    const oneTime = mail?.code ?? "";
    assert(oneTime.length === 14, "The email carries a one-time password", mail?.subject);
    assert(/24 hours/.test(mail?.text ?? "") && /choose your own password/i.test(mail?.text ?? ""), "The email says it works for 24 hours and that they will choose their own password", mail?.text);

    const ignored = await new Client().request("POST", "/t/testa/auth/login", { identifier: person.email, password: person.password });
    assert(ignored.status === 401, "A password typed by the administrator is ignored", ignored.status);

    console.log("\n--- 3. First sign-in with the one-time password, then their own ---");
    const user = new Client();
    const first = await user.request("POST", "/t/testa/auth/login", { identifier: person.email, password: oneTime });
    assert(first.status === 200 && first.data?.mustChangePassword === true, "Signing in with the one-time password works and asks for a new password", first);
    assert((await user.request("GET", "/t/testa/publications")).status === 403, "Nothing else works until they choose their own password");
    const own = `Own@Pass${stamp}!`;
    const changed = await user.request("POST", "/t/testa/auth/change-password", { currentPassword: oneTime, newPassword: own });
    assert(changed.status === 200, "They choose their own password", changed);
    assert((await user.request("GET", "/t/testa/publications")).status === 200, "The app then works normally");
    assert((await new Client().request("POST", "/t/testa/auth/login", { identifier: person.email, password: oneTime })).status === 401, "The one-time password stops working");
    assert((await new Client().request("POST", "/t/testa/auth/login", { identifier: person.email, password: own })).status === 200, "Their own password works");

    // ------------------------------------------------------------------
    console.log("\n--- 4. After 24 hours the one-time password is refused ---");
    const late = { employeeId: `P92B${stamp}`, name: `Dr. P92 Bala ${stamp}`, email: `p92.bala.${stamp}@college.edu`, role: "FACULTY", departmentId: String(cse._id) };
    emails.push(late.email);
    assert((await admin.request("POST", "/t/testa/admin/users", late)).status === 201, "A second person is added");
    const lateCode = latestMail(late.email)?.code ?? "";
    // 23 hours later it still works…
    await inA(() => User.updateOne({ email: late.email }, { $set: { oneTimePasswordExpiresAt: new Date(Date.now() + HOUR) } }));
    const within = await new Client().request("POST", "/t/testa/auth/login", { identifier: late.email, password: lateCode });
    assert(within.status === 200 && within.data?.mustChangePassword === true, "Within the 24 hours it still works", within.status);
    // …just past 24 hours it does not
    await inA(() => User.updateOne({ email: late.email }, { $set: { oneTimePasswordExpiresAt: new Date(Date.now() - 60_000) } }));
    const expired = await new Client().request("POST", "/t/testa/auth/login", { identifier: late.email, password: lateCode });
    assert(expired.status === 401 && /expired/i.test(expired.message ?? ""), "After 24 hours it is refused with a clear message", expired);

    console.log("\n--- 5. The institution administrator can send a new invitation ---");
    await inA(() => User.updateOne({ email: late.email }, { $set: { invitedAt: new Date(Date.now() - 25 * HOUR) } }));
    const remind = await admin.request("POST", "/t/testa/admin/users/invitations/remind", { userIds: [String((await inA(() => User.findOne({ email: late.email }).lean()))!._id)] });
    const newCode = latestMail(late.email)?.code ?? "";
    assert(remind.status === 200 && remind.data?.sent === 1 && newCode.length === 14 && newCode !== lateCode, "A fresh invitation goes out with a new one-time password", remind);
    const restored = await inA(() => User.findOne({ email: late.email }).select("oneTimePasswordExpiresAt").lean());
    const exp2 = restored?.oneTimePasswordExpiresAt ? new Date(restored.oneTimePasswordExpiresAt).getTime() - Date.now() : 0;
    assert(exp2 > 23.9 * HOUR && exp2 <= 24 * HOUR, "The new one-time password also lasts 24 hours", exp2 / HOUR);
    assert((await new Client().request("POST", "/t/testa/auth/login", { identifier: late.email, password: newCode })).status === 200, "The new one-time password works");

    console.log("\n--- 6. Inactive accounts and non-administrators ---");
    const inactive = { employeeId: `P92C${stamp}`, name: `Dr. P92 Chitra ${stamp}`, email: `p92.chitra.${stamp}@college.edu`, role: "FACULTY", departmentId: String(cse._id), status: "INACTIVE" };
    emails.push(inactive.email);
    const off = await admin.request("POST", "/t/testa/admin/users", inactive);
    assert(off.status === 201 && off.data?.invitationSent === false && !latestMail(inactive.email), "An inactive account is created without an invitation", off);
    const facultyUser = await inA(() => User.findOne({ email: person.email }).lean());
    const facToken = await inA(() => generateToken({ id: String(facultyUser!._id), email: facultyUser!.email, role: facultyUser!.role } as any));
    const sneaky = { employeeId: `P92D${stamp}`, name: "Sneaky", email: `p92.sneaky.${stamp}@college.edu`, role: "ADMIN" };
    emails.push(sneaky.email);
    assert((await new Client(facToken).request("POST", "/t/testa/admin/users", sneaky)).status === 403, "A faculty member cannot add accounts or send invitations");
  } finally {
    await cleanup();
  }

  console.log("\n================================================================");
  console.log(`  PHASE 92 RESULTS: ${passed} passed, ${failed} failed`);
  console.log("================================================================");
  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(async (err) => {
  console.error("Test run crashed:", err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
