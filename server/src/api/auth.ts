// Authentication: session bootstrap, register, login, logout, password change.

import { randomBytes } from "node:crypto";
import { mechanicOut } from "../services/mechanics.js";
import { z } from "zod";
import { type GoogleIdentity, InvalidGoogleToken } from "../security/google.js";
import { type Db, MINUTE, addMs, utcnow } from "../db.js";
import { ApiError, type Ctx, api, badRequest } from "../http.js";
import { dummyHash, hashPassword, needsRehash, passwordProblems, verifyPassword } from "../security/passwords.js";
import { createSession, destroySession, destroyUserSessions, newCsrfToken } from "../security/sessions.js";
import { Email, Phone, Text, optional } from "../util.js";

const RegisterIn = z.object({
  full_name: Text(2, 80),
  email: Email,
  password: z.string().max(256),
  phone: optional(Phone),
});

const LoginIn = z.object({
  email: z.string().max(254),
  password: z.string().max(256),
});

const GoogleIn = z.object({
  id_token: z.string().min(20).max(4096),
});

const PasswordIn = z.object({
  current_password: z.string().max(256),
  new_password: z.string().max(256),
});

export async function userPayload(db: Db, userId: number) {
  const row = await db.one(
    `SELECT u.id, u.email, u.full_name, u.phone, u.role, u.created_at, u.is_super_admin, u.must_change_password,
            s.id AS seller_id, s.kyc_status, s.display_name, s.kyc_note,
            m.id AS mechanic_id, m.status AS mechanic_status, m.tier AS mechanic_tier, m.garage_name
     FROM users u LEFT JOIN sellers s ON s.user_id = u.id LEFT JOIN mechanics m ON m.user_id = u.id WHERE u.id = ?`,
    [userId],
  );
  if (!row) throw new Error(`user ${userId} missing`);
  const seller =
    row.seller_id === null
      ? null
      : { id: row.seller_id, status: row.kyc_status, display_name: row.display_name, note: row.kyc_note };
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    phone: row.phone,
    role: row.role,
    is_super_admin: Boolean(row.is_super_admin),
    must_change_password: Boolean(row.must_change_password),
    created_at: row.created_at,
    seller,
    /** Set when this account belongs to a garage: { id, status, tier, garage_name }. */
    mechanic: mechanicOut(row),
  };
}

export async function startSession(ctx: Ctx, userId: number): Promise<string> {
  const { token, csrf } = await createSession(ctx.db, userId, {
    ttlHours: ctx.settings.sessionTtlHours,
    ip: ctx.ip,
    userAgent: ctx.header("user-agent") ?? null,
  });
  const maxAge = ctx.settings.sessionTtlHours * 3600;
  ctx.setCookie(ctx.settings.sessionCookie, token, { maxAge, httpOnly: true });
  ctx.setCookie(ctx.settings.csrfCookie, csrf, { maxAge, httpOnly: false });
  return csrf;
}

api.route("GET", "/api/auth/session", {}, async (ctx) => {
  const maxAge = ctx.settings.sessionTtlHours * 3600;
  if (ctx.user) {
    ctx.setCookie(ctx.settings.csrfCookie, ctx.user.csrfToken, { maxAge, httpOnly: false });
    return { user: await userPayload(ctx.db, ctx.user.id), csrf: ctx.user.csrfToken };
  }
  let csrf = ctx.cookie(ctx.settings.csrfCookie) ?? "";
  if (csrf.length < 32 || csrf.length > 100) csrf = newCsrfToken();
  ctx.setCookie(ctx.settings.csrfCookie, csrf, { maxAge, httpOnly: false });
  if (ctx.cookie(ctx.settings.sessionCookie)) ctx.clearCookies.push(ctx.settings.sessionCookie);
  return { user: null, csrf };
});

api.route("POST", "/api/auth/register", { body: RegisterIn, rate: "register", status: 201 }, async (ctx) => {
  const body = ctx.body;
  const problems = passwordProblems(body.password, { email: body.email, name: body.full_name });
  if (problems.length) {
    throw new ApiError(422, "weak_password", problems[0], { fields: { password: problems.join(" ") } });
  }
  if (await ctx.db.scalar("SELECT 1 FROM users WHERE email = ?", [body.email])) {
    throw new ApiError(409, "email_taken", "An account with this email already exists. Try signing in.", {
      fields: { email: "An account with this email already exists." },
    });
  }
  const now = utcnow();
  const userId = await ctx.db.insert(
    `INSERT INTO users (email, password_hash, full_name, phone, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'buyer', ?, ?)`,
    [body.email, await hashPassword(body.password), body.full_name, body.phone, now, now],
  );
  if (ctx.user) await destroySession(ctx.db, ctx.user.sessionId);
  const csrf = await startSession(ctx, userId);
  return { user: await userPayload(ctx.db, userId), csrf };
});

