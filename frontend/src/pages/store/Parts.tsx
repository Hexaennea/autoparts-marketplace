// Part sheets. /parts is the car with a pin for every system; /parts/:slug is one system's sheet:
// a numbered drawing of every part type (shown as realistic photos) with the listings
// for each number beside it, ready to tick and add to the cart.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { LuArrowLeft, LuArrowRight, LuCar, LuChevronDown, LuChevronRight, LuLayoutGrid, LuLightbulb, LuShoppingCart } from "react-icons/lu";
import { rupees } from "../../lib/format";
import { PART_SHEETS, glyphOf, sheetLink, sheetOf, sheetOfPart } from "../../lib/partsheets";
import { useQuery } from "../../lib/query";
import { Link, useSearchParams } from "../../lib/router";
import type { Category, ProductCard, Variant } from "../../lib/types";
import { useCart, useToast, useVehicle } from "../../state/app";
import { CarPhotoMap } from "../../ui/carphoto";
import { FitStamp, Price } from "../../ui/commerce";
import { Badge, Button, ErrorState, NoData, Skeleton } from "../../ui/core";
import { FadeImg, prefersReducedMotion } from "../../ui/motion";
import { PartArt, PartArtDefs, PartThumb } from "../../ui/partart";
import { CarFinder } from "../../ui/partsheet";
import { MyCarDialog } from "../../ui/vehicle";
import { NotFound } from "./NotFound";

/** `image`: the part type's picture an admin uploaded; shown instead of the drawing. */
interface SheetPart { id: number; slug: string; name: string; image?: string | null; total: number; fitting: number; items: ProductCard[] }
interface SheetData {
  category: { id: number; name: string; slug: string; image: string | null };
  vehicle: Variant | null;
  parts: SheetPart[];
}
const two = (n: number) => String(n).padStart(2, "0");

function useMedia(query: string): boolean {
  const [hit, setHit] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const on = () => setHit(list.matches);
    on();
    list.addEventListener("change", on);
    return () => list.removeEventListener("change", on);
  }, [query]);
  return hit;
}

/* ---------- /parts ---------- */

