import { useEffect, useRef, useState } from "react";
import { LuArrowRight, LuClock, LuFileSpreadsheet, LuListChecks, LuWallet } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../../lib/api";
import { Link } from "../../lib/router";
import type { User } from "../../lib/types";
import { useAuth, useConfig, useToast } from "../../state/app";
import { Alert, Button, Crumbs, Field } from "../../ui/core";
import { STATES } from "./AddressForm";

const EMPTY = {
  business_name: "", display_name: "", gstin: "", pan: "", phone: "", address_line: "", city: "", state: "", pincode: "",
  bank_account_name: "", bank_account_number: "", bank_ifsc: "",
};
type Form = typeof EMPTY;
type FormKey = keyof Form;

/* The same checks the server runs (server/src/util.ts), done here first so every problem is shown
   at once, next to its field, before anything is sent. The server still checks everything again. */
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GSTIN check character (the 15th): the official mod-36 checksum over the first 14. */
function gstinCheckChar(first14: string): string {
  let total = 0;
  for (let i = 0; i < 14; i++) {
    const value = GSTIN_CHARS.indexOf(first14[i]!) * (i % 2 ? 2 : 1);
    total += Math.floor(value / 36) + (value % 36);
  }
  return GSTIN_CHARS[(36 - (total % 36)) % 36]!;
}

function gstinChecksumOk(gstin: string): boolean {
  return gstinCheckChar(gstin) === gstin[14];
}

/**
 * Demo sites only (PARTPILOT_DEMO_MODE): made-up details that pass every check, so a tester can
 * create a seller account without a real GST registration. The GSTIN is different every time.
 */
function sampleApplication(): Form {
  const pick = (chars: string, n: number) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const pan = `${pick(letters, 3)}F${pick(letters, 1)}${pick("0123456789", 4)}${pick(letters, 1)}`;
  const body = `29${pan}1Z`;
  const tag = pick("0123456789", 3);
  return {
    business_name: `Demo Auto Spares ${tag}`, display_name: `Demo Auto Spares ${tag}`, gstin: body + gstinCheckChar(body), pan,
    phone: `98${pick("0123456789", 8)}`, address_line: "12 Lalbagh Road", city: "Bengaluru", state: "Karnataka", pincode: "560027",
    bank_account_name: `Demo Auto Spares ${tag}`, bank_account_number: pick("123456789", 12), bank_ifsc: "HDFC0001234",
  };
}

const clean = (v: string) => v.trim().replace(/\s+/g, " ");

/** Problems with the application as typed: field name -> message. Empty object = ready to send. */
export function applicationProblems(form: Form): Partial<Record<FormKey, string>> {
  const out: Partial<Record<FormKey, string>> = {};
  const text = (key: FormKey, min: number, empty: string) => {
    const v = clean(form[key]);
    if (!v) out[key] = empty;
    else if (v.length < min) out[key] = `Use at least ${min} characters.`;
  };
  text("business_name", 3, "Enter your registered business name.");
  text("display_name", 3, "Enter the shop name buyers will see.");

  const gstin = form.gstin.trim().toUpperCase();
  if (!gstin) out.gstin = "Enter your 15-character GSTIN.";
  else if (gstin.length !== 15) out.gstin = `A GSTIN has 15 characters. You have entered ${gstin.length}.`;
  else if (!GSTIN_RE.test(gstin)) out.gstin = "This doesn't look like a GSTIN. It is your 2-digit state code, your 10-character PAN, then 3 more characters.";
  else if (!gstinChecksumOk(gstin)) out.gstin = "This GSTIN isn't valid. Please type it exactly as printed on your GST certificate.";

  const pan = form.pan.trim().toUpperCase();
  if (!pan) out.pan = "Enter your 10-character PAN.";
  else if (!PAN_RE.test(pan)) out.pan = "A PAN is 5 letters, 4 digits and 1 letter, for example AAPFU0939F.";
  else if (!out.gstin && gstin.slice(2, 12) !== pan) out.pan = `This PAN doesn't match the PAN inside your GSTIN (${gstin.slice(2, 12)}).`;

  let phone = form.phone.replace(/\D/g, "");
  if (phone.length === 12 && phone.startsWith("91")) phone = phone.slice(2);
  else if (phone.length === 11 && phone.startsWith("0")) phone = phone.slice(1);
  if (!phone) out.phone = "Enter your business mobile number.";
  else if (!/^[6-9][0-9]{9}$/.test(phone)) out.phone = "Enter a valid 10-digit mobile number.";

  text("address_line", 5, "Enter your shop address.");
  text("city", 2, "Enter your city.");
  if (!form.pincode.trim()) out.pincode = "Enter your PIN code.";
  else if (!/^[1-9][0-9]{5}$/.test(form.pincode.trim())) out.pincode = "Enter a valid 6-digit PIN code.";
  if (!form.state) out.state = "Choose your state.";

  text("bank_account_name", 3, "Enter the account holder's name.");
  if (!form.bank_account_number) out.bank_account_number = "Enter your bank account number.";
  else if (!/^\d{9,18}$/.test(form.bank_account_number)) out.bank_account_number = "A bank account number has 9 to 18 digits.";
  const ifsc = form.bank_ifsc.trim().toUpperCase();
  if (!ifsc) out.bank_ifsc = "Enter your branch IFSC.";
  else if (!IFSC_RE.test(ifsc)) out.bank_ifsc = "An IFSC has 11 characters: 4 letters, a zero, then 6 more, for example HDFC0001234.";
  return out;
}

