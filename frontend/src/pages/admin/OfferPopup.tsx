// Admin -> Offer popup: write up to three offers shoppers see once when they open the store. They
// share one on/off switch and one start / end date; the popup slides from offer to offer. Each offer
// has its own title, message, picture and button. A live preview sits beside the form.
import { useEffect, useRef, useState } from "react";
import { api, ApiError, errorMessage } from "../../lib/api";
import { useChanged } from "../../lib/changed";
import { invalidate, useQuery } from "../../lib/query";
import { useToast } from "../../state/app";
import { Alert, Badge, Button, Card, ErrorState, Field, PageHeader, SkeletonForm, Tabs } from "../../ui/core";
import { type Offer, OfferAction, OfferSlides, offerReady } from "../../ui/offer";

interface AdminPopup {
  enabled: boolean; starts_on: string | null; ends_on: string | null; version: number; live: boolean;
  offers: Offer[];
}
interface OfferForm { title: string; message: string; button_text: string; button_link: string }
interface Form { enabled: boolean; starts_on: string; ends_on: string; offers: OfferForm[] }
type Slot = "0" | "1" | "2";

const toForm = (p: AdminPopup): Form => ({
  enabled: p.enabled, starts_on: p.starts_on ?? "", ends_on: p.ends_on ?? "",
  offers: p.offers.map((o) => ({ title: o.title, message: o.message, button_text: o.button_text ?? "", button_link: o.button_link ?? "" })),
});

