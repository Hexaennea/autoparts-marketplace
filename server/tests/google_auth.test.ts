// "Continue with Google": the token verifier (against a locally generated signing key) and the
// /api/auth/google route (with the verifier stubbed, so no network or real Google account).
import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { type GoogleIdentity, InvalidGoogleToken, firebaseVerifier } from "../src/security/google.js";
import { BUYER, type TestEnv, setup } from "./helpers.js";

// ---- verifier -------------------------------------------------------------------------------------

const PROJECT = "partpilot-test";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "test-key-1";

function makeToken(claims: Record<string, unknown> = {}, opts: { kid?: string; key?: typeof privateKey } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", kid: opts.kid ?? KID, typ: "JWT" };
  const payload = {
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: "google-uid-123",
    iat: now - 10,
    exp: now + 3600,
    auth_time: now - 10,
    email: "Ravi.Kumar@Gmail.com",
    email_verified: true,
    name: "Ravi Kumar",
    firebase: { sign_in_provider: "google.com" },
    ...claims,
  };
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc(header)}.${enc(payload)}`;
  const sig = createSign("RSA-SHA256").update(body).sign(opts.key ?? privateKey).toString("base64url");
  return `${body}.${sig}`;
}

const realFetch = globalThis.fetch;
function withGoogleKeys<T>(fn: () => Promise<T>): Promise<T> {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" }] }), {
      headers: { "cache-control": "public, max-age=60" },
    })) as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = realFetch;
  });
}

test("verifier accepts a valid Google token and normalises the email", () =>
  withGoogleKeys(async () => {
    const id = await firebaseVerifier(PROJECT)(makeToken());
    assert.deepEqual(id, { uid: "google-uid-123", email: "ravi.kumar@gmail.com", name: "Ravi Kumar" });
  }));

test("verifier rejects tampered, foreign, expired and non-Google tokens", () =>
  withGoogleKeys(async () => {
    const verify = firebaseVerifier(PROJECT);
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const bad: [string, string][] = [
      ["wrong signing key", makeToken({}, { key: other })],
      ["unknown kid", makeToken({}, { kid: "nope" })],
      ["other project (aud)", makeToken({ aud: "someone-else" })],
      ["other project (iss)", makeToken({ iss: "https://securetoken.google.com/someone-else" })],
      ["expired", makeToken({ exp: Math.floor(Date.now() / 1000) - 3600 })],
      ["password provider", makeToken({ firebase: { sign_in_provider: "password" } })],
      ["unverified email", makeToken({ email_verified: false })],
      ["garbage", "not.a.token"],
    ];
    // Swapping in another user's claims without re-signing must fail too.
    const [h, , s] = makeToken().split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "x", email: "victim@gmail.com" })).toString("base64url");
    bad.push(["payload swapped", `${h}.${forged}.${s}`]);
    for (const [label, token] of bad) {
      await assert.rejects(verify(token), InvalidGoogleToken, label);
    }
  }));

// ---- route ----------------------------------------------------------------------------------------

/** Stub verifier: the "token" is the JSON identity itself, or "bad" for an invalid one. */
function stubGoogle(env: TestEnv) {
  env.app.state.google = async (token: string): Promise<GoogleIdentity> => {
    if (token.startsWith("bad")) throw new InvalidGoogleToken("bad");
    return JSON.parse(token);
  };
}
const tok = (uid: string, email: string, name: string | null = "Google User") =>
  JSON.stringify({ uid, email, name, pad: "x".repeat(20) });

async function withEnv(fn: (env: TestEnv) => Promise<void>) {
  const env = await setup();
  stubGoogle(env);
  try {
    await fn(env);
  } finally {
    await env.close();
  }
}

test("google sign-in creates a shopper account and a session", () =>
  withEnv(async (env) => {
    const anon = await env.client();
    const res = await anon.post("/api/auth/google", { id_token: tok("uid-new", "new.person@gmail.com", "New Person") });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.data.user.email, "new.person@gmail.com");
    assert.equal(res.body.data.user.full_name, "New Person");
    assert.equal(res.body.data.user.role, "buyer");
    assert.equal(res.body.data.created, true);
    anon.csrf = res.body.data.csrf;
    assert.equal((await anon.get("/api/auth/session")).body.data.user.email, "new.person@gmail.com");

    // The random password can't be used to sign in.
    const pw = await (await env.client()).post("/api/auth/login", { email: "new.person@gmail.com", password: "" });
    assert.equal(pw.status, 401);

    // Signing in again finds the same account (by Google id), not a new one.
    const again = await (await env.client()).post("/api/auth/google", { id_token: tok("uid-new", "new.person@gmail.com") });
    assert.equal(again.status, 200, again.text);
    assert.equal(again.body.data.user.id, res.body.data.user.id);
    assert.equal(await env.db.scalar("SELECT count(*)::int FROM users WHERE email = 'new.person@gmail.com'"), 1);
  }));

test("google sign-in links an existing account and ends its other sessions", () =>
  withEnv(async (env) => {
    const existing = await env.client(BUYER);
    const res = await (await env.client()).post("/api/auth/google", { id_token: tok("uid-priya", BUYER[0]) });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.user.email, BUYER[0]);
    assert.equal(res.body.data.created, false);
    assert.equal(await env.db.scalar("SELECT google_uid FROM users WHERE email = ?", [BUYER[0]]), "uid-priya");
    assert.equal((await existing.get("/api/auth/session")).body.data.user, null);
    // Password sign-in still works for the linked account.
    await (await env.client()).login(...BUYER);
  }));

test("google sign-in rejects bad tokens, a second Google account for one email, and suspended users", () =>
  withEnv(async (env) => {
    const anon = await env.client();
    const bad = await anon.post("/api/auth/google", { id_token: "bad-token-xxxxxxxxxxxxxxxx" });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, "invalid_google_token");

    assert.equal((await anon.post("/api/auth/google", { id_token: tok("uid-a", BUYER[0]) })).status, 200);
    const clash = await (await env.client()).post("/api/auth/google", { id_token: tok("uid-b", BUYER[0]) });
    assert.equal(clash.status, 409);

    await env.database.writer((db) => db.execute("UPDATE users SET status = 'suspended' WHERE email = ?", [BUYER[0]]));
    const suspended = await (await env.client()).post("/api/auth/google", { id_token: tok("uid-a", BUYER[0]) });
    assert.equal(suspended.status, 403);
  }));

test("google sign-in is off when not configured", () =>
  withEnv(async (env) => {
    env.app.state.google = null;
    const res = await (await env.client()).post("/api/auth/google", { id_token: tok("uid-x", "x@gmail.com") });
    assert.equal(res.status, 404);
    assert.equal((await (await env.client()).get("/api/config")).body.data.google_sign_in, false);
  }));
