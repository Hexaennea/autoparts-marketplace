import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { IconBaseProps } from "react-icons";
import { LuEye, LuEyeOff } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../../lib/api";
import { GoogleSignInCancelled, googleSignInAvailable, signInWithGoogle } from "../../lib/google-auth";
import { invalidate } from "../../lib/query";
import { Link, Redirect, useRouter, useSearchParams } from "../../lib/router";
import type { Session } from "../../lib/types";
import { useAuth, useConfig } from "../../state/app";
import { Alert, Button, Field } from "../../ui/core";

export function safeNext(next: string | null, fallback = "/"): string {
  // Only same-origin paths. Control characters and backslashes are rejected outright because URL
  // parsing strips or rewrites them ("/\t/evil.example" would otherwise resolve off-site).
  if (!next || !next.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(next)) return fallback;
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : fallback;
  } catch {
    return fallback;
  }
}

/** Password box with an eye button that shows or hides what was typed. */
export function PasswordInput(props: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; required?: boolean; "aria-invalid"?: "true"; "aria-describedby"?: string }) {
  const [show, setShow] = useState(false);
  const { onChange, required = true, ...rest } = props;
  return (
    <div className="input-reveal">
      <input className="input" type={show ? "text" : "password"} {...rest} onChange={(e) => onChange(e.target.value)} maxLength={128} required={required} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>{show ? <LuEyeOff /> : <LuEye />}</button>
    </div>
  );
}

function AuthShell({ title, children, aside }: { title: string; children: ReactNode; aside: ReactNode }) {
  return (
    <div className="container page auth">
      <div className="auth__card card">
        <div className="card__body stack" style={{ "--gap": "20px" }}>
          <h1>{title}</h1>
          {children}
        </div>
      </div>
      <div className="auth__aside">{aside}</div>
    </div>
  );
}

