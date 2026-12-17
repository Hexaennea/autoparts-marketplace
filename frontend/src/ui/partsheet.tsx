// "Find the part on your car": the car with a numbered pin for every system (home page and /parts),
// and the two small links into the part sheets from a product page and from search results.
import { useEffect, useMemo, useRef, useState } from "react";
import { LuArrowRight } from "react-icons/lu";
import { PART_SHEETS, glyphOf, sheetFor, sheetLink, sheetNumber, sheetOf, sheetOfPart } from "../lib/partsheets";
import { useQuery } from "../lib/query";
import { Link } from "../lib/router";
import type { Category } from "../lib/types";
import { CarMap } from "./carmap";
import { CarPhotoMap, photoSpotX } from "./carphoto";
import { Button, Skeleton } from "./core";
import { prefersReducedMotion } from "./motion";
import { PartArtDefs, PartThumb } from "./partart";

const two = (n: number) => String(n).padStart(2, "0");

export function CarFinder() {
  const cats = useQuery<Category[]>("/api/categories");
  const [active, setActive] = useState(PART_SHEETS[0]!.slug);
  const scroller = useRef<HTMLDivElement>(null);
  // Picking a part blurs the rest of the car; a tap anywhere outside the car and the system
  // buttons (or Escape) clears the blur. The panel keeps showing the last part.
  const [focus, setFocus] = useState(false);
  const finder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest(".carphoto, .finder__chip")) return;
      setFocus(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setFocus(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [focus]);
  const groups = useMemo(() => new Map((cats.data ?? []).map((c) => [c.slug, c])), [cats.data]);
  // The store's own group names; the built-in name stands in for a group the store doesn't have.
  const names = useMemo(() => ({ ...Object.fromEntries(PART_SHEETS.map((s) => [s.slug, s.name])), ...Object.fromEntries((cats.data ?? []).map((c) => [c.slug, c.name])) }), [cats.data]);
  const sheet = sheetOf(active)!;
  const group = groups.get(active);
  const kids = group?.children ?? [];
  const shown = kids.slice(0, 6);

  // On a phone the car is wider than the screen; bring the chosen pin into the middle.
  const pick = (slug: string, centre: boolean) => {
    setActive(slug);
    setFocus(true);
    const box = scroller.current, x = photoSpotX(slug);
    if (!centre || !box || x === null || box.scrollWidth <= box.clientWidth) return;
    box.scrollTo({ left: x * box.scrollWidth - box.clientWidth / 2, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  return (
    <div className="finder" ref={finder}>
      <PartArtDefs />
      <div className="finder__map">
        <div className="finder__scroll" ref={scroller}>
          <CarPhotoMap active={active} focus={focus} names={names} onPick={(slug) => pick(slug, false)} label="Car with a number for each system" />
        </div>
        <p className="finder__hint">Tap a number on the car, or pick a system below.</p>
      </div>

      <aside className="finder__panel" aria-live="polite">
        <div className="finder__top">
          <span className="finder__num" translate="no">{two(sheetNumber(active))}</span>
          <div>
            <p className="finder__eyebrow">Part sheet</p>
            <h3 className="finder__name">{cats.data ? names[active] : <Skeleton width={150} height={20} />}</h3>
          </div>
        </div>
        <p className="finder__about">{sheet.about}</p>
        <ul className="finder__parts" key={active}>
          {!cats.data && [0, 1, 2, 3].map((i) => <li key={i}><Skeleton height={40} /></li>)}
          {cats.data && !group && <li className="finder__none small muted">No part types in this system yet.</li>}
          {shown.map((k) => (
            <li key={k.id}>
              <Link to={sheetLink(active, k.slug)}><PartThumb name={glyphOf(k.slug)} size={34} /><span>{k.name}</span></Link>
            </li>
          ))}
        </ul>
        {kids.length > shown.length && <p className="finder__more">and {kids.length - shown.length} more part types</p>}
        <div className="finder__actions">
          <Button to={sheetLink(active)} variant="primary" iconRight={LuArrowRight}>View part sheet</Button>
          <Link to={`/search?category=${active}`} className="finder__shop">Shop this system</Link>
        </div>
      </aside>

      <div className="finder__rail" role="group" aria-label="All systems">
        {PART_SHEETS.map((s) => (
          <button key={s.slug} type="button" className={`finder__chip${s.slug === active ? " is-on" : ""}`} aria-pressed={s.slug === active} data-chip={s.slug} onClick={() => pick(s.slug, true)}>
            <span className="finder__chip-num" translate="no">{sheetNumber(s.slug)}</span>
            {cats.data ? names[s.slug] : <Skeleton width={72} height={10} />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Product page: where this part sits on the car, with a link to its part sheet. */
export function WhereItSits({ slug, name }: { slug: string; name: string }) {
  const cats = useQuery<Category[]>("/api/categories");
  const sheet = sheetOfPart(slug);
  if (!sheet) return null;
  const group = cats.data?.find((c) => c.slug === sheet.slug);
  return (
    <section className="pdp-section" aria-labelledby="where-h">
      <h2 id="where-h">Where it sits</h2>
      <div className="whereis">
        <PartArtDefs />
        <div className="whereis__car"><CarMap locator active={sheet.slug} label="Where this part sits on the car" /></div>
        <div className="whereis__part is-real"><PartThumb name={glyphOf(slug)} size={92} /></div>
        <div className="whereis__text">
          <p className="whereis__group">{group?.name}</p>
          <p className="whereis__name">{name}</p>
          <p className="small muted">See every part around it on the part sheet, and what to change together.</p>
          <Button to={sheetLink(sheet.slug, slug)} size="sm" iconRight={LuArrowRight}>Open the part sheet</Button>
        </div>
      </div>
    </section>
  );
}

/** Search results: a one-line way into the part sheet of the category being browsed. */
export function SheetBanner({ slug }: { slug: string | null }) {
  const found = sheetFor(slug);
  if (!found) return null;
  const art = found.part ? glyphOf(found.part) : Object.values(found.sheet.parts)[0]!;
  return (
    <Link to={sheetLink(found.sheet.slug, found.part)} className="sheet-banner">
      <PartArtDefs />
      <PartThumb name={art} size={46} />
      <span className="sheet-banner__text">
        <strong>Not sure which part you need?</strong>
        <span className="small muted">See it on the car, numbered, with what to change together.</span>
      </span>
      <span className="sheet-banner__go">Open the part sheet<LuArrowRight aria-hidden="true" /></span>
    </Link>
  );
}
