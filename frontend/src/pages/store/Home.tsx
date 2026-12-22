import { useEffect, useRef, useState } from "react";
import { LuArrowRight, LuBadgeCheck, LuCarFront, LuCheck, LuCircleCheck, LuCreditCard, LuHash, LuPause, LuPlay, LuReceiptIndianRupee, LuRotateCcw } from "react-icons/lu";
import heroLarge from "../../assets/media/hero-1600.mp4";
import heroLargeWebm from "../../assets/media/hero-1600.webm";
import heroSmall from "../../assets/media/hero-960.mp4";
import heroSmallWebm from "../../assets/media/hero-960.webm";
import heroPoster from "../../assets/media/hero-poster.jpg";
import sellArt from "../../assets/media/sell-parts.webp";
import sellArtSmall from "../../assets/media/sell-parts-760.webp";
import { carLogoUrl } from "../../lib/car-logos";
import { rupees, warranty } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { Link, useRouter } from "../../lib/router";
import type { Category, ProductCard, ProductDetail, Variant } from "../../lib/types";
import { useConfig, useVehicle } from "../../state/app";
import { CATEGORY_ART, FALLBACK_ART, FitStamp, PartNumber, ProductGrid, SpecLabel } from "../../ui/commerce";
import { Button, Skeleton } from "../../ui/core";
import { FadeImg, useReveal } from "../../ui/motion";
import { CarFinder } from "../../ui/partsheet";
import { MyCarDialog, VehicleSelector } from "../../ui/vehicle";
import { useWishlist } from "./wishlist";

interface Home {
  categories: Category[];
  popular: ProductCard[];
  brands: { name: string; slug: string; is_oem: boolean; count: number }[];
  stats: { parts: number; sellers: number; variants: number };
  vehicle: Variant | null;
}

function ProofLabel({ product }: { product: ProductCard }) {
  const { vehicle } = useVehicle();
  const detail = useQuery<ProductDetail>(`/api/products/${product.id}`, { vehicle: vehicle?.variant.id });
  const d = detail.data;
  return (
    <aside className="proof" aria-label="Example listing">
      <Link to={`/p/${product.id}/${product.slug}`} className="proof__media">
        <img src={product.image ?? FALLBACK_ART} alt="" width={480} height={480} />
      </Link>
      <SpecLabel
        brand={product.brand}
        oem={product.brand_is_oem}
        cols={2}
        cells={[
          { label: "Part no.", value: <PartNumber value={product.part_number} tag="" />, wide: true, pn: true },
          { label: "Part", value: <Link to={`/p/${product.id}/${product.slug}`} className="proof__title">{product.title}</Link>, wide: true },
          { label: "Fits", value: d ? (d.is_universal ? "Universal" : `${d.fitment_count} car variants`) : "…" },
          { label: "Warranty", value: warranty(product.warranty_months) },
          { label: "Price", value: rupees(product.trade_price_paise ?? product.price_paise) },
          { label: "Seller", value: product.seller.city },
        ]}
        footer={vehicle ? <FitStamp fits={d?.fits ?? null} universal={product.is_universal} label={`${vehicle.variant.model} ${vehicle.variant.name.split(" ")[0]}`} /> : <span className="small muted">Every listing carries its part number and the exact cars it fits.</span>}
      />
    </aside>
  );
}

/** The hero film, in a rounded card beside the car finder. Muted, looped, never autoplays for people who ask for reduced motion, and always pausable. */
function HeroVideo() {
  const ref = useRef<HTMLVideoElement | null>(null);
  const reduce = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [playing, setPlaying] = useState(!reduce);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.muted = true;
    if (playing) v.play().catch(() => setPlaying(false));
    else v.pause();
  }, [playing]);
  return (
    <>
      <div className="hx__film" aria-hidden="true">
        <video ref={ref} className="hx__video" muted loop playsInline preload={reduce ? "none" : "auto"} poster={heroPoster}>
          <source src={heroSmallWebm} type="video/webm" media="(max-width: 768px)" />
          <source src={heroSmall} type="video/mp4" media="(max-width: 768px)" />
          <source src={heroLargeWebm} type="video/webm" />
          <source src={heroLarge} type="video/mp4" />
        </video>
      </div>
      <button type="button" className="hx__pause" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause background video" : "Play background video"}>
        {playing ? <LuPause aria-hidden="true" /> : <LuPlay aria-hidden="true" />}
      </button>
    </>
  );
}