/** Google's own four-colour "G", drawn as Google publishes it (no stroke, flat colours). */
function GoogleG(props: IconBaseProps) {
  return (
    <svg viewBox="0 0 48 48" className="google-g" {...props}>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** "Continue with Google" plus an "or" divider. Hidden when the server has it off, and in an
 *  older Android/iOS app build that lacks the native Google sign-in plugin. */
function GoogleSignIn({ onDone, onError }: { onDone: (session: Session) => void; onError: (message: string | null) => void }) {
  const { google_sign_in } = useConfig();
  const [busy, setBusy] = useState(false);
  if (!google_sign_in || !googleSignInAvailable()) return null;
  const start = async () => {
    setBusy(true);
    onError(null);
    try {
      const session = await signInWithGoogle();
      invalidate("/api/", { drop: true });
      onDone(session);
    } catch (err) {
      if (err instanceof GoogleSignInCancelled) return;
      // Server errors come back as ApiError; popup problems are plain Errors with a message for people.
      onError(err instanceof ApiError || !(err instanceof Error) ? errorMessage(err) : err.message);
    } finally { setBusy(false); }
  };
  return (
    <>
      <div className="auth__or" role="separator"><span>or</span></div>
      <Button size="lg" block icon={GoogleG} busy={busy} onClick={() => void start()}>Continue with Google</Button>
    </>
  );
}

function DemoAccounts({ fill }: { fill: (email: string, password: string) => void }) {
  const { demo_mode } = useConfig();
  if (!demo_mode) return null;
  const accounts = [
    { label: "Shopper", email: "priya@partpilot.test", password: "Demo@12345" },
    { label: "Seller", email: "lakshmi.autospares@partpilot.test", password: "Demo@12345" },
    { label: "Mechanic", email: "ravi.garage@partpilot.test", password: "Demo@12345" },
    { label: "Admin", email: "admin@partpilot.test", password: "Admin@12345" },
  ];
  return (
    <div className="demo-accounts">
      <div className="micro">Demo accounts</div>
      <div className="row row--wrap">
        {accounts.map((a) => <Button key={a.label} size="sm" onClick={() => fill(a.email, a.password)}>{a.label}</Button>)}
      </div>
    </div>
  );
}

export function LoginPage() {
  const { user, setSession } = useAuth();
  const [params] = useSearchParams();
  const { navigate } = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get("next"));
  // Where an account lands after signing in: its own area (admin, seller portal, mechanic counter).
  const homeOf = (u: Session["user"]) => (u?.role === "admin" ? "/admin" : u?.role === "seller" ? "/seller" : u?.mechanic ? "/mechanic" : "/");
  if (user) return <Redirect to={next === "/" ? homeOf(user) : next} />;

  const finish = (session: Session) => {
    setSession(session);
    navigate(next === "/" ? homeOf(session.user) : next, { replace: true });
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await api.post<Session>("/api/auth/login", { email, password });
      invalidate("/api/", { drop: true });
      finish(session);
    } catch (err) {
      setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  return (
    <AuthShell
      title="Sign in"
      aside={<><h2>One account for buying and selling</h2><p>Track orders, save your cars and reorder the same part in seconds. Sellers manage listings and payouts from the same sign-in.</p></>}
    >
      {error && <Alert kind="bad">{error}</Alert>}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="Email">{(p) => <input className="input" {...p} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />}</Field>
        <div className="auth__pw">
          <Field label="Password">{(p) => <PasswordInput {...p} value={password} onChange={setPassword} autoComplete="current-password" />}</Field>
          <Link to="/forgot-password" className="small auth__forgot">Forgot password?</Link>
        </div>
        <Button type="submit" variant="primary" size="lg" block busy={busy}>Sign in</Button>
      </form>
      <GoogleSignIn onDone={finish} onError={setError} />
      <p className="small">New to Partzit? <Link to={`/register${params.get("next") ? `?next=${encodeURIComponent(next)}` : ""}`}>Create an account</Link></p>
      <p className="small">Garage or mechanic? <Link to="/mechanic/join">Register your garage</Link></p>
      <DemoAccounts fill={(e, p) => { setEmail(e); setPassword(p); }} />
    </AuthShell>
  );
}

export function RegisterPage() {
  const { return_window_days } = useConfig();
  const returnDays = return_window_days ?? 7;
  const { user, setSession } = useAuth();
  const [params] = useSearchParams();
  const { navigate } = useRouter();
  const [form, setForm] = useState({ full_name: "", email: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get("next"));
  if (user) return <Redirect to={next} />;

  const submit = async () => {
    setBusy(true);
    setErrors({});
    setError(null);
    try {
      const session = await api.post<Session>("/api/auth/register", form);
      setSession(session);
      navigate(next, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
      else setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  return (
    <AuthShell title="Create your account" aside={<><h2>Why an account?</h2><p>Save your cars to the garage, keep your delivery addresses, track orders and return wrong-fit parts{returnDays > 0 ? ` within ${returnDays} ${returnDays === 1 ? "day" : "days"}` : ""}.</p></>}>
      {error && <Alert kind="bad">{error}</Alert>}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        <Field label="Full name" error={errors.full_name}>{(p) => <input className="input" {...p} autoComplete="name" value={form.full_name} maxLength={80} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />}</Field>
        <Field label="Email" error={errors.email}>{(p) => <input className="input" {...p} type="email" autoComplete="email" value={form.email} maxLength={254} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
        <Field label="Password" error={errors.password} hint="6 to 12 characters.">
          {(p) => <PasswordInput {...p} value={form.password} onChange={(v) => setForm({ ...form, password: v })} autoComplete="new-password" />}
        </Field>
        <Button type="submit" variant="primary" size="lg" block busy={busy}>Create account</Button>
      </form>
      <GoogleSignIn onDone={(session) => { setSession(session); navigate(next, { replace: true }); }} onError={setError} />
      <p className="small">Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthShell>
  );
}

/** Step 1 of a password reset: ask for the email and send the link. */
export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/auth/forgot", { email });
      setSentTo(email.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  return (
    <AuthShell title="Reset your password" aside={<><h2>Locked out?</h2><p>We will email you a link to choose a new password. The link works once, for 30 minutes. Signing in with Google? You can still use "Continue with Google" without a password.</p></>}>
      {sentTo ? (
        <>
          <Alert kind="ok">If an account uses <strong>{sentTo}</strong>, a reset link is on its way. Check your inbox and spam folder.</Alert>
          <p className="small">No email after a few minutes? Check the address and <button type="button" className="link-btn" onClick={() => setSentTo(null)}>send it again</button>.</p>
        </>
      ) : (
        <>
          <p className="muted">Enter the email you use to sign in.</p>
          {error && <Alert kind="bad">{error}</Alert>}
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <Field label="Email">{(p) => <input className="input" {...p} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />}</Field>
            <Button type="submit" variant="primary" size="lg" block busy={busy}>Send reset link</Button>
          </form>
        </>
      )}
      <p className="small">Remembered it? <Link to="/login">Sign in</Link></p>
    </AuthShell>
  );
}

/** Step 2: the page the emailed link opens. Takes the token from the address, then hides it. */
export function ResetPasswordPage() {
  const { setSession } = useAuth();
  const { navigate } = useRouter();
  const [params] = useSearchParams();
  const [token] = useState(() => params.get("token") ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Keep the one-time token out of the address bar, history and any later page's referrer.
  useEffect(() => {
    if (window.location.search.includes("token=")) window.history.replaceState(null, "", "/reset-password");
  }, []);

  const submit = async () => {
    setErrors({});
    setError(null);
    // An empty box gets its own message; "don't match" is only for two different passwords.
    const problems: Record<string, string> = {};
    if (!password) problems.new_password = "New password can't be empty.";
    if (!confirm) problems.confirm = "Type the new password again.";
    else if (password && password !== confirm) problems.confirm = "The two passwords don't match.";
    if (Object.keys(problems).length) { setErrors(problems); return; }
    setBusy(true);
    try {
      const session = await api.post<Session>("/api/auth/reset", { token, new_password: password });
      invalidate("/api/", { drop: true });
      setSession(session);
      const u = session.user;
      navigate(u?.role === "admin" ? "/admin" : u?.role === "seller" ? "/seller" : u?.mechanic ? "/mechanic" : "/", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields);
      else setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  if (!token) {
    return (
      <AuthShell title="Reset link missing" aside={null}>
        <Alert kind="bad">This page needs the link from the reset email. Open the link from the email again, or ask for a new one.</Alert>
        <Button to="/forgot-password" variant="primary" block>Ask for a new link</Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" aside={<><h2>After you save</h2><p>You will be signed in here, and signed out on every other phone and computer that used the old password.</p></>}>
      {error && (
        <Alert kind="bad">{error} <Link to="/forgot-password">Ask for a new link</Link></Alert>
      )}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        <Field label="New password" error={errors.new_password} hint="6 to 12 characters.">
          {(p) => <PasswordInput {...p} value={password} onChange={setPassword} autoComplete="new-password" />}
        </Field>
        <Field label="Type it again" error={errors.confirm}>
          {(p) => <PasswordInput {...p} value={confirm} onChange={setConfirm} autoComplete="new-password" />}
        </Field>
        <Button type="submit" variant="primary" size="lg" block busy={busy}>Save new password</Button>
      </form>
    </AuthShell>
  );
}
