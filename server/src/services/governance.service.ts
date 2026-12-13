import fs from "fs";
import { readStoredFileSync, writeEncryptedFileSync } from '../utils/fileCrypto.js';
import path from "path";
import { Types } from "mongoose";
import { z } from "zod";
import type { Request } from "express";
import {
  DataPolicy,
  DataExport,
  ErasureRequest,
  ReminderLog,
  AutomationState,
  RETENTION_FLOORS,
  type IDataPolicy,
} from "../models/Governance.js";
import { Notification } from "../models/Notification.js";
import { Faculty } from "../models/Faculty.js";
import { User } from "../models/User.js";
import { Session } from "../models/Session.js";
import { Student } from "../models/Student.js";
import { StudentMentoring } from "../models/StudentMentoring.js";
import { StudentProject } from "../models/StudentProject.js";
import { Project } from "../models/Project.js";
import { tenantConnection } from "../tenancy/tenantModel.js";
import { requireTenant } from "../tenancy/context.js";
import {
  tenantSecureRoot,
  tenantUploadsRoot,
  ensureDir,
} from "../tenancy/files.js";
import { buildZip, type ZipEntry } from "../utils/zip.js";
import { recordAudit } from "../audit/auditLogger.js";
import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";

/**
 * Data governance (addendum 5.2): retention rules with floors the institution cannot go below,
 * a full export of the institution's own data (it owns it), and erasure of a departed member's
 * personal details, which needs a second senior person to approve. Research records stay: they are
 * the institution's scholarly record, and the name on them is kept.
 */

type Actor = { id: string; name?: string; role: string };
const OWNERS = ["ADMIN", "PRINCIPAL"];
const DAY = 86_400_000;
const FILE_BUDGET = 500 * 1024 * 1024;

export const policyInput = z.object({
  readNotificationsDays: z
    .number()
    .int()
    .min(RETENTION_FLOORS.readNotificationsDays)
    .max(3650),
  allNotificationsDays: z
    .number()
    .int()
    .min(RETENTION_FLOORS.allNotificationsDays)
    .max(3650),
  reminderLogDays: z
    .number()
    .int()
    .min(RETENTION_FLOORS.reminderLogDays)
    .max(3650),
  exportFilesDays: z
    .number()
    .int()
    .min(RETENTION_FLOORS.exportFilesDays)
    .max(90),
  personalDataYearsAfterExit: z.number().int().min(0).max(50),
  autoPurge: z.boolean(),
});
export const exportInput = z.object({
  reason: z.string().trim().min(5).max(500),
  includeFiles: z.boolean().default(false),
});
export const erasureInput = z.object({
  facultyId: z.string().regex(/^[a-f0-9]{24}$/),
  reason: z.string().trim().min(10).max(500),
});
export const studentErasureInput = z.object({
  studentId: z.string().regex(/^[a-f0-9]{24}$/),
  reason: z.string().trim().min(10).max(500),
});
/** How an erased student is shown from then on; the register number stays so records stay linked */
export const erasedStudentLabel = (registerNumber: string) => `Former student (…${registerNumber.slice(-4)})`;
export const maskRegisterNumber = (registerNumber: string) => `••••${registerNumber.slice(-4)}`;
export const decisionInput = z.object({
  approve: z.boolean(),
  comment: z.string().trim().max(500).optional(),
});

/** Collections never exported: live sign-in sessions */
const SKIP_COLLECTIONS = /^(sessions|system\.)/;
/** Field names never exported: passwords, codes, tokens and stored keys */
const SECRET_KEY =
  /^(passwordHash|apiKeyEnc|calendarFeedTokenHash|twoFactor|passwordReset|emailVerification|recoveryCodes|refreshToken)$|secret|token(?!s?Count)/i;

function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (
    v &&
    typeof v === "object" &&
    !(v instanceof Date) &&
    !(v instanceof Types.ObjectId) &&
    !Buffer.isBuffer(v)
  ) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) continue;
      out[k] = scrub(x);
    }
    return out;
  }
  return v;
}

