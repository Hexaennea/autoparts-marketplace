// "Continue with Google": verifies the Firebase Authentication ID token the browser gets after
// the Google popup (frontend/src/lib/google-auth.ts). No Google SDK: the token is an RS256 JWT
// signed by Google's securetoken service, checked here against its published public keys.
//
// Configuration: FIREBASE_PROJECT_ID (the same Firebase project the web app uses). Unset = off.
// In the Firebase console: Authentication -> Sign-in method -> enable Google, and add the site's
// domain under Authentication -> Settings -> Authorized domains (localhost is there by default).

import { type JsonWebKey, createPublicKey, createVerify } from "node:crypto";

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const CLOCK_SKEW_SECONDS = 300;

export interface GoogleIdentity {
  /** Stable Google account id for this Firebase project (the token's `sub`). */
  uid: string;
  email: string;
  name: string | null;
}

/** Returns the identity, or throws InvalidGoogleToken. Swappable in tests (AppState.google). */
export type GoogleVerifier = (idToken: string) => Promise<GoogleIdentity>;

export class InvalidGoogleToken extends Error {}

type Jwk = JsonWebKey & { kid?: string };
let keyCache: { keys: Map<string, Jwk>; expires: number } | null = null;

async function signingKey(kid: string): Promise<Jwk | undefined> {
  if (!keyCache || keyCache.expires <= Date.now() || !keyCache.keys.has(kid)) {
    const res = await fetch(JWKS_URL, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Google keys: HTTP ${res.status}`);
    const body = (await res.json()) as { keys?: Jwk[] };
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
    keyCache = {
      keys: new Map((body.keys ?? []).filter((k) => k.kid).map((k) => [k.kid as string, k])),
      expires: Date.now() + Math.min(maxAge, 6 * 3600) * 1000,
    };
  }
  return keyCache.keys.get(kid);
}

function decodePart(part: string | undefined): Record<string, any> {
  if (!part) throw new InvalidGoogleToken("malformed token");
  try {
    const value = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    if (value && typeof value === "object") return value;
  } catch {
    /* fall through */
  }
  throw new InvalidGoogleToken("malformed token");
}

export function firebaseVerifier(projectId: string): GoogleVerifier {
  return async (idToken) => {
    const parts = idToken.split(".");
    if (parts.length !== 3) throw new InvalidGoogleToken("malformed token");
    const header = decodePart(parts[0]);
    const claims = decodePart(parts[1]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") throw new InvalidGoogleToken("unexpected algorithm");

    const jwk = await signingKey(header.kid);
    if (!jwk) throw new InvalidGoogleToken("unknown signing key");
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    if (!verifier.verify(createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(parts[2], "base64url"))) {
      throw new InvalidGoogleToken("bad signature");
    }

    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== `https://securetoken.google.com/${projectId}`) throw new InvalidGoogleToken("wrong issuer");
    if (claims.aud !== projectId) throw new InvalidGoogleToken("wrong audience");
    if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS < now) throw new InvalidGoogleToken("expired");
    if (typeof claims.iat !== "number" || claims.iat - CLOCK_SKEW_SECONDS > now) throw new InvalidGoogleToken("issued in the future");
    if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 128) throw new InvalidGoogleToken("no subject");
    if (claims.firebase?.sign_in_provider !== "google.com") throw new InvalidGoogleToken("not a Google sign-in");
    if (typeof claims.email !== "string" || claims.email_verified !== true) {
      throw new InvalidGoogleToken("email not verified");
    }
    return {
      uid: claims.sub,
      email: claims.email.trim().toLowerCase(),
      name: typeof claims.name === "string" ? claims.name : null,
    };
  };
}