api.route("POST", "/api/auth/login", { body: LoginIn, rate: "login" }, async (ctx) => {
  const email = ctx.body.email.trim().toLowerCase();
  const password = ctx.body.password;
  const invalid = new ApiError(401, "invalid_credentials", "That email and password don't match.", { commit: true });
  if (ctx.settings.rateLimitEnabled && ctx.app.limiter.hit("login", `email:${email}`) !== null) {
    throw new ApiError(429, "rate_limited", "Too many sign-in attempts. Please wait a minute.");
  }
  const row = await ctx.db.one(
    "SELECT id, password_hash, status, failed_logins, locked_until FROM users WHERE email = ?",
    [email],
  );
  if (!row) {
    await verifyPassword(password, await dummyHash()); // equalise timing
    throw invalid;
  }
  const now = Date.now();
  if (row.locked_until && new Date(row.locked_until).getTime() > now) {
    await verifyPassword(password, await dummyHash());
    throw new ApiError(
      423,
      "account_locked",
      "Too many failed attempts. Your account is locked for a few minutes — try again later.",
    );
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    let failures = row.failed_logins + 1;
    let locked: string | null = null;
    if (failures >= ctx.settings.loginMaxFailures) {
      locked = addMs(ctx.settings.loginLockMinutes * MINUTE);
      failures = 0;
    }
    await ctx.db.execute("UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?", [failures, locked, row.id]);
    throw invalid;
  }
  if (row.status !== "active") {
    throw new ApiError(403, "account_suspended", "This account is suspended. Contact support for help.");
  }
  if (needsRehash(row.password_hash)) {
    await ctx.db.execute(
      "UPDATE users SET failed_logins = 0, locked_until = NULL, updated_at = ?, password_hash = ? WHERE id = ?",
      [utcnow(), await hashPassword(password), row.id],
    );
  } else {
    await ctx.db.execute("UPDATE users SET failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?", [
      utcnow(),
      row.id,
    ]);
  }
  // Rotate: never reuse a pre-login session (prevents session fixation).
  if (ctx.user) await destroySession(ctx.db, ctx.user.sessionId);
  const csrf = await startSession(ctx, row.id);
  return { user: await userPayload(ctx.db, row.id), csrf };
});

// "Continue with Google": signs in, links an existing account with the same (Google-verified)
// email, or creates a shopper account. See security/google.ts for the token checks.
api.route("POST", "/api/auth/google", { body: GoogleIn, rate: "login" }, async (ctx) => {
  const verify = ctx.app.google;
  if (!verify) throw new ApiError(404, "google_disabled", "Google sign-in isn't available here.");
  let identity: GoogleIdentity;
  try {
    identity = await verify(ctx.body.id_token);
  } catch (err) {
    if (err instanceof InvalidGoogleToken) {
      throw new ApiError(401, "invalid_google_token", "Google sign-in failed. Please try again.");
    }
    console.error("google sign-in: verification failed", err);
    throw new ApiError(503, "google_unavailable", "Couldn't reach Google just now. Please try again.");
  }

  let row = await ctx.db.one("SELECT id, status, google_uid FROM users WHERE google_uid = ?", [identity.uid]);
  let linked = false;
  let created = false;
  if (!row) {
    row = await ctx.db.one("SELECT id, status, google_uid FROM users WHERE email = ?", [identity.email]);
    if (row?.google_uid) {
      throw new ApiError(409, "google_mismatch", "This email is linked to a different Google account.");
    }
    if (row) {
      await ctx.db.execute("UPDATE users SET google_uid = ?, updated_at = ? WHERE id = ?", [identity.uid, utcnow(), row.id]);
      linked = true;
    } else {
      const now = utcnow();
      const fallbackName = identity.email.split("@")[0] ?? "";
      let name = (identity.name ?? fallbackName).trim().slice(0, 80);
      if (name.length < 2) name = "Partzit shopper";
      const id = await ctx.db.insert(
        `INSERT INTO users (email, password_hash, full_name, role, google_uid, created_at, updated_at)
         VALUES (?, ?, ?, 'buyer', ?, ?, ?)`,
        [identity.email, await hashPassword(randomBytes(32).toString("base64url")), name, identity.uid, now, now],
      );
      row = { id, status: "active", google_uid: identity.uid };
      created = true;
    }
  }
  if (row.status !== "active") {
    throw new ApiError(403, "account_suspended", "This account is suspended. Contact support for help.", { commit: linked });
  }
  if (linked) {
    // Someone could have registered this address with a password before its owner arrived; the
    // owner has now proved control of the mailbox, so end every other session on the account.
    await destroyUserSessions(ctx.db, row.id);
    await ctx.audit("user.google_linked", "user", row.id);
  }
  if (ctx.user) await destroySession(ctx.db, ctx.user.sessionId);
  const csrf = await startSession(ctx, row.id);
  ctx.status = created ? 201 : 200;
  return { user: await userPayload(ctx.db, row.id), csrf, created };
});

api.route("POST", "/api/auth/logout",{ auth: "user" }, async (ctx) => {
  const user = ctx.requireUser();
  await destroySession(ctx.db, user.sessionId);
  ctx.clearCookies.push(ctx.settings.sessionCookie);
  const csrf = newCsrfToken();
  ctx.setCookie(ctx.settings.csrfCookie, csrf, { maxAge: ctx.settings.sessionTtlHours * 3600, httpOnly: false });
  return { user: null, csrf };
});

api.route("POST", "/api/auth/password", { auth: "user", body: PasswordIn, rate: "password" }, async (ctx) => {
  const user = ctx.requireUser();
  const body = ctx.body;
  const current = await ctx.db.scalar<string>("SELECT password_hash FROM users WHERE id = ?", [user.id]);
  if (!current || !(await verifyPassword(body.current_password, current))) {
    throw new ApiError(400, "invalid_password", "Your current password is incorrect.", {
      fields: { current_password: "Incorrect password." },
    });
  }
  if (body.current_password === body.new_password) {
    throw badRequest("Choose a password you haven't used here.", "bad_request", { new_password: "Must be different." });
  }
  const problems = passwordProblems(body.new_password, { email: user.email, name: user.fullName });
  if (problems.length) {
    throw new ApiError(422, "weak_password", problems[0], { fields: { new_password: problems.join(" ") } });
  }
  await ctx.db.execute("UPDATE users SET password_hash = ?, must_change_password = false, updated_at = ? WHERE id = ?", [
    await hashPassword(body.new_password),
    utcnow(),
    user.id,
  ]);
  await destroyUserSessions(ctx.db, user.id, user.sessionId);
  await ctx.audit("user.password_changed", "user", user.id);
  return { ok: true };
});