/** Personal details cleared on erasure (faculty profile and account) */
const ERASED_FACULTY_FIELDS = [
  "basicInfo.dateOfBirth",
  "basicInfo.bloodGroup",
  "basicInfo.panNumber",
  "basicInfo.aadharNumber",
  "basicInfo.alternateEmail",
  "basicInfo.contactNumber",
  "basicInfo.emergencyContact",
  "basicInfo.permanentAddress",
  "basicInfo.communicationAddress",
  "profilePhoto",
  "employment.biometricId",
] as const;

class GovernanceService {
  private assertOwner(user: Actor) {
    if (!OWNERS.includes(user.role))
      throw AppError.forbidden(
        "Only the Principal or an administrator can do this.",
      );
  }

  async policy(): Promise<IDataPolicy> {
    const p = await DataPolicy.findOne({ key: "policy" }).lean();
    if (p) return p as IDataPolicy;
    return new DataPolicy({ key: "policy" }).toObject() as IDataPolicy;
  }

  async overview(user: Actor) {
    this.assertOwner(user);
    const [policy, state, exports, erasures] = await Promise.all([
      this.policy(),
      AutomationState.find({ key: { $in: ["retention", "reminders"] } }).lean(),
      DataExport.find().sort({ createdAt: -1 }).limit(20).lean(),
      ErasureRequest.find().sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    return {
      policy,
      floors: RETENTION_FLOORS,
      lastPurge: state.find((s) => s.key === "retention"),
      exports: exports.map((e) => ({
        ...e,
        status:
          e.status === "READY" && new Date(e.expiresAt) < new Date()
            ? "EXPIRED"
            : e.status,
      })),
      erasures,
      notes: [
        "The audit log is append-only and kept permanently; every purge, export and erasure is recorded in it.",
        "Backups follow the platform backup schedule and their own retention; they are not changed here.",
        "Research and activity records are never purged: they are the institution’s scholarly record.",
      ],
    };
  }

  async updatePolicy(
    input: z.infer<typeof policyInput>,
    user: Actor,
    req?: Request,
  ) {
    this.assertOwner(user);
    if (input.allNotificationsDays < input.readNotificationsDays)
      throw AppError.badRequest(
        "Unread notifications cannot be kept for less time than read ones.",
      );
    const before = await this.policy();
    await DataPolicy.updateOne(
      { key: "policy" },
      {
        $set: {
          ...input,
          updatedBy: new Types.ObjectId(user.id),
          updatedByName: user.name,
        },
      },
      { upsert: true, runValidators: true },
    );
    const after = await this.policy();
    await recordAudit({
      userId: user.id,
      action: "DATA_POLICY_UPDATED",
      module: "GOVERNANCE",
      resource: "DataPolicy",
      previousState: before,
      newState: after,
      req,
    } as any);
    return after;
  }

  /** Removes what the retention rules say has expired. A dry run only counts. */
  async purge(opts: {
    dryRun: boolean;
    now?: Date;
    user?: Actor | null;
    req?: Request;
  }) {
    if (opts.user) this.assertOwner(opts.user);
    const now = opts.now ?? new Date();
    const p = await this.policy();
    const before = (days: number) => new Date(now.getTime() - days * DAY);
    const filters = {
      readNotifications: {
        isRead: true,
        createdAt: { $lt: before(p.readNotificationsDays) },
      },
      allNotifications: { createdAt: { $lt: before(p.allNotificationsDays) } },
      reminderLog: { lastSentAt: { $lt: before(p.reminderLogDays) } },
    };
    const expiredExports = await DataExport.find({
      status: "READY",
      expiresAt: { $lt: now },
    }).lean();
    const counts = {
      notifications: (await Notification.countDocuments({
        $or: [filters.readNotifications, filters.allNotifications],
      } as never)) as number,
      reminderLog: await ReminderLog.countDocuments(
        filters.reminderLog as never,
      ),
      exportFiles: expiredExports.length,
    };
    if (!opts.dryRun) {
      await Notification.deleteMany({
        $or: [filters.readNotifications, filters.allNotifications],
      } as never);
      await ReminderLog.deleteMany(filters.reminderLog as never);
      for (const e of expiredExports) {
        if (e.fileName)
          fs.rmSync(path.join(this.exportDir(), path.basename(e.fileName)), {
            force: true,
          });
        await DataExport.updateOne(
          { _id: e._id },
          { $set: { status: "EXPIRED" } },
        );
      }
      const summary = `Removed ${counts.notifications} notifications, ${counts.reminderLog} reminder log lines and ${counts.exportFiles} expired export files`;
      await AutomationState.updateOne(
        { key: "retention" },
        { $set: { lastRunAt: now, lastSummary: summary } },
        { upsert: true },
      );
      await recordAudit({
        userId: opts.user?.id,
        action: "DATA_RETENTION_PURGE",
        module: "GOVERNANCE",
        resource: "DataPolicy",
        details: { ...counts, scheduled: !opts.user },
        req: opts.req,
      } as any);
    }
    return { dryRun: opts.dryRun, policy: p, counts };
  }

  private exportDir() {
    return ensureDir(path.join(tenantSecureRoot(), "exports"));
  }

  /** The institution's own data: every collection as JSON lines, with sign-in secrets removed */
  async createExport(
    input: z.infer<typeof exportInput>,
    user: Actor,
    req?: Request,
  ) {
    this.assertOwner(user);
    const p = await this.policy();
    const db = tenantConnection().db!;
    const names = (await db.listCollections().toArray())
      .map((c) => c.name)
      .filter((n) => !SKIP_COLLECTIONS.test(n))
      .sort();
    const entries: ZipEntry[] = [];
    const collections: Array<{ name: string; documents: number }> = [];
    for (const name of names) {
      const lines: string[] = [];
      const cursor = db.collection(name).find({});
      for await (const doc of cursor) lines.push(JSON.stringify(scrub(doc)));
      collections.push({ name, documents: lines.length });
      entries.push({
        name: `data/${name}.jsonl`,
        data: Buffer.from(lines.join("\n"), "utf8"),
      });
    }
    let filesIncluded = 0;
    let filesSkipped = 0;
    if (input.includeFiles) {
      const root = tenantUploadsRoot();
      let budget = FILE_BUDGET;
      const walk = (dir: string) => {
        if (!fs.existsSync(dir)) return;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) walk(full);
          else if (ent.isFile()) {
            const size = fs.statSync(full).size;
            if (size > budget) {
              filesSkipped++;
              continue;
            }
            budget -= size;
            entries.push({
              name: `uploads/${path.relative(root, full).split(path.sep).join("/")}`,
              data: readStoredFileSync(full),
            });
            filesIncluded++;
          }
        }
      };
      walk(root);
    }
    const readme = [
      `Data export for institution "${requireTenant().code}"`,
      `Prepared ${new Date().toISOString()} by ${user.name ?? user.id} (${user.role}). Reason: ${input.reason}`,
      "",
      "data/<collection>.jsonl holds one JSON document per line, exactly as stored (ids are MongoDB extended JSON).",
      "Passwords, two-factor secrets, sign-in tokens, stored API keys and live sessions are left out.",
      input.includeFiles
        ? `uploads/ holds ${filesIncluded} uploaded files${filesSkipped ? `; ${filesSkipped} were left out to keep the file under 500 MB` : ""}.`
        : "Uploaded files are not included in this export.",
      "",
      "Collections:",
      ...collections.map((c) => `  ${c.name}: ${c.documents}`),
    ].join("\n");
    entries.unshift({ name: "README.txt", data: Buffer.from(readme, "utf8") });
    const zip = buildZip(entries);
    const id = new Types.ObjectId();
    const fileName = `export-${id}.zip`;
    writeEncryptedFileSync(path.join(this.exportDir(), fileName), zip, 'w');
    const doc = await DataExport.create({
      _id: id,
      status: "READY",
      includeFiles: input.includeFiles,
      fileName,
      size: zip.length,
      collections,
      filesIncluded,
      filesSkipped,
      requestedBy: new Types.ObjectId(user.id),
      requestedByName: user.name ?? "Administrator",
      reason: input.reason,
      expiresAt: new Date(Date.now() + p.exportFilesDays * DAY),
    });
    await recordAudit({
      userId: user.id,
      action: "DATA_EXPORT_CREATED",
      module: "GOVERNANCE",
      resource: "DataExport",
      resourceId: String(id),
      details: {
        reason: input.reason,
        includeFiles: input.includeFiles,
        size: zip.length,
        collections: collections.length,
      },
      req,
    } as any);
    return doc.toObject();
  }

