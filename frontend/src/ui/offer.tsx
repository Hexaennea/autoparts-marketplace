// Offer popup: up to three offers an admin writes in Admin -> Offer popup. Shoppers see them once per
// browser in one popup that slides to the next offer every few seconds; after they close it, it
// comes back only when the admin saves a new version.
import { useEffect, useState } from "react";
import { useQuery } from "../lib/query";
import { Button, Dialog } from "./core";

export interface Offer {
  title: string;
  message: string;
  button_text: string | null;
  button_link: string | null;
  image: string | null;
}

export interface OfferPopupData {
  version: number;
  offers: Offer[];
}

const SEEN_KEY = "pz_offer_seen";

/** An offer needs a title plus a message or a picture; a title alone would open an empty popup. */
export const offerReady = (o: Pick<Offer, "title" | "message" | "image">) => o.title.trim() !== "" && (o.message.trim() !== "" || !!o.image);
/** How long each offer stays before the popup slides to the next one. */
export const SLIDE_MS = 3000;

/** Picture and message; also used for the preview in the admin editor. */
export function OfferBody({ offer }: { offer: Pick<Offer, "message" | "image"> }) {
  return (
    <div className="offer">
      {offer.image && <img className="offer__img" src={offer.image} alt="" />}
      {offer.message && <p className="offer__msg">{offer.message}</p>}
    </div>
  );
}

/** The action button: a page of this site, or an outside https:// address in a new tab. */
export function OfferAction({ offer, onGo }: { offer: Pick<Offer, "button_text" | "button_link">; onGo?: () => void }) {
  if (!offer.button_text || !offer.button_link) return null;
  if (offer.button_link.startsWith("https://")) {
    return <a className="btn btn--primary" href={offer.button_link} target="_blank" rel="noopener noreferrer" onClick={onGo}>{offer.button_text}</a>;
  }
  return <span onClick={onGo}><Button variant="primary" to={offer.button_link}>{offer.button_text}</Button></span>;
}

/**
 * The offers side by side on a track that slides one at a time. Moves on by itself every SLIDE_MS
 * while `auto` is on; the dots jump straight to an offer. Pausing on hover lets people read.
 */
export function OfferSlides({ offers, index, onIndex, auto = true }: { offers: Offer[]; index: number; onIndex: (i: number) => void; auto?: boolean }) {
  const [paused, setPaused] = useState(false);
  const many = offers.length > 1;
  useEffect(() => {
    if (!auto || !many || paused) return;
    const t = window.setTimeout(() => onIndex((index + 1) % offers.length), SLIDE_MS);
    return () => window.clearTimeout(t);
  }, [auto, many, paused, index, offers.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="offer-slides" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div className="offer-slides__viewport">
        <div className="offer-slides__track" style={{ transform: `translateX(-${index * 100}%)` }}>
          {offers.map((o, i) => (
            <div key={i} className="offer-slides__slide" aria-hidden={i !== index}>
              <OfferBody offer={o} />
            </div>
          ))}
        </div>
      </div>
      {many && (
        <div className="offer-slides__dots" role="tablist" aria-label="Offers">
          {offers.map((o, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Offer ${i + 1}: ${o.title}`}
              className={`offer-slides__dot ${i === index ? "is-on" : ""}`}
              onClick={() => onIndex(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Mounted once in the store layout. */
export function StoreOfferPopup() {
  const q = useQuery<OfferPopupData | null>("/api/offer-popup");
  const data = q.data ?? null;
  const popup = data ? { ...data, offers: data.offers.filter(offerReady) } : null;
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!popup || popup.offers.length === 0) return;
    let seen: string | null = null;
    try { seen = localStorage.getItem(SEEN_KEY); } catch { /* private mode: show it */ }
    if (seen === String(popup.version)) return;
    // A short pause so the page is on screen before the popup appears.
    const t = window.setTimeout(() => { setIndex(0); setOpen(true); }, 1200);
    return () => window.clearTimeout(t);
  }, [popup?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!popup || popup.offers.length === 0) return null;
  const offer = popup.offers[Math.min(index, popup.offers.length - 1)]!;
  const close = () => {
    setOpen(false);
    try { localStorage.setItem(SEEN_KEY, String(popup.version)); } catch { /* ignore */ }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={offer.title}
      footer={<><Button variant="ghost" onClick={close}>Close</Button><OfferAction offer={offer} onGo={close} /></>}
    >
      <OfferSlides offers={popup.offers} index={index} onIndex={setIndex} auto={open} />
    </Dialog>
  );
}
