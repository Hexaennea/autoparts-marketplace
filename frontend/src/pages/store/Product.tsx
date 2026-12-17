import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { LuChevronRight, LuCircleCheck, LuHeart, LuRotateCcw, LuSend, LuShieldCheck, LuShoppingCart, LuStar, LuStore, LuTruck, LuZap } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../../lib/api";
import { date, gstPercent, percentOff, rupees, warranty } from "../../lib/format";
import { invalidate, useQuery } from "../../lib/query";
import { Link, useRouter, useSearchParams } from "../../lib/router";
import type { Paged, ProductDetail, Review } from "../../lib/types";
import { useCart, useConfig, useToast, useVehicle } from "../../state/app";
import { FALLBACK_ART, FitStamp, HeartPlusIcon, PartNumber, Price, ProductGrid, SpecLabel, Stars, StockBadge, useHeartFly } from "../../ui/commerce";
import { Badge, Button, ErrorState, Field, Quantity, Skeleton } from "../../ui/core";
import { MyCarDialog } from "../../ui/vehicle";
import { useSlidingIndicator } from "../../ui/motion";
import { WhereItSits } from "../../ui/partsheet";
import { NotFound } from "./NotFound";
import { useWishlist } from "./wishlist";

/** Share this part: the phone's share sheet where there is one (WhatsApp etc.), else copy the link. */
async function shareProduct(product: ProductDetail, toast: (m: string, kind?: "bad") => void) {
  const url = window.location.origin + window.location.pathname;
  const text = `${product.brand.name} ${product.title} (${product.part_number})`;
  if (navigator.share) {
    try { await navigator.share({ title: product.title, text, url }); } catch { /* closed the share sheet */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied. Paste it anywhere to share this part.");
  } catch {
    toast("Couldn't copy the link. Copy it from the address bar.", "bad");
  }
}

function Gallery({ product, wished, onWish, hearts }: { product: ProductDetail; wished: boolean; onWish: () => void; hearts: ReactNode }) {
  const [index, setIndex] = useState(0);
  // The ring around the chosen thumbnail slides to the next one.
  const thumbs = useSlidingIndicator<HTMLDivElement>(String(index), { selector: ":scope > button.is-active", className: "gallery__ind", signature: String(product.images.length) });
  const toast = useToast();
  const images = product.images.length ? product.images : [{ id: 0, url: FALLBACK_ART, thumb: FALLBACK_ART, width: 800, height: 800 }];
  const current = images[Math.min(index, images.length - 1)]!;
  return (
    <div className="gallery">
      <div className="gallery__main">
        <img src={current.url} alt={product.title} width={800} height={800} />
        {product.brand.is_oem && <span className="pcard__oem">Genuine</span>}
        <div className="gallery__actions">
          <button type="button" className={`photo-action ${wished ? "is-on" : ""}`} onClick={onWish} aria-pressed={wished} aria-label={wished ? "Remove from wishlist" : "Save to wishlist"} title={wished ? "Saved to wishlist" : "Save to wishlist"}>
            {wished ? <LuHeart fill="currentColor" /> : <HeartPlusIcon />}
            {hearts}
          </button>
          <button type="button" className="photo-action" onClick={() => void shareProduct(product, toast)} aria-label="Share this part" title="Share">
            <LuSend />
          </button>
        </div>
      </div>
      {images.length > 1 && (
        <div className="gallery__thumbs" role="tablist" aria-label="Photos" ref={thumbs}>
          {images.map((img, i) => (
            <button key={img.id} type="button" role="tab" aria-selected={i === index} className={i === index ? "is-active" : ""} onClick={() => setIndex(i)}>
              <img src={img.thumb} alt={`Photo ${i + 1}`} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const STAR_WORDS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

/**
 * Five gold stars to pick a rating. Real radio buttons underneath (hidden), so keyboard arrows and
 * screen readers work; hovering previews the rating before the click.
 */
function StarPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <div className="star-pick">
      <div className="star-pick__row" role="radiogroup" aria-label="Your rating" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className={`star-pick__star ${n <= shown ? "is-on" : ""}`} onMouseEnter={() => setHover(n)}>
            <input type="radio" name="rating" value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" />
            <LuStar aria-hidden="true" />
            <span className="sr-only">{n} star{n === 1 ? "" : "s"}: {STAR_WORDS[n]}</span>
          </label>
        ))}
      </div>
      <span className="star-pick__word" aria-hidden="true">{STAR_WORDS[shown]}</span>
    </div>
  );
}

type ReviewStatus ="signed_out" | "reviewed" | "can_review" | "not_delivered" | "not_purchased";
interface ReviewableOrder { order_id: number; number: string; created_at: string }

/** Where the review form would be: says how to review, or why this visitor can't (yet). */
function ReviewPrompt({ status, productId }: { status: ReviewStatus; productId: number }) {
  const next = encodeURIComponent(`/p/${productId}#reviews`);
  const box = (icon: ReactNode, title: string, text: string, action?: ReactNode) => (
    <div className="review-prompt card card--pad">
      <span className="review-prompt__icon" aria-hidden="true">{icon}</span>
      <div className="grow">
        <div className="strong">{title}</div>
        <div className="small muted">{text}</div>
      </div>
      {action}
    </div>
  );
  switch (status) {
    case "signed_out":
      return box(<LuStar />, "Bought this part?", "Sign in to share how it fitted your car. Reviews come only from buyers who received the part.",
        <Button size="sm" variant="primary" to={`/login?next=${next}`}>Sign in to review</Button>);
    case "reviewed":
      return box(<LuCircleCheck />, "You've reviewed your orders of this part", "Thanks for helping other buyers. If you buy it again, you can review that order too.");
    case "not_delivered":
      return box(<LuTruck />, "Your order is on the way", "You can review it once it's delivered. We'll show the review form here.");
    default:
      return box(<LuStar />, "Reviews are from real buyers", "Only buyers who received this part can review it, so every review is a verified purchase.");
  }
}

function Reviews({ product }: { product: ProductDetail }) {
  const [page, setPage] = useState(1);
  const reviews = useQuery<Paged<Review> & { can_review: boolean; review_status: ReviewStatus; reviewable_orders: ReviewableOrder[] }>(`/api/products/${product.id}/reviews`, { page }, { keepPrevious: true });
  const [items, setItems] = useState<Review[]>([]);
  const [form, setForm] = useState({ rating: 5, title: "", body: "" });
  // Which delivered order this review is for: the one from "Write a review" on an order page
  // (?review_order=), else the oldest one not reviewed yet.
  const [params] = useSearchParams();
  const asked = Number(params.get("review_order")) || null;
  const open = reviews.data?.reviewable_orders ?? [];
  const [chosen, setChosen] = useState<number | null>(null);
  const orderId = chosen ?? (open.some((o) => o.order_id === asked) ? asked : open[0]?.order_id ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (reviews.data) setItems((prev) => (page === 1 ? reviews.data!.items : [...prev, ...reviews.data!.items]));
  }, [reviews.data, page]);
  // Arrived from "Write a review" on an order (…/p/12#reviews): scroll down to the form once it's there.
  const loaded = Boolean(reviews.data);
  useEffect(() => {
    if (!loaded || window.location.hash !== "#reviews") return;
    // Scroll now, and again once photos above have loaded and pushed the section down.
    const go = () => document.getElementById("reviews")?.scrollIntoView({ block: "start" });
    go();
    const timers = [400, 1200].map((ms) => window.setTimeout(go, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [loaded]);

  const submit = async () => {
    setBusy(true);
    setErrors({});
    try {
      await api.post(`/api/products/${product.id}/reviews`, { ...form, order_id: orderId ?? undefined });
      toast("Thanks — your review is live.");
      setForm({ rating: 5, title: "", body: "" });
      setChosen(null);
      // Refresh the part itself too, so the average and "N verified reviews" include this one.
      invalidate(`/api/products/${product.id}{`);
      setPage(1);
      reviews.reload();
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally {
      setBusy(false);
    }
  };

  const total = product.rating_count;
  return (
    <section className="pdp-section" aria-labelledby="reviews">
      <h2 id="reviews">Reviews from buyers</h2>
      <div className={total > 0 ? "reviews" : "reviews reviews--empty"}>
        {total > 0 && <div className="reviews__summary">
          <div className="reviews__score">{total ? product.rating_avg.toFixed(1) : "–"}</div>
          <Stars value={product.rating_avg} />
          <div className="small muted">{total} verified review{total === 1 ? "" : "s"}</div>
          <div className="reviews__bars">
            {Object.entries(product.rating_distribution).map(([star, n]) => (
              <div key={star} className="reviews__bar">
                <span>{star}★</span>
                <span className="progress grow"><span style={{ width: `${total ? (n / total) * 100 : 0}%`, background: "var(--sticker-deep)" }} /></span>
                <span className="muted">{n}</span>
              </div>
            ))}
          </div>
        </div>}
        <div className="reviews__list">
          {reviews.data?.can_review && (
            <form className="card card--pad stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <h3>Review this part</h3>
              {open.length === 1 && <p className="small muted" style={{ margin: 0 }}>For your order <span className="pn">{open[0]!.number}</span> placed {date(open[0]!.created_at)}</p>}
              {open.length > 1 && (
                <Field label="Which order is this review for?" hint="You can review each delivered order separately.">
                  {(p) => (
                    <select className="select" {...p} value={orderId ?? ""} onChange={(e) => setChosen(Number(e.target.value))}>
                      {open.map((o) => <option key={o.order_id} value={o.order_id}>{o.number} · placed {date(o.created_at)}</option>)}
                    </select>
                  )}
                </Field>
              )}
              <StarPicker value={form.rating} onChange={(n) => setForm({ ...form, rating: n })} />
              <Field label="Headline" error={errors.title}>{(p) => <input className="input" {...p} maxLength={100} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}</Field>
              <Field label="How did it fit and perform?" error={errors.body}>{(p) => <textarea className="textarea" {...p} maxLength={2000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />}</Field>
              <div><Button type="submit" variant="primary" busy={busy}>Post review</Button></div>
            </form>
          )}
          {reviews.data && reviews.data.review_status !== "can_review" && <ReviewPrompt status={reviews.data.review_status} productId={product.id} />}
          {items.length === 0 && reviews.loading && <div className="stack" aria-busy="true">{[0, 1].map((i) => <Skeleton key={i} height={84} />)}</div>}
          {items.length === 0 && !reviews.loading && <p className="muted">No reviews yet.</p>}
          {items.map((r) => (
            <article key={r.id} className="review">
              <div className="row row--wrap"><Stars value={r.rating} /><strong>{r.title}</strong></div>
              <p>{r.body}</p>
              <div className="xs muted">{r.author} · {date(r.created_at)}{r.purchased_at ? ` · bought ${date(r.purchased_at)}` : ""}{r.vehicle_label ? ` · ${r.vehicle_label}` : ""} · <span className="ok-text">Verified purchase</span></div>
            </article>
          ))}
          {reviews.data && reviews.data.page < reviews.data.pages && (
            <Button size="sm" onClick={() => setPage((p) => p + 1)} busy={reviews.loading}>More reviews</Button>
          )}
        </div>
      </div>
    </section>
  );
}

export function ProductPage({ id }: { id: number }) {
  const { vehicle } = useVehicle();
  const { add } = useCart();
  const toast = useToast();
  const { navigate } = useRouter();
  const { app_name, return_window_days, free_shipping_threshold_paise } = useConfig();
  const wish = useWishlist();
  const heart = useHeartFly();
  const product = useQuery<ProductDetail>(Number.isFinite(id) ? `/api/products/${id}` : null, { vehicle: vehicle?.variant.id });
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState<"" | "add" | "buy">("");
  const [carOpen, setCarOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const p = product.data;

  useEffect(() => {
    if (p) document.title = `${p.title} · ${p.brand.name} ${p.part_number} — ${app_name}`;
    return () => { document.title = `${app_name} — car parts that fit`; };
  }, [p, app_name]);

  if (product.error?.status === 404) return <NotFound />;
  if (product.error) return <div className="container"><ErrorState message={product.error.message} onRetry={product.reload} /></div>;
  if (!p) {
    return (
      <div className="container pdp">
        <div className="pdp__top"><Skeleton height={520} /><div className="stack"><Skeleton height={20} width="40%" /><Skeleton height={64} /><Skeleton height={120} /><Skeleton height={200} /></div></div>
      </div>
    );
  }

  const short = vehicle ? `${vehicle.variant.model} ${vehicle.variant.name.split(" ")[0]} (${vehicle.year})` : null;
  const buy = async (now: boolean) => {
    setBusy(now ? "buy" : "add");
    const ok = await add(p.id, qty);
    setBusy("");
    if (!ok) return;
    if (now) navigate("/cart");
    else toast(`Added ${qty} × ${p.title} to your cart.`);
  };
  const oemRefs = p.part_numbers.filter((n) => n.kind !== "primary");
  const off = percentOff(p.price_paise, p.mrp_paise);

  return (
    <div className="container pdp">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link><LuChevronRight aria-hidden="true" />
        {p.category.parent && <><Link to={`/search?category=${p.category.parent.slug}`}>{p.category.parent.name}</Link><LuChevronRight aria-hidden="true" /></>}
        <Link to={`/search?category=${p.category.slug}`}>{p.category.name}</Link>
      </nav>
      {p.status !== "active" && <div className="alert alert--warn" role="status"><p>This listing is <strong>{p.status}</strong> and isn't visible to shoppers yet.</p></div>}

      <div className="pdp__top">
        <Gallery
          product={p}
          wished={wish.ids.has(p.id)}
          onWish={() => { const on = !wish.ids.has(p.id); if (on) heart.fly(); void wish.toggle(p.id, on); }}
          hearts={heart.hearts}
        />
        <div className="pdp__info">
          <div className="row row--wrap">
            <Link to={`/search?brand=${p.brand.slug}`} className="micro pdp__brand">{p.brand.name}</Link>
            {p.brand.is_oem && <Badge kind="oem">OEM genuine</Badge>}
          </div>
          <h1 className="pdp__title">{p.title}</h1>
          <div className="row row--wrap pdp__ids">
            <PartNumber value={p.part_number} />
            {p.rating_count > 0 && <a href="#reviews"><Stars value={p.rating_avg} count={p.rating_count} /></a>}
          </div>

          <div className="pdp__fit">
            {vehicle ? <FitStamp fits={p.fits} universal={p.is_universal} label={short} large /> : <FitStamp fits={null} large />}
            <button type="button" className="link-btn small" onClick={() => setCarOpen(true)}>{vehicle ? "Change car" : "Select your car"}</button>
            {vehicle && p.fits === false && (
              <p className="small muted pdp__fit-note">The seller hasn't listed this part for your variant. Check the compatible vehicles below or search by your car.</p>
            )}
          </div>

          <div className="buybox card">
            <div className="card__body stack" style={{ "--gap": "14px" }}>
              <div>
                <Price price={p.price_paise} mrp={p.mrp_paise} large trade={p.trade_price_paise} />
                {p.trade_price_paise != null && p.trade_price_paise < p.price_paise ? (
                  <div className="xs muted">
                    Inclusive of {gstPercent(p.gst_rate_bps)} GST · Your trade price saves {rupees(p.price_paise - p.trade_price_paise)} per unit
                    {off ? ` · MRP ${rupees(p.mrp_paise)}` : ""}
                  </div>
                ) : (
                  <div className="xs muted">Inclusive of {gstPercent(p.gst_rate_bps)} GST{off ? ` · You save ${rupees(p.mrp_paise - p.price_paise)}` : ""}</div>
                )}
              </div>
              {p.in_stock ? (
                p.low_stock ? <div><StockBadge left={p.stock} /></div> : <div className="small strong ok-text">In stock</div>
              ) : (
                <div className="small strong bad-text">Out of stock</div>
              )}
              <div className="buybox__actions">
                <Quantity value={qty} max={Math.max(1, Math.min(20, p.stock))} onChange={(n) => setQty(Math.max(1, n))} />
                <Button variant="buy" icon={LuShoppingCart} disabled={!p.in_stock} busy={busy === "add"} onClick={() => void buy(false)}>Add to cart</Button>
                <Button variant="ink" icon={LuZap} disabled={!p.in_stock} busy={busy === "buy"} onClick={() => void buy(true)}>Buy now</Button>
              </div>
            </div>
            <ul className="buybox__facts">
              <li><LuStore aria-hidden="true" /><span>Sold and shipped by <strong>{p.seller.name}</strong>, {p.seller.city}{p.seller.rating_count > 0 ? ` · ${p.seller.rating_avg.toFixed(1)}★ seller` : ""}</span></li>
              <li><LuTruck aria-hidden="true" /><span>{(free_shipping_threshold_paise ?? 99_900) > 0 ? `Free delivery on orders from this seller over ${rupees(free_shipping_threshold_paise ?? 99_900)}.` : "Free delivery."} Cash on delivery available.</span></li>
              <li><LuRotateCcw aria-hidden="true" /><span>{(return_window_days ?? 7) > 0 ? `${return_window_days ?? 7}-day returns if it doesn't fit your listed car.` : "Returns as per the seller's policy."}</span></li>
              <li><LuShieldCheck aria-hidden="true" /><span>{warranty(p.warranty_months)} warranty · GST invoice included</span></li>
            </ul>
          </div>
        </div>
      </div>

      <div className="pdp__body">
        <section className="pdp-section" aria-labelledby="label-h">
          <h2 id="label-h">Part label</h2>
          <SpecLabel
            brand={p.brand.name}
            oem={p.brand.is_oem}
            cells={[
              { label: "Part number", value: p.part_number, pn: true, wide: true },
              { label: "Category", value: p.category.name },
              { label: "Type", value: p.condition === "oem_genuine" ? "OEM genuine" : "Branded aftermarket" },
              { label: "Warranty", value: warranty(p.warranty_months) },
              { label: "Weight", value: `${(p.weight_grams / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} kg` },
              ...(oemRefs.length ? [{ label: "Cross-reference numbers", value: <span className="pn">{oemRefs.map((n) => n.number).join("  ·  ")}</span>, wide: true }] : []),
            ]}
            footer={<span className="xs muted">Quote the part number at any parts counter to double-check.</span>}
          />
        </section>

        <WhereItSits slug={p.category.slug} name={p.category.name} />

        <section className="pdp-section" aria-labelledby="fit-h">
          <div className="row row--between row--wrap">
            <h2 id="fit-h">Compatible vehicles</h2>
            <span className="small muted">{p.is_universal ? "Universal part" : `${p.fitment_count} variants`}</span>
          </div>
          {p.is_universal ? (
            <p className="muted">This is a universal part. Check the specification against your owner's manual before ordering.</p>
          ) : (
            <div className="fit-table">
              {p.fitment.map((g) => {
                const key = `${g.make}-${g.model}`;
                const mine = vehicle && g.variants.some((v) => v.id === vehicle.variant.id);
                const open = openGroup === key || (openGroup === null && Boolean(mine)) || p.fitment.length === 1;
                return (
                  <div key={key} className={`fit-table__group ${mine ? "is-mine" : ""}`}>
                    <button type="button" className="fit-table__head" aria-expanded={open} onClick={() => setOpenGroup(open ? "" : key)}>
                      <strong>{g.make} {g.model}</strong>
                      <span className="small muted">{g.variants.length} variant{g.variants.length === 1 ? "" : "s"}</span>
                      {mine && <span className="fit fit--yes"><span>Your car</span></span>}
                      <LuChevronRight aria-hidden="true" className="fit-table__chev" />
                    </button>
                    {open && (
                      <table className="table">
                        <thead><tr><th>Variant</th><th>Years</th><th>Engine</th><th>Fuel</th><th>Gearbox</th></tr></thead>
                        <tbody>
                          {g.variants.map((v) => (
                            <tr key={v.id} className={vehicle?.variant.id === v.id ? "is-mine" : ""}>
                              <td className="strong">{v.name}{v.generation ? <span className="muted"> · {v.generation}</span> : null}</td>
                              <td className="nowrap">{v.years}</td>
                              <td>{v.engine_cc ? `${v.engine_cc} cc` : "—"}{v.engine_code ? <span className="muted"> · {v.engine_code}</span> : null}</td>
                              <td>{v.fuel_label}</td>
                              <td>{v.transmission_label}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="pdp-section pdp-2col" aria-labelledby="about-h">
          <div>
            <h2 id="about-h">About this part</h2>
            <p className="pdp__desc">{p.description || "The seller hasn't added a description."}</p>
          </div>
          {p.specs.length > 0 && (
            <div>
              <h3 className="micro" style={{ marginBottom: 8 }}>Specifications</h3>
              <dl className="specs">
                {p.specs.map((s) => <div key={s.label}><dt>{s.label}</dt><dd>{s.value}</dd></div>)}
              </dl>
            </div>
          )}
        </section>

        {p.other_sellers.length > 0 && (
          <section className="pdp-section" aria-labelledby="others-h">
            <h2 id="others-h">Same part number from other sellers</h2>
            <ProductGrid products={p.other_sellers} wishlist={wish.ids} onWish={wish.toggle} />
          </section>
        )}

        <Reviews product={p} />

        {p.related.length > 0 && (
          <section className="pdp-section" aria-labelledby="related-h">
            <h2 id="related-h">{vehicle ? `More ${p.category.name.toLowerCase()} for your ${vehicle.variant.model}` : `More ${p.category.name.toLowerCase()}`}</h2>
            <ProductGrid products={p.related} wishlist={wish.ids} onWish={wish.toggle} />
          </section>
        )}
      </div>
      <MyCarDialog open={carOpen} onClose={() => setCarOpen(false)} />
    </div>
  );
}