  async downloadExport(id: string, user: Actor, req?: Request) {
    this.assertOwner(user);
    if (!Types.ObjectId.isValid(id))
      throw AppError.notFound("Export not found.");
    const e = await DataExport.findById(id);
    if (!e || !e.fileName) throw AppError.notFound("Export not found.");
    if (e.status !== "READY" || e.expiresAt < new Date())
      throw new AppError(
        "This export has expired. Prepare a new one.",
        410,
        "EXPORT_EXPIRED",
      );
    const file = path.join(this.exportDir(), path.basename(e.fileName));
    if (!fs.existsSync(file))
      throw new AppError(
        "The export file is no longer available. Prepare a new one.",
        410,
        "EXPORT_EXPIRED",
      );
    e.downloads.push({ at: new Date(), byName: user.name ?? user.id });
    await e.save();
    await recordAudit({
      userId: user.id,
      action: "DATA_EXPORT_DOWNLOADED",
      module: "GOVERNANCE",
      resource: "DataExport",
      resourceId: id,
      req,
    } as any);
    return {
      body: readStoredFileSync(file),
      name: `${requireTenant().code}-data-${e.createdAt.toISOString().slice(0, 10)}.zip`,
    };
  }

  // ───────── erasure of a departed member's personal details ─────────

  /** Inactive members, with how long ago their account last changed (the best date held for leaving) */
  async erasureCandidates(user: Actor) {
    this.assertOwner(user);
    const p = await this.policy();
    const users = await User.find({
      role: "FACULTY",
      status: { $in: ["INACTIVE", "SUSPENDED"] },
    })
      .select("name employeeId updatedAt status")
      .lean();
    const faculty = await Faculty.find({
      userId: { $in: users.map((u) => u._id) },
    })
      .select("name employeeId userId departmentId")
      .populate("departmentId", "code")
      .lean();
    const open = new Set(
      (
        await ErasureRequest.find({ status: { $in: ["REQUESTED", "APPLIED"] } })
          .select("facultyId status")
          .lean()
      ).map((r) => String(r.facultyId)),
    );
    return faculty.map((f) => {
      const u = users.find((x) => String(x._id) === String(f.userId))!;
      const years =
        (Date.now() - new Date(u.updatedAt as Date).getTime()) / (365 * DAY);
      return {
        facultyId: String(f._id),
        name: f.name,
        employeeId: f.employeeId,
        department: (f.departmentId as any)?.code,
        accountStatus: u.status,
        inactiveSince: u.updatedAt,
        pastGuide:
          p.personalDataYearsAfterExit > 0 &&
          years >= p.personalDataYearsAfterExit,
        hasRequest: open.has(String(f._id)),
      };
    });
  }

