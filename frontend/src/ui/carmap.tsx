// The see-through car used to pick a system: a side view with the main systems drawn inside it and
// a numbered pin for each part sheet. The same drawing, without pins, shows where a system sits on
// the part sheet and the product page.
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { PART_SHEETS, sheetOf } from "../lib/partsheets";

const coil = (x0: number, y0: number, x1: number, y1: number, turns: number, amp: number): string => {
  const nx = -(y1 - y0), ny = x1 - x0, len = Math.hypot(nx, ny) || 1;
  let d = `M${x0},${y0}`;
  for (let i = 1; i <= turns; i++) {
    const k = i / (turns + 1), side = i % 2 ? 1 : -1;
    d += `L${(x0 + (x1 - x0) * k + (nx / len) * amp * side).toFixed(1)},${(y0 + (y1 - y0) * k + (ny / len) * amp * side).toFixed(1)}`;
  }
  return `${d}L${x1},${y1}`;
};

const seat = (x: number): ReactNode => (
  <>
    <rect x={x + 3} y={216} width={18} height={17} rx={6} />
    <path d={`M${x},238 q-11,42 3,80 h20 q-10,-40 -3,-80 z`} />
    <path d={`M${x + 1},318 h64 q9,0 9,9 v7 h-74 z`} />
  </>
);
const wheel = (cx: number): ReactNode => (
  <>
    <circle cx={cx} cy={360} r={58} />
    <circle cx={cx} cy={360} r={43} />
    <path d={[0, 72, 144, 216, 288].map((a) => { const r = (a - 90) * Math.PI / 180; return `M${(cx + 12 * Math.cos(r)).toFixed(1)},${(360 + 12 * Math.sin(r)).toFixed(1)}L${(cx + 42 * Math.cos(r)).toFixed(1)},${(360 + 42 * Math.sin(r)).toFixed(1)}`; }).join("")} />
  </>
);
const brake = (cx: number): ReactNode => (
  <>
    <circle cx={cx} cy={360} r={29} />
    <circle cx={cx} cy={360} r={11} />
    <path d={`M${cx + 15},${335} a29,29 0 0 1 13,21 l-9,2 a20,20 0 0 0 -9,-15 z`} />
  </>
);