export function PartsHubPage() {
  const cats = useQuery<Category[]>("/api/categories");
  const groups = useMemo(() => new Map((cats.data ?? []).map((c) => [c.slug, c])), [cats.data]);
  return (
    <div className="container page">
      <nav className="crumbs" aria-label="Breadcrumb"><Link to="/">Home</Link><LuChevronRight aria-hidden="true" /><span>Find by car</span></nav>
      <header className="ps-hub">
        <h1>Find the part on your car</h1>
        <p>Pick a system on the car to open its part sheet: a numbered drawing of every part, with the listings that fit your car beside it.</p>
      </header>
      <CarFinder />
      <section className="section" aria-labelledby="all-sheets">
        <div className="section__head"><h2 id="all-sheets">All part sheets</h2></div>
        <div className="sheet-grid">
          {PART_SHEETS.map((s, i) => {
            const group = groups.get(s.slug);
            if (cats.data && !group) return null;
            return (
              <Link key={s.slug} to={sheetLink(s.slug)} className="sheet-card">
                <span className="sheet-card__num" translate="no">{two(i + 1)}</span>
                <span className="sheet-card__art" aria-hidden="true">
                  {Object.values(s.parts).slice(0, 3).map((name) => <PartThumb key={name} name={name} size={58} />)}
                </span>
                <span className="sheet-card__name">{group ? group.name : <Skeleton width={110} height={14} />}</span>
                {group && <span className="sheet-card__count">{group.children.length} part types</span>}
                <LuArrowRight aria-hidden="true" className="sheet-card__go" />
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/* ---------- the numbered drawing ---------- */

const CELL_W = 236, CELL_H = 222, PAD = 16;

function Stage({ parts, selected, cols, onSelect }: { parts: SheetPart[]; selected: string | undefined; cols: number; onSelect: (slug: string) => void }) {
  const rows = Math.ceil(parts.length / cols);
  const width = cols * CELL_W + PAD * 2, height = rows * CELL_H + PAD * 2;
  const key = (slug: string) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(slug); } };
  return (
    <svg className="ps-stage__svg" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Numbered parts">
      {Array.from({ length: rows }, (_, row) => <path key={row} className="ps-axis" d={`M${PAD + 10},${PAD + row * CELL_H + CELL_H / 2 + 6}H${width - PAD - 10}`} />)}
      {parts.map((part, i) => {
        const row = Math.floor(i / cols), col = i - row * cols;
        const inRow = row === rows - 1 ? parts.length - row * cols : cols;
        const cx = PAD + ((cols - inRow) * CELL_W) / 2 + col * CELL_W + CELL_W / 2, cy = PAD + row * CELL_H + CELL_H / 2;
        const on = part.slug === selected;
        return (
          <g key={part.slug} className={`ps-cell${on ? " is-on" : ""}`} role="button" tabIndex={0} aria-pressed={on} aria-label={part.name} data-part={part.slug}
            onClick={() => onSelect(part.slug)} onKeyDown={key(part.slug)}>
            <rect className="ps-cell__frame" x={cx - CELL_W / 2 + 4} y={cy - CELL_H / 2 + 4} width={CELL_W - 8} height={CELL_H - 8} rx={16} />
            {!part.image && <ellipse className="pa-ground" cx={cx} cy={cy + 88} rx={68} ry={8} fill="url(#pa-shadow)" />}
            <g className={part.image ? "ps-cell__art has-photo" : "ps-cell__art"} transform={`translate(${cx},${cy + 6}) scale(1.5)`}><PartArt name={glyphOf(part.slug)} /></g>
            {part.image && (
              // The uploaded photo fills the cell; the drawing stays as the fallback for part types without one.
              <g className="ps-cell__photo">
                <clipPath id={`ps-clip-${part.slug}`}><rect x={cx - CELL_W / 2 + 4} y={cy - CELL_H / 2 + 4} width={CELL_W - 8} height={CELL_H - 8} rx={16} /></clipPath>
                <image href={part.image} x={cx - CELL_W / 2 + 4} y={cy - CELL_H / 2 + 4} width={CELL_W - 8} height={CELL_H - 8} preserveAspectRatio="xMidYMid slice" clipPath={`url(#ps-clip-${part.slug})`} />
                <rect className="ps-cell__ring" x={cx - CELL_W / 2 + 4} y={cy - CELL_H / 2 + 4} width={CELL_W - 8} height={CELL_H - 8} rx={16} />
              </g>
            )}
            <path className="ps-cell__lead" d={`M${cx - 80},${cy - 72}L${cx - 62},${cy - 56}`} />
            <circle className="ps-cell__disc" cx={cx - 90} cy={cy - 82} r={15} />
            <text className="ps-cell__num" x={cx - 90} y={cy - 77}>{i + 1}</text>
          </g>
        );
      })}
    </svg>
  );
}

/* ---------- one numbered entry in the list ---------- */

function Listing({ item, checked, onToggle }: { item: ProductCard; checked: boolean; onToggle: () => void }) {
  const to = `/p/${item.id}/${item.slug}`;
  return (
    <li className={`ps-row${checked ? " is-picked" : ""}`}>
      <input type="checkbox" className="ps-row__tick" checked={checked} disabled={!item.in_stock} onChange={onToggle} aria-label={item.title} />
      <span className="ps-row__img">
        {item.image ? <FadeImg src={item.image} alt="" width={56} height={56} loading="lazy" /> : <PartThumb name={glyphOf(item.category_slug)} size={48} />}
      </span>
      <div className="ps-row__main">
        <Link to={to} className="ps-row__title">{item.title}</Link>
        <span className="ps-row__meta">{item.brand} · <span className="pn" translate="no">{item.part_number}</span></span>
        {(item.fits !== null || item.is_universal) && <FitStamp fits={item.fits} universal={item.is_universal} />}
      </div>
      <div className="ps-row__price">
        <Price price={item.price_paise} mrp={item.mrp_paise} trade={item.trade_price_paise} />
        {!item.in_stock && <Badge kind="bad">Out of stock</Badge>}
      </div>
    </li>
  );
}

function Item({ part, number, open, withCar, picked, onOpen, onToggle }: {
  part: SheetPart; number: number; open: boolean; withCar: boolean; picked: Record<number, ProductCard>; onOpen: () => void; onToggle: (item: ProductCard) => void;
}) {
  const ticked = part.items.filter((item) => picked[item.id]).length;
  return (
    <li className={`ps-item${open ? " is-open" : ""}`} data-item={part.slug}>
      <button type="button" className="ps-item__head" aria-expanded={open} onClick={onOpen}>
        <span className="ps-item__num" translate="no">{number}</span>
        <span className="ps-item__thumb">
          <PartThumb name={glyphOf(part.slug)} size={44} />
          {part.image && <img className="ps-item__photo" src={part.image} alt="" width={44} height={44} loading="lazy" />}
        </span>
        <span className="ps-item__text">
          <span className="ps-item__name">{part.name}</span>
          <span className="ps-item__meta">
            {part.total === 0 ? "No parts listed yet" : withCar ? `${part.fitting} fit your car` : `${part.total} listed`}
          </span>
        </span>
        {ticked > 0 && <span className="ps-item__ticked" translate="no">{ticked}</span>}
        <LuChevronDown aria-hidden="true" className="ps-item__chev" />
      </button>
      {open && (
        <div className="ps-item__body">
          {part.items.length > 0 && (
            <ul className="ps-rows">
              {part.items.map((item) => <Listing key={item.id} item={item} checked={Boolean(picked[item.id])} onToggle={() => onToggle(item)} />)}
            </ul>
          )}
          {part.items.length === 0 && (
            <p className="ps-item__none">{part.total === 0 ? "No seller has listed this part yet." : "Nothing listed for your car yet."}</p>
          )}
          {part.total > 0 && (
            <Link to={`/search?category=${part.slug}`} className="ps-item__all">See everything in this category<LuArrowRight aria-hidden="true" /></Link>
          )}
        </div>
      )}
    </li>
  );
}

/* ---------- /parts/:slug ---------- */

export function PartSheetPage({ slug }: { slug: string }) {
  const { vehicle } = useVehicle();
  const [params] = useSearchParams();
  const cart = useCart();
  const toast = useToast();
  const sheet = sheetOf(slug);
  const index = PART_SHEETS.findIndex((s) => s.slug === slug);
  const query = useQuery<SheetData>(`/api/part-sheets/${slug}`, vehicle ? { vehicle: vehicle.variant.id } : undefined);
  const cats = useQuery<Category[]>("/api/categories");
  const [selected, setSelected] = useState<string | null>(params.get("part"));
  const [picked, setPicked] = useState<Record<number, ProductCard>>({});
  const [busy, setBusy] = useState(false);
  const [carOpen, setCarOpen] = useState(false);
  const narrow = useMedia("(max-width: 720px)");
  const list = useRef<HTMLOListElement>(null);

  const variantId = vehicle?.variant.id;
  // The listings change with the car, so ticks made for another car no longer apply.
  useEffect(() => { setPicked({}); }, [variantId]);

  const parts = query.data?.parts ?? [];
  const current = parts.find((p) => p.slug === selected) ?? parts[0];
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of cats.data ?? []) { map.set(group.slug, group.name); for (const child of group.children) map.set(child.slug, child.name); }
    return map;
  }, [cats.data]);

  if (query.error?.status === 404) return <NotFound />;
  if (query.error) return <div className="container"><ErrorState message={query.error.message} onRetry={query.reload} /></div>;

  const choose = (partSlug: string, reveal: boolean) => {
    setSelected(partSlug);
    if (!reveal) return;
    requestAnimationFrame(() => {
      const box = list.current, row = box?.querySelector<HTMLElement>(`[data-item="${partSlug}"]`);
      if (!box || !row) return;
      const behavior = prefersReducedMotion() ? "auto" : "smooth";
      // Beside the drawing the list scrolls inside its own card; stacked under it, the page scrolls.
      if (box.scrollHeight > box.clientHeight + 1) box.scrollTo({ top: row.offsetTop, behavior });
      else row.scrollIntoView({ block: "nearest", behavior });
    });
  };
  const toggle = (item: ProductCard) => setPicked((prev) => {
    const next = { ...prev };
    if (next[item.id]) delete next[item.id]; else next[item.id] = item;
    return next;
  });
  const chosen = Object.values(picked);
  const total = chosen.reduce((sum, item) => sum + item.price_paise, 0);
  const addAll = async () => {
    setBusy(true);
    let done = 0;
    for (const item of chosen) if (await cart.add(item.id, 1)) done++;
    setBusy(false);
    if (!done) return;
    toast(done === 1 ? "1 part added to your cart." : `${done} parts added to your cart.`);
    setPicked({});
  };

  const name = query.data?.category.name;
  const count = PART_SHEETS.length;
  const before = index >= 0 ? PART_SHEETS[(index - 1 + count) % count]! : null;
  const after = index >= 0 ? PART_SHEETS[(index + 1) % count]! : null;
  // Fewer columns means bigger pictures: three across up to nine parts, then four, then five.
  const cols = narrow ? (parts.length <= 4 ? 2 : 3) : parts.length <= 9 ? 3 : parts.length <= 16 ? 4 : 5;

  return (
    <div className="container page ps is-real">
      <PartArtDefs />
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link><LuChevronRight aria-hidden="true" /><Link to="/parts">Find by car</Link><LuChevronRight aria-hidden="true" /><span>{name}</span>
      </nav>

      <header className="ps-head">
        <div className="ps-head__text">
          <p className="ps-head__eyebrow">Part sheet{index >= 0 && <span translate="no"> {two(index + 1)} / {count}</span>}</p>
          <h1>{name ?? <Skeleton width={240} height={32} />}</h1>
          {sheet && <p className="ps-head__about">{sheet.about}</p>}
        </div>
        {sheet && (
          <div className="ps-head__car">
            <CarPhotoMap active={slug} label="Where this system sits on the car" />
          </div>
        )}
      </header>

      <div className="ps-bar">
        {vehicle ? (
          <div className="ps-fit ps-fit--set">
            <LuCar aria-hidden="true" />
            <span className="ps-fit__text">
              <span className="small muted">Showing parts that fit</span>
              <strong>{vehicle.variant.make} {vehicle.variant.model} {vehicle.variant.name} · {vehicle.year}</strong>
            </span>
            <Button size="sm" variant="ghost" onClick={() => setCarOpen(true)}>Change</Button>
          </div>
        ) : (
          <div className="ps-fit">
            <LuCar aria-hidden="true" />
            <span className="ps-fit__text small">Add your car to see only the parts that fit.</span>
            <Button size="sm" onClick={() => setCarOpen(true)}>Add my car</Button>
          </div>
        )}
      </div>

      <div className="ps-grid">
        <section className="ps-stage" aria-label="Numbered drawing">
          <div className="ps-stage__sheet">
            {!query.data && <Skeleton height={narrow ? 380 : 460} />}
            {query.data && parts.length === 0 && <NoData />}
            {parts.length > 0 && <Stage parts={parts} selected={current?.slug} cols={cols} onSelect={(part) => choose(part, true)} />}
          </div>
          <footer className="ps-stage__foot">
            <span translate="no">PARTZIT</span>
            <span>{name}</span>
            <span>{parts.length} part types</span>
            <span>Not to scale</span>
          </footer>
        </section>

        <section className="ps-side" aria-label="Parts on this sheet">
          <header className="ps-side__head">
            <h2>Parts on this sheet</h2>
            <span className="small muted">Tap a number to see its parts</span>
          </header>
          <ol className="ps-list" ref={list}>
            {!query.data && [0, 1, 2, 3, 4, 5].map((i) => <li key={i} className="ps-item"><div className="ps-item__head"><Skeleton width={28} height={28} /><Skeleton height={14} width={`${[60, 45, 70, 52, 64, 40][i]}%`} /></div></li>)}
            {parts.map((part, i) => (
              <Item key={part.slug} part={part} number={i + 1} open={part.slug === current?.slug} withCar={Boolean(vehicle)} picked={picked}
                onOpen={() => choose(part.slug, false)} onToggle={toggle} />
            ))}
          </ol>
          <div className="ps-sum">
            <div className="ps-sum__text">
              <span className="small muted">{chosen.length === 0 ? "Tick the parts you need" : chosen.length === 1 ? "1 part selected" : `${chosen.length} parts selected`}</span>
              <strong className="ps-sum__total">{rupees(total)}</strong>
            </div>
            <Button variant="primary" icon={LuShoppingCart} disabled={chosen.length === 0} busy={busy} onClick={() => void addAll()}>Add to cart</Button>
          </div>
        </section>
      </div>

      {sheet && (
        <aside className="ps-tip" aria-labelledby="tip-h">
          <span className="ps-tip__icon"><LuLightbulb aria-hidden="true" /></span>
          <div className="ps-tip__text">
            <h2 id="tip-h">Good to know</h2>
            <p>{sheet.tip}</p>
          </div>
          <div className="ps-tip__parts">
            {sheet.tipParts.map((part) => {
              const here = parts.some((p) => p.slug === part);
              const label = names.get(part);
              if (!label) return null;
              const inner = <><PartThumb name={glyphOf(part)} size={30} /><span>{label}</span></>;
              if (here) return <button key={part} type="button" className="ps-chip" onClick={() => choose(part, true)}>{inner}</button>;
              const other = sheetOfPart(part);
              return other ? <Link key={part} to={sheetLink(other.slug, part)} className="ps-chip">{inner}<LuArrowRight aria-hidden="true" /></Link> : null;
            })}
          </div>
        </aside>
      )}

      <nav className="ps-nav" aria-label="Other part sheets">
        {before && <Link to={sheetLink(before.slug)} className="ps-nav__link"><LuArrowLeft aria-hidden="true" /><span><span className="small muted">Previous sheet</span><strong>{names.get(before.slug)}</strong></span></Link>}
        <Link to="/parts" className="ps-nav__all"><LuLayoutGrid aria-hidden="true" />All part sheets</Link>
        {after && <Link to={sheetLink(after.slug)} className="ps-nav__link ps-nav__link--next"><span><span className="small muted">Next sheet</span><strong>{names.get(after.slug)}</strong></span><LuArrowRight aria-hidden="true" /></Link>}
      </nav>

      <MyCarDialog open={carOpen} onClose={() => setCarOpen(false)} />
    </div>
  );
}