  async requestErasure(
    input: z.infer<typeof erasureInput>,
    user: Actor,
    req?: Request,
  ) {
    this.assertOwner(user);
    const f = await Faculty.findById(input.facultyId)
      .select("name employeeId userId")
      .lean();
    if (!f) throw AppError.notFound("Faculty member not found.");
    const u = f.userId
      ? await User.findById(f.userId).select("status").lean()
      : null;
    if (u && u.status === "ACTIVE")
      throw new AppError(
        "Deactivate the account first: only departed members can have their personal details erased.",
        409,
        "MEMBER_STILL_ACTIVE",
      );
    if (
      await ErasureRequest.exists({
        facultyId: f._id,
        status: { $in: ["REQUESTED", "APPLIED"] },
      })
    )
      throw new AppError(
        "There is already an erasure request for this member.",
        409,
        "ERASURE_EXISTS",
      );
    const doc = await ErasureRequest.create({
      facultyId: f._id,
      userId: f.userId,
      facultyName: f.name,
      employeeId: f.employeeId,
      reason: input.reason,
      requestedBy: new Types.ObjectId(user.id),
      requestedByName: user.name ?? "Administrator",
    });
    await recordAudit({
      userId: user.id,
      action: "ERASURE_REQUESTED",
      module: "GOVERNANCE",
      resource: "Faculty",
      resourceId: String(f._id),
      details: { reason: input.reason },
      req,
    } as any);
    return doc.toObject();
  }

