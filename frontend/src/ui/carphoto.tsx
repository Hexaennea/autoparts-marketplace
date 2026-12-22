// The car picture on the home page "Find the part on your car": a see-through car photo with the
// numbers 1 to 18 printed on it. Number N opens part sheet N, so each printed number gets a clear
// button laid over it. The chosen number gets a ring, and the part its line points at is lit up:
// the rest of the car dims and a soft ring circles the part.
import carPhoto from "../assets/art/car-cutaway.webp";
import { PART_SHEETS } from "../lib/partsheets";

/** Picture size in pixels; the spots below are measured on it. */
export const PHOTO_W = 1600;
export const PHOTO_H = 544;

/** Centre of each printed number on the picture, in part sheet order (number 1 first). */
const SPOTS: [number, number][] = [
  [293, 516], [422, 133], [320, 135], [1302, 516], [676, 508], [341, 322], [410, 420], [889, 476], [512, 133],
  [48, 223], [75, 455], [178, 163], [990, 259], [716, 156], [1491, 314], [1035, 26], [1564, 145], [1367, 354],
];

// Outline helpers, in picture pixels, giving SVG path data.
const box = (x0: number, y0: number, x1: number, y1: number, r = 6) =>
  `M${x0 + r},${y0}H${x1 - r}Q${x1},${y0} ${x1},${y0 + r}V${y1 - r}Q${x1},${y1} ${x1 - r},${y1}H${x0 + r}Q${x0},${y1} ${x0},${y1 - r}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}Z`;
const oval = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx},${cy}A${rx},${ry} 0 1 0 ${cx + rx},${cy}A${rx},${ry} 0 1 0 ${cx - rx},${cy}Z`;
const poly = (...pts: number[]) => `M${pts.slice(0, 2).join(",")}${Array.from({ length: pts.length / 2 - 1 }, (_, k) => `L${pts[2 * k + 2]},${pts[2 * k + 3]}`).join("")}Z`;

/** The outline of the part each number's line points at, in part sheet order (number 1 first). */
const SHAPES: string[] = [
  oval(349, 375, 109, 104), // 1 front wheel
  box(383, 205, 442, 258), // 2 box in the engine bay
  box(286, 212, 360, 258, 10), // 3 engine
  oval(1277, 375, 108, 104), // 4 rear wheel
  box(622, 420, 730, 455, 16), // 5 silencer
  box(332, 282, 354, 385, 8), // 6 front strut
  oval(388, 355, 24, 42), // 7 front brake caliper
  box(460, 416, 1160, 438, 10), // 8 pipe under the floor
  box(448, 213, 488, 325, 8), // 9 reservoir
  poly(58, 268, 65, 290, 120, 285, 165, 252, 125, 247, 75, 257), // 10 headlight
  box(58, 332, 118, 380, 12), // 11 lower front grille
  poly(60, 256, 110, 232, 200, 208, 300, 190, 400, 178, 500, 172, 520, 182, 400, 193, 300, 204, 210, 222, 130, 248), // 12 bonnet
  poly(990, 150, 1030, 150, 1035, 180, 1030, 260, 1050, 300, 1055, 355, 960, 360, 950, 320, 965, 280, 975, 215, 985, 180), // 13 seat
  poly(620, 170, 630, 152, 660, 148, 678, 155, 677, 170, 650, 178, 640, 200, 625, 205), // 14 mirror
  box(1400, 180, 1445, 385, 8) + box(1383, 235, 1472, 282, 6), // 15 rear strut and unit
  poly(720, 82, 820, 58, 950, 48, 1060, 50, 1150, 57, 1230, 77, 1230, 92, 1100, 72, 950, 64, 820, 72, 728, 96), // 16 roof
  poly(1477, 205, 1540, 185, 1557, 210, 1557, 242, 1520, 235, 1490, 217), // 17 tail light
  oval(1318, 370, 22, 50), // 18 rear brake caliper
];

/** Where the spot for a part sheet sits, as a fraction of the picture width (for scrolling it into view). */
export function photoSpotX(slug: string): number | null {
  const i = PART_SHEETS.findIndex((s) => s.slug === slug);
  return i >= 0 && SPOTS[i] ? SPOTS[i]![0] / PHOTO_W : null;
}

/** Radius of a numbered badge in the photo (photo pixels), with a little room around it. */
const BADGE_R = PHOTO_W * 0.0115;

export function CarPhotoMap({ active, onPick, names, label, focus = true }: {
  active: string | null;
  /** True after the shopper picks a part: the rest of the car blurs and dims around it. */
  focus?: boolean;
  /** Left out: a picture only (the part sheet's "where it sits" car), with no buttons on the numbers. */
  onPick?: (slug: string) => void;
  /** Category names by slug: spoken labels, and a system an admin switched off gets no button. */
  names?: Record<string, string>;
  label: string;
}) {
  const known = names && Object.keys(names).length > 0;
  const at = PART_SHEETS.findIndex((s) => s.slug === active);
  const shape = at >= 0 ? SHAPES[at] : undefined;
  return (
    <div className="carphoto" role={onPick ? "group" : "img"} aria-label={label}>
      <img className="carphoto__img" src={carPhoto} alt="" width={PHOTO_W} height={PHOTO_H} decoding="async" />
      {shape && (
        // The car dims except the part's own outline, which gets a glowing orange edge.
        <svg key={active} className={`carphoto__lit${focus ? " is-focus" : ""}`} viewBox={`0 0 ${PHOTO_W} ${PHOTO_H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <mask id="carphoto-cut">
              <rect width={PHOTO_W} height={PHOTO_H} fill="#fff" />
              <path d={shape} fill="#000" />
              {/* The numbered badges are part of the photo: keep them sharp and undimmed. */}
              {SPOTS.map((spot, i) => spot && <circle key={i} cx={spot[0]} cy={spot[1]} r={BADGE_R} fill="#000" />)}
            </mask>
            <filter id="carphoto-glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5" /></filter>
            <filter id="carphoto-soft" x="0" y="0" width="100%" height="100%"><feGaussianBlur stdDeviation="2.5" edgeMode="duplicate" /></filter>
          </defs>
          {/* Everything but the chosen part goes soft and darker; tapping elsewhere clears it. */}
          <g className="carphoto__blur" mask="url(#carphoto-cut)">
            <image href={carPhoto} width={PHOTO_W} height={PHOTO_H} preserveAspectRatio="none" filter="url(#carphoto-soft)" />
            <rect className="carphoto__shade" width={PHOTO_W} height={PHOTO_H} />
          </g>
          <path className="carphoto__halo" d={shape} filter="url(#carphoto-glow)" />
          <path className="carphoto__edge" d={shape} />
        </svg>
      )}
      {onPick && PART_SHEETS.map((s, i) => {
        const spot = SPOTS[i];
        if (!spot || (known && !(s.slug in names!))) return null;
        const on = s.slug === active;
        return (
          <button
            key={s.slug}
            type="button"
            className={`carphoto__spot${on ? " is-on" : ""}`}
            style={{ left: `${(spot[0] / PHOTO_W) * 100}%`, top: `${(spot[1] / PHOTO_H) * 100}%` }}
            aria-label={`${i + 1}. ${names?.[s.slug] ?? s.slug}`}
            aria-pressed={on}
            data-pin={s.slug}
            onClick={() => onPick(s.slug)}
          />
        );
      })}
    </div>
  );
}