export function OfferPopupPage() {
  const q = useQuery<AdminPopup>("/api/admin/offer-popup");
  const toast = useToast();
  const [form, setForm] = useState<Form | null>(null);
  const [images, setImages] = useState<(string | null)[]>([null, null, null]);
  const [live, setLive] = useState(false);
  const [slot, setSlot] = useState<Slot>("0");
  const [previewIndex, setPreviewIndex] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | "upload" | "remove" | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { changed, reset } = useChanged(form);

  useEffect(() => {
    if (q.data && form === null) { const f = toForm(q.data); setForm(f); reset(f); setImages(q.data.offers.map((o) => o.image)); setLive(q.data.live); }
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />;
  if (!form) return <><PageHeader title="Offer popup" /><SkeletonForm fields={6} columns={1} /></>;

  const i = Number(slot);
  const current = form.offers[i]!;
  const err = (k: string) => errors[`offers.${i}.${k}`];
  const clearErr = (k: string) => setErrors((x) => ({ ...x, [k]: "" }));
  const setTop = (k: "starts_on" | "ends_on") => (e: { target: { value: string } }) => { setForm({ ...form, [k]: e.target.value }); clearErr(k); };
  const setOffer = (k: keyof OfferForm) => (e: { target: { value: string } }) => {
    setForm({ ...form, offers: form.offers.map((o, n) => (n === i ? { ...o, [k]: e.target.value } : o)) });
    clearErr(`offers.${i}.${k}`);
  };
  const applied = (p: AdminPopup, message: string) => { setImages(p.offers.map((o) => o.image)); setLive(p.live); invalidate("/api/offer-popup"); toast(message); };

  // Offers shown in the preview: the ones with a title, as the shopper will see them.
  const previewOffers: Offer[] = form.offers
    .map((o, n) => ({ title: o.title.trim(), message: o.message, button_text: o.button_text || null, button_link: o.button_link || null, image: images[n] ?? null }))
    .filter(offerReady);
  const shownIndex = Math.min(previewIndex, Math.max(0, previewOffers.length - 1));
  const shown = previewOffers[shownIndex];

  const save = async () => {
    setBusy("save");
    setErrors({});
    try {
      const p = await api.put<AdminPopup>("/api/admin/offer-popup", {
        enabled: form.enabled, starts_on: form.starts_on || null, ends_on: form.ends_on || null,
        offers: form.offers.map((o) => ({ title: o.title.trim(), message: o.message.trim(), button_text: o.button_text.trim() || null, button_link: o.button_link.trim() || null })),
      });
      const f = toForm(p); setForm(f); reset(f);
      applied(p, p.enabled ? "Saved. Shoppers will see the offers once." : "Saved. The popup is off.");
    } catch (e) {
      if (e instanceof ApiError && e.fields) {
        setErrors(e.fields);
        // Jump to the first offer that has a problem.
        const bad = Object.keys(e.fields).find((k) => k.startsWith("offers."));
        if (bad) setSlot(bad.split(".")[1] as Slot);
      }
      toast(errorMessage(e), "bad");
    } finally { setBusy(null); }
  };
  const upload = async (file: File) => {
    setBusy("upload");
    try { applied(await api.upload<AdminPopup>(`/api/admin/offer-popup/${i + 1}/image`, file), `Picture for offer ${i + 1} updated.`); }
    catch (e) { toast(errorMessage(e), "bad"); }
    finally { setBusy(null); if (input.current) input.current.value = ""; }
  };
  const remove = async () => {
    setBusy("remove");
    try { applied(await api.del<AdminPopup>(`/api/admin/offer-popup/${i + 1}/image`), `Picture for offer ${i + 1} removed.`); }
    catch (e) { toast(errorMessage(e), "bad"); }
    finally { setBusy(null); }
  };
  const clearOffer = () => {
    setForm({ ...form, offers: form.offers.map((o, n) => (n === i ? { title: "", message: "", button_text: "", button_link: "" } : o)) });
    setErrors({});
  };

  const status = live ? <Badge kind="ok">Showing to shoppers</Badge>
    : q.data?.enabled ? <Badge kind="warn">On, outside its dates</Badge>
    : <Badge>Off</Badge>;
  const image = images[i] ?? null;
  const offerHasError = (n: number) => Object.keys(errors).some((k) => k.startsWith(`offers.${n}.`) && errors[k]);

  return (
    <>
      <PageHeader title="Offer popup" subtitle="Up to three offers shoppers see once when they open the store. The popup moves to the next offer every 3 seconds. After they close it, it appears again only when you save a change." actions={status} />
      <div className="grid-2">
        <Card title="Popup" pad>
          <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label className="toggle span-2"><input type="checkbox" checked={form.enabled} onChange={(e) => { setForm({ ...form, enabled: e.target.checked }); clearErr("offers.0.title"); }} />Show the popup to shoppers</label>
            <Field label="Show from" error={errors.starts_on} optional hint="Leave empty to start now">{(p) => <input className="input" type="date" {...p} value={form.starts_on} onChange={setTop("starts_on")} />}</Field>
            <Field label="Show until" error={errors.ends_on} optional hint="Last day it shows. Empty = no end">{(p) => <input className="input" type="date" {...p} value={form.ends_on} onChange={setTop("ends_on")} />}</Field>

            <div className="span-2">
              <Tabs
                label="Offers"
                value={slot}
                onChange={(v) => { setSlot(v); const n = previewOffers.findIndex((o) => o.title === form.offers[Number(v)]!.title.trim()); if (n >= 0) setPreviewIndex(n); }}
                items={form.offers.map((o, n) => ({ value: String(n) as Slot, label: `Offer ${n + 1}${offerHasError(n) ? " (check)" : o.title.trim() ? "" : " (empty)"}` }))}
              />
            </div>

            <Field label="Title" error={err("title")} className="span-2">{(p) => <input className="input" {...p} value={current.title} onChange={setOffer("title")} maxLength={80} placeholder="e.g. 10% off brake pads this week" />}</Field>
            <Field label="Message" error={err("message")} optional className="span-2" hint={`${current.message.length} / 400`}>{(p) => <textarea className="input" {...p} rows={4} value={current.message} onChange={setOffer("message")} maxLength={400} />}</Field>
            <Field label="Button text" error={err("button_text")} optional>{(p) => <input className="input" {...p} value={current.button_text} onChange={setOffer("button_text")} maxLength={30} placeholder="e.g. Shop now" />}</Field>
            <Field label="Button goes to" error={err("button_link")} optional hint="A page of this site, e.g. /search?category=brakes, or a full https:// address">{(p) => <input className="input" {...p} value={current.button_link} onChange={setOffer("button_link")} maxLength={300} placeholder="/search?category=brakes" />}</Field>
            <div className="span-2 stack" style={{ "--gap": "8px" }}>
              <div className="small">Picture for offer {i + 1} <span className="muted">(optional, saves straight away)</span></div>
              <div className="small muted">JPEG, PNG or WebP. A wide picture (for example 1200 × 600) fits best.</div>
              <div className="row" style={{ "--gap": "8px" }}>
                <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
                <Button size="sm" busy={busy === "upload"} disabled={busy !== null} onClick={() => input.current?.click()}>{image ? "Change picture" : "Upload picture"}</Button>
                {image && <Button size="sm" variant="ghost" busy={busy === "remove"} disabled={busy !== null} onClick={() => void remove()}>Remove picture</Button>}
              </div>
            </div>
            <div className="span-2 row" style={{ "--gap": "8px" }}>
              <Button type="submit" variant="primary" busy={busy === "save"} disabled={!changed || busy !== null}>Save all offers</Button>
              {(current.title || current.message || current.button_text || current.button_link) && <Button variant="ghost" onClick={clearOffer}>Clear offer {i + 1}</Button>}
              {changed && <span className="small muted">Unsaved changes</span>}
            </div>
          </form>
        </Card>
        <Card title="Preview" pad>
          {!shown ? (
            <p className="muted small">Add a title and a message or picture to an offer to see the preview.</p>
          ) : (
            <div className="offer-preview">
              <div className="offer-preview__title">{shown.title}</div>
              <OfferSlides offers={previewOffers} index={shownIndex} onIndex={setPreviewIndex} />
              <div className="offer-preview__foot">
                <Button variant="ghost">Close</Button>
                <OfferAction offer={shown} />
              </div>
            </div>
          )}
          {form.enabled && previewOffers.length === 0 && <Alert kind="warn">Add at least one offer before switching the popup on.</Alert>}
          {image && !current.title.trim() && <p className="small muted mt-2">Offer {i + 1} has a picture but no title, so it is not shown.</p>}
          {current.title.trim() && !current.message.trim() && !image && <Alert kind="warn">Offer {i + 1} has only a title. Add a message or a picture, or shoppers won't see it.</Alert>}
        </Card>
      </div>
    </>
  );
}
