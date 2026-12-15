// Authentication: session bootstrap, register, login, logout, password change.

import { createHash, randomBytes } from "node:crypto";
import { mechanicOut } from "../services/mechanics.js";
import { z } from "zod";
import { type GoogleIdentity, InvalidGoogleToken } from "../security/google.js";
import { type Db, MINUTE, addMs, utcnow } from "../db.js";
import { ApiError, type Ctx, api, badRequest } from "../http.js";
import { dummyHash, hashPassword, needsRehash, passwordProblems, verifyPassword } from "../security/passwords.js";
import { createSession, destroySession, destroyUserSessions, newCsrfToken } from "../security/sessions.js";
import { Email, Phone, Text, optional } from "../util.js";
import { MailNotConfigured, mailConfigured, sendMail } from "../services/mail.js";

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

const ForgotIn = z.object({
  email: z.string().max(254),
});

const ResetIn = z.object({
  token: z.string().min(20).max(200),
  new_password: z.string().max(256),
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

// ---- forgot password -----------------------------------------------------------------------------
// 1. POST /api/auth/forgot emails a one-time link (valid 30 minutes) to the account's address.
//    The answer is the same whether or not the email has an account.
// 2. POST /api/auth/reset takes the token from that link and a new password, signs out every other
//    device and signs this one in.

const RESET_TTL_MINUTES = 30;
const hashResetToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

api.route("POST", "/api/auth/forgot", { body: ForgotIn, rate: "password_reset" }, async (ctx) => {
  const email = ctx.body.email.trim().toLowerCase();
  const sent = {
    ok: true,
    message: "If an account uses this email, we have sent a link to reset the password. Check your inbox and spam folder.",
  };
  if (ctx.settings.env === "production" && !mailConfigured(ctx.settings)) {
    throw new ApiError(503, "mail_unavailable", "Password reset by email isn't available right now. Please contact support.");
  }
  if (ctx.settings.rateLimitEnabled && ctx.app.limiter.hit("password_reset", `email:${email}`) !== null) {
    throw new ApiError(429, "rate_limited", "Too many reset requests for this email. Please wait 15 minutes.");
  }
  const user = await ctx.db.one("SELECT id, email, full_name, status FROM users WHERE email = ?", [email]);
  if (!user || user.status !== "active") return sent;

  // A new link replaces any earlier one that was not used.
  await ctx.db.execute("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL", [utcnow(), user.id]);
  const token = randomBytes(32).toString("base64url");
  await ctx.db.execute(
    "INSERT INTO password_resets (user_id, token_hash, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?)",
    [user.id, hashResetToken(token), utcnow(), addMs(RESET_TTL_MINUTES * MINUTE), ctx.ip],
  );
  const link = `${ctx.settings.publicBaseUrl.replace(/\/+$/, "")}/reset-password?token=${token}`;
  const app = ctx.settings.appName;
  const name = String(user.full_name || "").split(" ")[0] || "there";
  const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  try {
    await sendMail(ctx.settings, {
      to: user.email,
      subject: `Reset your ${app} password`,
      text:
        `Hi ${name},\n\nSomeone asked to reset the password for your ${app} account.\n` +
        `Open this link to choose a new password (it works once, for ${RESET_TTL_MINUTES} minutes):\n\n${link}\n\n` +
        `If you didn't ask for this, ignore this email. Your password stays the same.\n\n- ${app}`,
      html:
        `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1a1f36;line-height:1.5;max-width:520px">` +
        `<p>Hi ${esc(name)},</p><p>Someone asked to reset the password for your ${esc(app)} account.</p>` +
        `<p><a href="${esc(link)}" style="display:inline-block;background:#1f3a8a;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:bold">Choose a new password</a></p>` +
        `<p style="color:#5b6275;font-size:13px">The link works once, for ${RESET_TTL_MINUTES} minutes. If the button doesn't open, copy this address into your browser:<br>` +
        `<span style="word-break:break-all">${esc(link)}</span></p>` +
        `<p style="color:#5b6275;font-size:13px">If you didn't ask for this, ignore this email. Your password stays the same.</p>` +
        `<p>${esc(app)}</p></div>`,
    });
  } catch (err) {
    if (err instanceof MailNotConfigured) throw err;
    // Keep the answer the same; the log says what went wrong.
    console.error("password reset email failed", err instanceof Error ? err.message : err);
  }
  await ctx.audit("user.password_reset_requested", "user", user.id);
  return sent;
});

api.route("POST", "/api/auth/reset", { body: ResetIn, rate: "password_reset" }, async (ctx) => {
  const row = await ctx.db.one(
    `SELECT r.id, r.user_id, r.expires_at, r.used_at, u.email, u.full_name, u.status
     FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ?`,
    [hashResetToken(ctx.body.token.trim())],
  );
  if (!row || row.used_at || row.status !== "active") {
    throw new ApiError(400, "invalid_reset_link", "This reset link isn't valid any more. It may have been used already. Ask for a new one.");
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new ApiError(400, "expired_reset_link", `This reset link has expired (links work for ${RESET_TTL_MINUTES} minutes). Ask for a new one.`);
  }
  const problems = passwordProblems(ctx.body.new_password, { email: row.email, name: row.full_name });
  if (problems.length) {
    throw new ApiError(422, "weak_password", problems[0], { fields: { new_password: problems.join(" ") } });
  }
  const now = utcnow();
  await ctx.db.execute(
    `UPDATE users SET password_hash = ?, must_change_password = false, failed_logins = 0, locked_until = NULL,
            updated_at = ? WHERE id = ?`,
    [await hashPassword(ctx.body.new_password), now, row.user_id],
  );
  await ctx.db.execute("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL", [now, row.user_id]);
  // Whoever had the old password is signed out everywhere; this browser is signed in fresh.
  await destroyUserSessions(ctx.db, row.user_id);
  if (ctx.user) await destroySession(ctx.db, ctx.user.sessionId);
  await ctx.audit("user.password_reset", "user", row.user_id);
  const csrf = await startSession(ctx, row.user_id);
  return { user: await userPayload(ctx.db, row.user_id), csrf };
});