  /** Graduated or departed students whose personal details may be erased */
  async studentErasureCandidates(user: Actor) {
    this.assertOwner(user);
    const p = await this.policy();
    const students = await Student.find({ status: { $in: ["GRADUATED", "LEFT"] }, personalDataErasedAt: { $exists: false } })
      .select("name registerNumber batch status departmentId updatedAt")
      .populate("departmentId", "code")
      .sort({ batch: 1, registerNumber: 1 })
      .limit(2000)
      .lean();
    const open = new Set(
      (await ErasureRequest.find({ subjectType: "STUDENT", status: "REQUESTED" }).select("studentId").lean()).map((r) => String(r.studentId)),
    );
    return students.map((s) => {
      const years = (Date.now() - new Date(s.updatedAt as Date).getTime()) / (365 * DAY);
      return {
        studentId: String(s._id),
        name: s.name,
        registerNumber: s.registerNumber,
        batch: s.batch,
        department: (s.departmentId as any)?.code,
        status: s.status,
        leftSince: s.updatedAt,
        pastGuide: p.personalDataYearsAfterExit > 0 && years >= p.personalDataYearsAfterExit,
        hasRequest: open.has(String(s._id)),
      };
    });
  }

  async requestStudentErasure(input: z.infer<typeof studentErasureInput>, user: Actor, req?: Request) {
    this.assertOwner(user);
    const s = await Student.findById(input.studentId).select("registerNumber status personalDataErasedAt").lean();
    if (!s) throw AppError.notFound("Student not found.");
    if (s.personalDataErasedAt) throw new AppError("This student's personal details have already been erased.", 409, "ERASURE_EXISTS");
    if (s.status === "ACTIVE")
      throw new AppError("Only graduated or departed students can have their personal details erased.", 409, "STUDENT_STILL_ACTIVE");
    if (await ErasureRequest.exists({ studentId: s._id, status: "REQUESTED" }))
      throw new AppError("There is already an erasure request for this student.", 409, "ERASURE_EXISTS");
    const doc = await ErasureRequest.create({
      subjectType: "STUDENT",
      studentId: s._id,
      registerNumber: s.registerNumber,
      reason: input.reason,
      requestedBy: new Types.ObjectId(user.id),
      requestedByName: user.name ?? "Administrator",
    });
    await recordAudit({ userId: user.id, action: "ERASURE_REQUESTED", module: "GOVERNANCE", resource: "Student", resourceId: String(s._id), details: { reason: input.reason }, req } as any);
    return doc.toObject();
  }

  /**
   * Clears a student's name, email and section, and the counselling notes held about them.
   * Published papers and patents keep the name as printed (they are public scholarly records);
   * the register number is kept, shown masked, so every record stays linked.
   */
  private async applyStudentErasure(studentId: Types.ObjectId) {
    const s = await Student.findById(studentId);
    if (!s) throw AppError.notFound("Student not found.");
    if (s.status === "ACTIVE") throw new AppError("The student is active again, so nothing was erased.", 409, "STUDENT_STILL_ACTIVE");
    const label = erasedStudentLabel(s.registerNumber);
    s.set("name", label);
    s.set("email", undefined);
    s.set("section", undefined);
    s.set("personalDataErasedAt", new Date());
    await s.save({ validateBeforeSave: false });
    const mentoring = await StudentMentoring.updateMany(
      { registerNumber: s.registerNumber },
      {
        $set: {
          studentName: label,
          "interactionRecords.$[].discussionPoints": "[erased]",
          "interactionRecords.$[].actionPlan": "[erased]",
          "interactionRecords.$[].outcome": "[erased]",
        },
        $unset: { academicConcerns: "", careerGuidance: "", attendanceIntervention: "", remarks: "", evidence: "", "interactionRecords.$[].note": "", "interactionRecords.$[].evidenceUrl": "" },
      } as never,
    );
    const projects = await StudentProject.updateMany({ "students.studentId": s._id }, { $set: { "students.$[m].name": label } } as never, { arrayFilters: [{ "m.studentId": s._id }] });
    const funded = await Project.updateMany({ "studentTeam.studentId": s._id }, { $set: { "studentTeam.$[m].name": label } } as never, { arrayFilters: [{ "m.studentId": s._id }] });
    return {
      erased: ["student.name", "student.email", "student.section", "mentoring.notes"],
      counts: { mentoringRecords: mentoring.modifiedCount, studentProjects: projects.modifiedCount, fundedProjects: funded.modifiedCount },
    };
  }