function Application({ onDone }: { onDone: (u: User) => void }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Bumped after every failed attempt so the effect below brings the first problem into view.
  // On a phone the fields sit far above the Submit button, so without this nothing seems to happen.
  const [failed, setFailed] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const { demo_mode } = useConfig();
  // Editing a field clears its own message, so a corrected field stops looking wrong straight away.
  const change = (k: FormKey, value: string) => {
    setForm((f) => ({ ...f, [k]: value }));
    setErrors((e) => {
      if (!(k in e) && !(k === "gstin" && "pan" in e)) return e;
      const next = { ...e };
      delete next[k];
      if (k === "gstin") delete next.pan; // the PAN is checked against the GSTIN
      return next;
    });
  };
  const set = (k: FormKey, upper = false) => (e: { target: { value: string } }) => change(k, upper ? e.target.value.toUpperCase() : e.target.value);

  useEffect(() => {
    if (!failed) return;
    const target = formRef.current?.querySelector<HTMLElement>(".alert--bad, [aria-invalid='true']");
    if (!target) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    if (target.matches("input, select, textarea")) target.focus({ preventScroll: true });
  }, [failed]);

  const submit = async () => {
    setError(null);
    const problems = applicationProblems(form);
    if (Object.keys(problems).length) {
      setErrors(problems as Record<string, string>);
      setFailed((n) => n + 1);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const user = await api.post<User>("/api/seller/apply", form);
      toast("Application received. We'll verify your GSTIN and bank details.");
      onDone(user);
    } catch (err) {
      if (err instanceof ApiError) {
        // "_" is a problem with the form as a whole (the PAN and GSTIN don't match).
        const { _: general, ...fields } = err.fields;
        if (general) fields.pan ??= general;
        setErrors(fields);
        if (!Object.keys(fields).length) setError(err.message);
      } else setError(errorMessage(err));
      setFailed((n) => n + 1);
    } finally { setBusy(false); }
  };

  return (
    <form ref={formRef} className="card" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      <div className="card__body stack" style={{ "--gap": "24px" }}>
        {error && <Alert kind="bad" title="We couldn't submit your application">{error}</Alert>}
        {demo_mode && (
          <Alert kind="info" title="Demo site">
            Testing without a real GST registration?{" "}
            <button type="button" className="link-btn" onClick={() => { setForm(sampleApplication()); setErrors({}); setError(null); }}>Fill sample details</button>
          </Alert>
        )}
        <fieldset className="form-section">
          <legend>Business</legend>
          <div className="form-grid">
            <Field label="Registered business name" error={errors.business_name}>{(p) => <input className="input" {...p} value={form.business_name} maxLength={120} onChange={set("business_name")} />}</Field>
            <Field label="Shop name shown to buyers" error={errors.display_name}>{(p) => <input className="input" {...p} value={form.display_name} maxLength={60} onChange={set("display_name")} />}</Field>
            <Field label="GSTIN" error={errors.gstin} hint="15 characters, e.g. 27AAPFU0939F1ZV">{(p) => <input className="input pn" {...p} value={form.gstin} maxLength={15} autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => change("gstin", e.target.value.toUpperCase().replace(/\s/g, ""))} />}</Field>
            <Field label="PAN" error={errors.pan} hint="Must match characters 3–12 of your GSTIN">{(p) => <input className="input pn" {...p} value={form.pan} maxLength={10} autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => change("pan", e.target.value.toUpperCase().replace(/\s/g, ""))} />}</Field>
            <Field label="Business mobile" error={errors.phone}>{(p) => <input className="input" {...p} type="tel" inputMode="tel" autoComplete="tel" value={form.phone} maxLength={20} onChange={set("phone")} />}</Field>
          </div>
        </fieldset>
        <fieldset className="form-section">
          <legend>Pickup address</legend>
          <div className="form-grid">
            <Field label="Shop address" className="span-2" error={errors.address_line}>{(p) => <input className="input" {...p} value={form.address_line} maxLength={200} onChange={set("address_line")} />}</Field>
            <Field label="City" error={errors.city}>{(p) => <input className="input" {...p} value={form.city} maxLength={60} onChange={set("city")} />}</Field>
            <Field label="PIN code" error={errors.pincode}>{(p) => <input className="input" {...p} inputMode="numeric" value={form.pincode} maxLength={6} onChange={(e) => change("pincode", e.target.value.replace(/\D/g, ""))} />}</Field>
            <Field label="State" className="span-2" error={errors.state}>{(p) => <select className="select" {...p} value={form.state} onChange={set("state")}><option value="">Choose state</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select>}</Field>
          </div>
        </fieldset>
        <fieldset className="form-section">
          <legend>Payouts</legend>
          <div className="form-grid">
            <Field label="Account holder name" error={errors.bank_account_name}>{(p) => <input className="input" {...p} value={form.bank_account_name} maxLength={120} onChange={set("bank_account_name")} />}</Field>
            <Field label="Account number" error={errors.bank_account_number} hint="We store only the last 4 digits here.">{(p) => <input className="input pn" {...p} inputMode="numeric" autoComplete="off" value={form.bank_account_number} maxLength={18} onChange={(e) => change("bank_account_number", e.target.value.replace(/\D/g, ""))} />}</Field>
            <Field label="IFSC" error={errors.bank_ifsc}>{(p) => <input className="input pn" {...p} value={form.bank_ifsc} maxLength={11} autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={(e) => change("bank_ifsc", e.target.value.toUpperCase().replace(/\s/g, ""))} />}</Field>
          </div>
        </fieldset>
      </div>
      <div className="card__foot row row--between row--wrap">
        <span className="small muted">Reviewed within 2 working days. You can create draft listings meanwhile.</span>
        <Button type="submit" variant="primary" busy={busy} iconRight={LuArrowRight}>Submit application</Button>
      </div>
    </form>
  );
}