/** What is drawn inside the car for each system, keyed by part sheet slug. */
const SYSTEMS: Record<string, ReactNode> = {
  "exhaust-emission": (
    <>
      <path d="M258,322 C300,326 312,384 340,384 H838" />
      <rect x="400" y="376" width="64" height="16" rx="8" />
      <rect x="838" y="372" width="84" height="23" rx="11" />
      <path d="M922,384 H950" />
    </>
  ),
  "ev-hybrid": (
    <>
      <rect x="432" y="345" width="296" height="10" rx="3" />
      <path d="M462,345 v10 M492,345 v10 M522,345 v10 M552,345 v10 M582,345 v10 M612,345 v10 M642,345 v10 M672,345 v10 M702,345 v10" />
      <circle cx="874" cy="248" r="8" />
      <path d="M876,243 l-5,6 h5 l-3,6" />
    </>
  ),
  "fuel-system": (
    <>
      <rect x="652" y="318" width="92" height="24" rx="10" />
      <path d="M744,326 C800,318 838,300 862,262" />
      <path className="car-dash" d="M652,334 H306 C284,334 272,322 262,312" />
    </>
  ),
  "electricals": (
    <>
      <rect x="292" y="254" width="40" height="26" rx="3" />
      <path d="M300,254 v-5 h7 v5 M317,254 v-5 h7 v5" />
      <path className="car-dash" d="M332,268 C400,306 520,312 700,306 S900,292 920,276" />
    </>
  ),
  "cooling": (
    <>
      <rect x="104" y="284" width="13" height="56" rx="2" />
      <path d="M104,294 h13 M104,304 h13 M104,314 h13 M104,324 h13 M104,334 h13" />
      <ellipse cx="128" cy="312" rx="5" ry="22" />
      <path d="M117,290 C134,280 144,276 158,274" />
    </>
  ),
  "engine": (
    <>
      <rect x="150" y="280" width="108" height="54" rx="6" />
      <rect x="158" y="266" width="84" height="15" rx="4" />
      <path d="M176,266 v-5 M194,266 v-5 M212,266 v-5 M230,266 v-5" />
      <circle cx="168" cy="316" r="10" /><circle cx="190" cy="298" r="6" /><circle cx="168" cy="293" r="5" />
      <path d="M158,316 L163,292 M172,289 L190,292 M195,301 L177,321" />
    </>
  ),
  "oils-fluids": (
    <>
      <path d="M166,334 h76 l-8,13 h-60 z" />
      <path d="M204,353 q-8,11 0,15 q8,-4 0,-15 z" />
    </>
  ),
  "filters": (
    <>
      <rect x="222" y="254" width="54" height="18" rx="4" />
      <path d="M231,254 v18 M240,254 v18 M249,254 v18 M258,254 v18 M267,254 v18" />
      <path d="M222,264 C212,266 206,268 200,270" />
    </>
  ),
  "clutch-transmission": (
    <>
      <path d="M258,290 h24 l44,10 v28 l-44,10 h-24 z" />
      <path d="M300,338 L240,358" />
      <path d="M318,300 C380,298 430,300 452,298 v-12" />
      <circle cx="452" cy="282" r="5" />
    </>
  ),
  "ac-heating": (
    <>
      <rect x="366" y="266" width="42" height="40" rx="6" />
      <circle cx="387" cy="288" r="10" />
      <path d="M387,278 v20 M377,288 h20 M408,272 h22 M408,280 h15" />
    </>
  ),
  "suspension-steering": (
    <>
      <path d="M235,360 L251,294 M235,366 L298,352" />
      <path d={coil(238, 346, 249, 302, 7, 8)} />
      <circle cx="252" cy="291" r="5" />
      <path d="M760,360 L749,298" />
      <path d={coil(758, 346, 751, 304, 7, 8)} />
      <path d="M296,342 L404,276" />
      <ellipse cx="412" cy="268" rx="6" ry="19" transform="rotate(-28 412 268)" />
    </>
  ),
  "interior": <>{seat(470)}{seat(628)}</>,
  "accessories-car-care": (
    <>
      <path d="M462,158 Q600,138 738,152" />
      <path d="M486,155 v9 M600,147 v9 M714,150 v9" />
      <rect x="520" y="126" width="170" height="20" rx="10" />
    </>
  ),
  "tools-garage-equipment": (
    <>
      <rect x="850" y="270" width="54" height="30" rx="4" />
      <path d="M866,270 v-7 h22 v7 M850,284 h54 M877,281 v7" />
    </>
  ),
  "body-exterior": (
    <>
      <path d="M338,246 L332,344 M586,166 L586,344 M740,172 L742,262 Q740,296 704,314 M307,344 H688" />
      <rect x="548" y="252" width="26" height="7" rx="3.5" /><rect x="702" y="252" width="26" height="7" rx="3.5" />
      <ellipse cx="350" cy="240" rx="12" ry="8" />
    </>
  ),
  "lighting": (
    <>
      <path d="M72,297 Q70,283 96,278 L114,281 L109,297 Z" />
      <path d="M914,258 L934,262 Q941,276 939,292 L919,288 Z" />
      <path className="car-beam" d="M64,284 L22,272 M63,291 L18,292 M64,298 L24,312" />
    </>
  ),
  "wheels-tyres": <>{wheel(235)}{wheel(760)}</>,
  "brakes": <>{brake(235)}{brake(760)}</>,
};
// Back to front: things under the floor first, the wheels and brakes last.
const ORDER = Object.keys(SYSTEMS);