  async decideErasure(
    id: string,
    input: z.infer<typeof decisionInput>,
    user: Actor,
    req?: Request,
  ) {
    this.assertOwner(user);
    if (!Types.ObjectId.isValid(id))
      throw AppError.notFound("Request not found.");
    const r = await ErasureRequest.findById(id);
    if (!r) throw AppError.notFound("Request not found.");
    if (r.status !== "REQUESTED")
      throw new AppError(
        "This request has already been decided.",
        409,
        "ERASURE_DECIDED",
      );
    if (String(r.requestedBy) === user.id)
      throw AppError.forbidden(
        "A second person must approve an erasure: you made this request.",
      );
    r.decidedBy = new Types.ObjectId(user.id);
    r.decidedByName = user.name;
    r.decidedAt = new Date();
    r.decisionComment = input.comment;
    if (!input.approve) {
      r.status = "CANCELLED";
      await r.save();
      await recordAudit({
        userId: user.id,
        action: "ERASURE_CANCELLED",
        module: "GOVERNANCE",
        resource: r.subjectType === "STUDENT" ? "Student" : "Faculty",
        resourceId: String(r.subjectType === "STUDENT" ? r.studentId : r.facultyId),
        req,
      } as any);
      return r.toObject();
    }
    if (r.subjectType === "STUDENT") {
      const out = await this.applyStudentErasure(r.studentId!);
      r.status = "APPLIED";
      r.erasedFields = out.erased;
      await r.save();
      await recordAudit({ userId: user.id, action: "ERASURE_APPLIED", module: "GOVERNANCE", resource: "Student", resourceId: String(r.studentId), details: { requestedBy: r.requestedByName, fields: out.erased, ...out.counts }, req } as any);
      logger.info(`Personal details erased for student ${r.studentId} (approved by ${user.id}).`);
      return r.toObject();
    }
    const unset = Object.fromEntries(ERASED_FACULTY_FIELDS.map((k) => [k, ""]));
    await Faculty.updateOne({ _id: r.facultyId }, { $unset: unset } as never);
    const erased: string[] = [...ERASED_FACULTY_FIELDS];
    if (r.userId) {
      const u = await User.findById(r.userId);
      if (u) {
        if (u.status === "ACTIVE")
          throw new AppError(
            "The account was reactivated, so nothing was erased.",
            409,
            "MEMBER_STILL_ACTIVE",
          );
        u.set("phone", undefined);
        u.set("profilePhoto", undefined);
        u.set("email", `erased-${u._id}@erased.invalid`);
        u.set("status", "INACTIVE");
        await u.save({ validateBeforeSave: false });
        await Session.deleteMany({ userId: u._id } as never);
        erased.push(
          "account.email",
          "account.phone",
          "account.profilePhoto",
          "sessions",
        );
      }
    }
    r.status = "APPLIED";
    r.erasedFields = erased;
    await r.save();
    await recordAudit({
      userId: user.id,
      action: "ERASURE_APPLIED",
      module: "GOVERNANCE",
      resource: "Faculty",
      resourceId: String(r.facultyId),
      details: { requestedBy: r.requestedByName, fields: erased },
      req,
    } as any);
    logger.info(
      `Personal details erased for faculty ${r.facultyId} (approved by ${user.id}).`,
    );
    return r.toObject();
  }
}

export const governanceService = new GovernanceService();