/** A real listing floating over the film: says whether it fits the chosen car, once we know. */
function HeroPick({ product }: { product: ProductCard }) {
  const { vehicle } = useVehicle();
  const detail = useQuery<ProductDetail>(vehicle ? `/api/products/${product.id}` : null, { vehicle: vehicle?.variant.id });
  const fits = vehicle && detail.data?.fits === true;
  const tag = fits ? `Fits your ${vehicle.variant.model} ${vehicle.variant.name.split(" ")[0]}` : product.is_universal ? "Fits every car" : "Popular right now";
  return (
    <Link to={`/p/${product.id}/${product.slug}`} className="hx__pick">
      <img src={product.image ?? FALLBACK_ART} alt="" width={84} height={64} />
      <span className="hx__pick-body">
        <span className={fits || product.is_universal ? "hx__pick-tag is-fit" : "hx__pick-tag"}>{(fits || product.is_universal) && <LuCheck aria-hidden="true" />}{tag}</span>
        <span className="hx__pick-title">{product.title}{product.brand ? ` · ${product.brand}` : ""}</span>
        <strong className="hx__pick-price">{rupees(product.trade_price_paise ?? product.price_paise)}</strong>
      </span>
    </Link>
  );
}

interface Make { id: number; name: string; slug: string; model_count: number }

/**
 * Car makers we have parts for, as a strip of logos that slides slowly to the left without end.
 * The list is drawn twice so the loop is seamless; the second copy is hidden from screen readers
 * and the keyboard. It pauses on hover or focus, and stands still (swipeable) for reduced motion.
 * Clicking a logo opens "My car" with that maker already picked.
 */
function BrandStrip() {
  const makes = useQuery<Make[]>("/api/vehicles/makes");
  const [picked, setPicked] = useState<number | null>(null);
  const list = makes.data ?? [];
  if (makes.data && list.length === 0) return null;

  const tile = (m: Make, copy: boolean) => {
    const src = carLogoUrl(m.name);
    return (
      <li key={`${copy ? "b" : "a"}${m.id}`} className="brandstrip__item">
        <button type="button" className="brandstrip__logo" title={m.name} aria-label={copy ? undefined : `${m.name}: pick your model`} tabIndex={copy ? -1 : undefined} onClick={() => setPicked(m.id)}>
          {src ? <img src={src} alt="" decoding="async" width={100} height={68} /> : <span className="brandstrip__name">{m.name}</span>}
        </button>
      </li>
    );
  };

  return (
    <section className="brandstrip" aria-labelledby="makes-h">
      <div className="container">
        <h2 id="makes-h" className="brandstrip__title"><span>Parts for {list.length || "all"} car makers</span></h2>
      </div>
      <div className="brandstrip__viewport">
        {!makes.data ? (
          <ul className="brandstrip__track is-still">{Array.from({ length: 10 }, (_, i) => <li key={i} className="brandstrip__item"><Skeleton width={140} height={96} style={{ borderRadius: 16 }} /></li>)}</ul>
        ) : (
          <ul className="brandstrip__track" style={{ ["--slide-time" as string]: `${Math.max(30, list.length * 2.4)}s` }}>
            {list.map((m) => tile(m, false))}
            {list.map((m) => tile(m, true))}
          </ul>
        )}
      </div>
      <MyCarDialog open={picked !== null} onClose={() => setPicked(null)} makeId={picked} />
    </section>
  );
}