export function SellPage() {
  const { user, refresh } = useAuth();
  return (
    <div className="container page sell">
      <Crumbs items={[{ label: "Sell on Partzit" }]} />
      <div className="sell__intro">
        <h1>Sell car parts on Partzit</h1>
        <p className="hero__lede">Reach buyers who already know the part fits. You list with exact fitment, ship with your own courier, and get paid after delivery.</p>
        <ul className="sell__points">
          <li><LuListChecks aria-hidden="true" /><span><strong>List with fitment</strong> — tick the variants each part fits; buyers see a clear fit check.</span></li>
          <li><LuFileSpreadsheet aria-hidden="true" /><span><strong>Bulk import</strong> — upload a CSV, fix row-level errors, sync price and stock.</span></li>
          <li><LuWallet aria-hidden="true" /><span><strong>Transparent payouts</strong> — commission and TCS shown on each order; paid after the return window.</span></li>
        </ul>
      </div>
      <div className="sell__form">
        {!user && (
          <div className="card card--pad stack">
            <h2>Start with an account</h2>
            <p className="muted">Create a Partzit account (or sign in), then fill in your business details.</p>
            <div className="row row--wrap"><Button to="/register?next=/sell" variant="primary">Create account</Button><Button to="/login?next=/sell">Sign in</Button></div>
          </div>
        )}
        {user?.role === "admin" && <Alert kind="info">Admin accounts can't sell. Use a separate account.</Alert>}
        {user?.role === "buyer" && <Application onDone={() => void refresh()} />}
        {user?.seller && (
          <div className="card card--pad stack">
            {user.seller.status === "approved" ? (
              <><h2>You're a verified seller</h2><Button to="/seller" variant="primary" iconRight={LuArrowRight}>Open seller portal</Button></>
            ) : (
              <>
                <div className="row"><LuClock aria-hidden="true" /><h2>Application {user.seller.status === "rejected" ? "needs changes" : "under review"}</h2></div>
                {user.seller.note && <Alert kind="warn">{user.seller.note}</Alert>}
                <p className="muted">You can already add draft listings. They go live once you're approved and each listing passes review.</p>
                <Link to="/seller">Open seller portal</Link>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