const BODY = "M70,350 L66,312 Q66,282 96,274 Q200,252 318,240 Q398,182 452,166 Q600,146 742,160 Q840,178 892,232 L934,256 Q946,300 938,352 L832,356 A72,72 0 0 0 688,356 L307,356 A72,72 0 0 0 163,356 Z";
const GLASS = "M348,238 Q404,192 450,178 Q520,168 578,166 L578,236 Z M594,166 Q680,164 730,174 L742,236 L594,236 Z M748,178 Q806,192 838,234 L758,236 Z";

export function CarMap({ active, onPick, names, locator = false, label }: {
  /** Slug of the system to show lit up. */
  active: string | null;
  onPick?: (slug: string) => void;
  /** Category names by slug, for the pins' spoken labels. */
  names?: Record<string, string>;
  /** A small "where it sits" picture: no pins, just the lit-up system. */
  locator?: boolean;
  label: string;
}) {
  const [hot, setHot] = useState<string | null>(null);
  const lit = hot ?? active;
  const key = (slug: string) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick?.(slug); } };
  const spot = locator ? sheetOf(active) : undefined;

  return (
    <svg className={`carmap${locator ? " carmap--locator" : ""}`} viewBox={locator ? "20 118 960 320" : "0 40 1000 480"} role={locator ? "img" : "group"} aria-label={label}>
      <ellipse className="car-floor" cx="500" cy="424" rx="450" ry="9" />
      <path className="car-ground" d="M30,420 H970" />
      <path className="car-body" d={BODY} />
      <path className="car-glass" d={GLASS} />
      <circle className="car-tyre" cx="235" cy="360" r="50.5" /><circle className="car-tyre" cx="760" cy="360" r="50.5" />
      <path className="car-trim" d="M70,326 L96,330 L100,350 M934,328 L912,332 L908,352 M96,274 Q104,300 100,330" />
      {ORDER.map((slug) => (
        <g key={slug} className={`car-sys${slug === lit ? " is-on" : ""}`} data-sys={slug}>{SYSTEMS[slug]}</g>
      ))}
      {spot && (
        <g className="car-spot" transform={`translate(${spot.anchor[0]},${spot.anchor[1]})`}>
          <circle className="car-spot__ring" r="26" />
          <circle className="car-spot__dot" r="7" />
        </g>
      )}
      {!locator && PART_SHEETS.map((s, i) => {
        // A system an admin has switched off has no sheet to open.
        if (names && Object.keys(names).length > 0 && !(s.slug in names)) return null;
        const [px, py] = s.pin, [ax, ay] = s.anchor;
        const far = px !== ax || py !== ay;
        const dist = Math.hypot(ax - px, ay - py) || 1;
        // The line starts at the edge of the pin, not its centre.
        const sx = px + ((ax - px) / dist) * 19, sy = py + ((ay - py) / dist) * 19;
        const on = s.slug === active;
        return (
          <g key={s.slug} className={`car-pin${on ? " is-on" : ""}${s.slug === hot ? " is-hot" : ""}`} role="button" tabIndex={0}
            aria-label={names?.[s.slug] ?? s.slug} aria-pressed={on} data-pin={s.slug}
            onClick={() => onPick?.(s.slug)} onKeyDown={key(s.slug)}
            onPointerEnter={() => setHot(s.slug)} onPointerLeave={() => setHot(null)} onFocus={() => setHot(s.slug)} onBlur={() => setHot(null)}>
            {far && <path className="car-pin__lead" d={`M${sx.toFixed(1)},${sy.toFixed(1)}L${ax},${ay}`} />}
            {far && <circle className="car-pin__end" cx={ax} cy={ay} r="4.5" />}
            <circle className="car-pin__hit" cx={px} cy={py} r="30" />
            <circle className="car-pin__disc" cx={px} cy={py} r="18" />
            <text className="car-pin__num" x={px} y={py + 5.5}>{i + 1}</text>
          </g>
        );
      })}
    </svg>
  );
}