export function HomePage() {
  const { vehicle, setVehicle } = useVehicle();
  const { navigate } = useRouter();
  const { return_window_days } = useConfig();
  const returnDays = return_window_days ?? 7;
  const home = useQuery<Home>("/api/home", { vehicle: vehicle?.variant.id });
  const wish = useWishlist();
  const data = home.data;
  const lead = data?.popular[0];
  const short = vehicle ? `${vehicle.variant.make} ${vehicle.variant.model} ${vehicle.variant.name}` : "";
  const scope = vehicle ? `&vehicle=${vehicle.variant.id}` : "";
  // Sections below the hero fade up as they scroll into view (styles/motion.css).
  const page = useReveal<HTMLDivElement>();
  const [partNo, setPartNo] = useState("");

  return (
    <div className="reveal-root" ref={page}>
      <section className="hx" aria-labelledby="hero-title">
        <div className="container hx__inner">
          <div className="hx__copy">
            {vehicle
              ? <p className="hx__eyebrow"><LuCarFront aria-hidden="true" />{vehicle.variant.make} {vehicle.variant.model} · {vehicle.year}</p>
              : <p className="hx__eyebrow">India’s car-parts marketplace</p>}
            {vehicle ? (
              <>
                <h1 id="hero-title">Parts for your {vehicle.variant.model}.</h1>
                <p className="hx__lede">Checked against the <strong>{short}</strong> ({vehicle.year}, {vehicle.variant.fuel_label.toLowerCase()} {vehicle.variant.transmission_label}).</p>
              </>
            ) : (
              <>
                <h1 id="hero-title">Car parts that fit. <span>Exactly.</span></h1>
                <p className="hx__lede">Tell us your car once. Every part then says plainly whether it fits your variant — or search straight by part number.</p>
              </>
            )}
            <div className="hx__finder">
              <h2 className="hx__ftitle"><LuCarFront aria-hidden="true" />{vehicle ? "Change your car" : "Find parts for your car"}</h2>
              <VehicleSelector
                key={vehicle ? `${vehicle.variant.id}-${vehicle.year}` : "none"}
                layout="stack"
                initial={vehicle}
                onSelect={(v) => { setVehicle(v); navigate(`/search?vehicle=${v.variant.id}`); }}
                submitLabel="Show parts that fit"
              />
              <div className="hx__or" aria-hidden="true"><span>or</span></div>
              <form className="hx__pn" role="search" aria-label="Look up a part number" onSubmit={(e) => { e.preventDefault(); const q = partNo.trim(); if (q) navigate(`/search?q=${encodeURIComponent(q)}${scope}`); }}>
                <input className="input" value={partNo} onChange={(e) => setPartNo(e.target.value)} placeholder="Enter a part number" aria-label="Part number" autoComplete="off" spellCheck={false} />
                <Button type="submit" variant="secondary" icon={LuHash}>Look up</Button>
              </form>
            </div>
          </div>
          <div className="hx__media">
            <HeroVideo />
            <span className="hx__chip"><LuCircleCheck aria-hidden="true" />Every part checked against your exact variant</span>
            {lead && <HeroPick product={lead} />}
          </div>
        </div>
      </section>

      <div className="container">
        <ul className="trust trust--icons reveal" aria-label="Why buy here">
          <li><span className="trust__icon" aria-hidden="true"><LuBadgeCheck /></span><div><strong>Verified sellers</strong><span>GSTIN and bank checked</span></div></li>
          <li><span className="trust__icon" aria-hidden="true"><LuReceiptIndianRupee /></span><div><strong>GST invoice</strong><span>On every order</span></div></li>
          <li><span className="trust__icon" aria-hidden="true"><LuRotateCcw /></span><div><strong>{returnDays > 0 ? `${returnDays}-day wrong-fit returns` : "Wrong-fit returns"}</strong><span>If it doesn’t fit, send it back</span></div></li>
          <li><span className="trust__icon" aria-hidden="true"><LuCreditCard /></span><div><strong>Secure online payment</strong><span>UPI, cards and net banking</span></div></li>
        </ul>
      </div>

      <BrandStrip />

      <section className="container section reveal" aria-labelledby="finder-h">
        <div className="section__head">
          <div>
            <h2 id="finder-h">Find the part on your car</h2>
            <p className="section__sub">Tap a system on the car to open its part sheet: every part numbered on a drawing, with the listings beside it.</p>
          </div>
          <Link to="/parts" className="section__more">All part sheets <LuArrowRight aria-hidden="true" /></Link>
        </div>
        <CarFinder />
      </section>

      <section className="container section home-cats" aria-labelledby="cats">
        <div className="section__head reveal">
          <h2 id="cats">{vehicle ? `${vehicle.variant.model} parts by category` : "Shop by category"}</h2>
        </div>
        <div className="cat-grid">
          {(data?.categories ?? []).map((c, i) => (
            <div key={c.id} className="cat-tile reveal" style={{ "--i": i % 6 }}>
              <Link to={`/search?category=${c.slug}${scope}`} className="cat-tile__main">
                <span className="cat-tile__art"><FadeImg src={c.image ?? CATEGORY_ART[c.slug] ?? FALLBACK_ART} alt="" width={320} height={240} loading="lazy" /></span>
                <span>
                  <span className="cat-tile__name">{c.name}</span>
                  {c.total_count > 0 && <span className="cat-tile__count">{c.total_count} {c.total_count === 1 ? "part" : "parts"}</span>}
                </span>
              </Link>
              {c.children.length > 0 && (
                <div className="cat-tile__links">
                  {c.children.slice(0, 3).map((child) => (
                    <Link key={child.id} to={`/search?category=${child.slug}${scope}`}>{child.name}</Link>
                  ))}
                </div>
              )}
            </div>
          ))}
          {!data && Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="cat-tile" aria-hidden="true">
              <Skeleton height="auto" style={{ aspectRatio: "4 / 3", borderRadius: "var(--r)" }} />
              <div className="skel-text"><Skeleton height={15} width={`${[70, 55, 80, 62, 74][i % 5]}%`} /><Skeleton height={10} width="35%" /></div>
            </div>
          ))}
        </div>
      </section>

      <section className="container section reveal" aria-labelledby="popular">
        <div className="section__head">
          <h2 id="popular">{vehicle ? `Popular for your ${vehicle.variant.model}` : "Popular right now"}</h2>
          <Link to={`/search${vehicle ? `?vehicle=${vehicle.variant.id}` : ""}`} className="section__more">See all parts <LuArrowRight aria-hidden="true" /></Link>
        </div>
        <ProductGrid products={data?.popular} loading={home.loading} wishlist={wish.ids} onWish={wish.toggle} />
      </section>

      <section className="container section reveal" aria-labelledby="story">
        <div className="story">
          <div className="story__copy">
            <h2 id="story">Every listing reads like the box it ships in.</h2>
            <p>Part number, the exact variants it fits, warranty and seller, set out the same way on every part. Hold it up against the old one in your hand.</p>
            <ol className="story__points">
              <li><b>01</b><span>Search by part name, or type the number printed on the old part.</span></li>
              <li><b>02</b><span>Choose your car once. Every result says whether it fits.</span></li>
              <li><b>03</b><span>{returnDays > 0 ? `Wrong fit after all? Send it back within ${returnDays} ${returnDays === 1 ? "day" : "days"}.` : "Wrong fit after all? Ask the seller about a return."}</span></li>
            </ol>
          </div>
          {lead ? <ProofLabel product={lead} /> : <div className="card skel-card" style={{ minHeight: 460 }} aria-hidden="true"><Skeleton height={10} width={110} /><Skeleton height={28} width="75%" /><Skeleton height={12} /><Skeleton height={12} width="85%" /><div style={{ flex: 1 }} /><Skeleton height={56} /><Skeleton height={12} width="60%" /></div>}
        </div>
      </section>

      {!data && (
        <section className="container section" aria-hidden="true">
          <div className="section__head"><Skeleton height={28} width={300} /></div>
          <div className="brand-rows">
            {[0, 1].map((r) => (
              <div key={r} className="skel-text">
                <Skeleton height={14} width={180} /><Skeleton height={11} width={260} />
                <div className="chips">{[70, 90, 64, 82, 58, 76].map((x, i) => <Skeleton key={i} height={34} width={x} style={{ borderRadius: 999 }} />)}</div>
              </div>
            ))}
          </div>
        </section>
      )}
      {data && data.brands.length > 0 && (
        <section className="container section reveal" aria-labelledby="brands">
          <div className="section__head"><h2 id="brands">Genuine and branded parts</h2></div>
          <div className="brand-rows">
            <div>
              <div className="brand-rows__title">Vehicle-maker genuine</div>
              <div className="brand-rows__sub">Original parts from the brands that built your car.</div>
              <div className="chips">{data.brands.filter((b) => b.is_oem).map((b) => <Link key={b.slug} className="chip chip--link" to={`/search?brand=${b.slug}`}>{b.name}</Link>)}</div>
            </div>
            <div>
              <div className="brand-rows__title">Trusted aftermarket</div>
              <div className="brand-rows__sub">Established part makers, matched to the same variants.</div>
              <div className="chips">{data.brands.filter((b) => !b.is_oem).map((b) => <Link key={b.slug} className="chip chip--link" to={`/search?brand=${b.slug}`}>{b.name}</Link>)}</div>
            </div>
          </div>
        </section>
      )}

      <section className="sell-band" aria-labelledby="sell">
        <div className="container sell-band__inner reveal">
          <div>
            <h2 id="sell">Sell parts to car owners and garages across India.</h2>
            <p>List once with exact fitment, get orders from buyers who already know it fits, and get paid after delivery.</p>
            <Button to="/sell" variant="sticker" size="lg" iconRight={LuArrowRight}>Start selling</Button>
          </div>
          <img className="sell-band__art" src={sellArt} srcSet={`${sellArtSmall} 760w, ${sellArt} 1376w`} sizes="(max-width: 1024px) 92vw, 640px" alt="" width={1376} height={729} loading="lazy" decoding="async" />
        </div>
      </section>
    </div>
  );
}
