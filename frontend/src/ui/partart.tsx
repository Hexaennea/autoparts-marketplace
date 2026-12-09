// Draws the parts in ui/partglyphs.ts. Every part is drawn twice, one on top of the other: once as a
// line drawing and once shaded like the real thing. The page decides which one shows by putting
// "is-real" on a parent (styles/partsheet.css fades between the two), so the numbers on a part sheet
// stay in exactly the same place in both views.
import { memo } from "react";
import { glyph, type Mat, type Shape } from "./partglyphs";

/** Light, middle and dark tone of each material, for the shaded view. */
const TONES: Record<Mat, [string, string, string]> = {
  st: ["#fbfcfd", "#cdd4dc", "#8a94a0"],
  ir: ["#6a727d", "#3d444d", "#20252b"],
  ru: ["#4a4f56", "#24282d", "#101214"],
  pl: ["#646b75", "#3a4048", "#23272d"],
  fr: ["#a07c58", "#6c5038", "#463323"],
  gl: ["#f2faff", "#c6e2f5", "#96c4e6"],
  ac: ["#5b8def", "#1d4ed8", "#143a9e"],
  rd: ["#f7766c", "#d93025", "#9b1c14"],
  yl: ["#ffe27a", "#f5b400", "#c28600"],
  wh: ["#ffffff", "#eef1f4", "#d5dbe2"],
  cu: ["#f6c595", "#cf8a4a", "#96592a"],
  am: ["#f8c964", "#e09a12", "#a86400"],
  gn: ["#7fdca2", "#2aa35f", "#187443"],
  bl: ["#8ad2f8", "#2f95dc", "#1a69ad"],
  lb: ["#ffffff", "#f6f7f9", "#e6e9ed"],
};
const MATS = Object.keys(TONES) as Mat[];
/** Letters printed on a part ("OIL", "12V") stay as they are in every language. */
const AS_PRINTED = { translate: "no" } as object;
/** Materials drawn with a light tone in the line drawing, so rubber and cast parts read as solid. */
const SOLID = new Set<Mat>(["ru", "ir", "pl", "fr"]);

/** The gradients the shaded view uses. Put this once on any page that shows part drawings. */
export function PartArtDefs() {
  return (
    <svg className="pa-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        {MATS.map((m) => (
          <linearGradient key={m} id={`pa-${m}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={TONES[m][0]} />
            <stop offset="0.52" stopColor={TONES[m][1]} />
            <stop offset="1" stopColor={TONES[m][2]} />
          </linearGradient>
        ))}
        <radialGradient id="pa-shadow">
          <stop offset="0" stopColor="#0f172a" stopOpacity="0.3" />
          <stop offset="1" stopColor="#0f172a" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

function box(s: Shape, key: number, props: Record<string, string | number>) {
  switch (s.k) {
    case "c": return <circle key={key} cx={s.cx} cy={s.cy} r={s.r} {...props} />;
    case "e": return <ellipse key={key} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} {...props} />;
    case "r": return <rect key={key} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} {...props} />;
    case "p": return <path key={key} d={s.d} {...props} />;
    default: return null;
  }
}

function lineArt(shapes: Shape[]) {
  return shapes.map((s, i) => {
    if (s.k === "l") return <path key={i} d={s.d} className="pa-detail" />;
    if (s.k === "x") return <text key={i} x={s.x} y={s.y} fontSize={s.s} className="pa-print" {...AS_PRINTED}>{s.t}</text>;
    if (s.k === "t") return <g key={i}><path d={s.d} className="pa-tube" strokeWidth={s.w} /><path d={s.d} className={SOLID.has(s.m) ? "pa-tube-in pa-tone" : "pa-tube-in"} strokeWidth={Math.max(0.8, s.w - 2.6)} /></g>;
    return box(s, i, { className: SOLID.has(s.m) ? "pa-shape pa-tone" : "pa-shape" });
  });
}

function shaded(shapes: Shape[]) {
  return shapes.map((s, i) => {
    if (s.k === "l") return <path key={i} d={s.d} className="pa-detail" />;
    if (s.k === "x") return <text key={i} x={s.x} y={s.y} fontSize={s.s} className="pa-print" {...AS_PRINTED}>{s.t}</text>;
    if (s.k === "t") return (
      <g key={i}>
        <path d={s.d} className="pa-tube" stroke={TONES[s.m][2]} strokeWidth={s.w} />
        <path d={s.d} className="pa-tube" stroke={TONES[s.m][1]} strokeWidth={s.w * 0.62} />
        <path d={s.d} className="pa-tube" stroke={TONES[s.m][0]} strokeOpacity="0.55" strokeWidth={s.w * 0.2} />
      </g>
    );
    return box(s, i, { fill: `url(#pa-${s.m})`, stroke: TONES[s.m][2], strokeWidth: 0.9, ...(s.m === "gl" ? { fillOpacity: 0.88 } : {}) });
  });
}

/** One part, both ways, in a 100 × 100 box centred on (0, 0). Goes inside an <svg>. */
export const PartArt = memo(function PartArt({ name }: { name: string }) {
  const shapes = glyph(name);
  return (
    <>
      <g className="pa pa--draw">{lineArt(shapes)}</g>
      <g className="pa pa--real">{shaded(shapes)}</g>
    </>
  );
});

/** A small picture of one part, for lists and chips. */
export function PartThumb({ name, size = 48, className = "" }: { name: string; size?: number; className?: string }) {
  return (
    <svg className={`pa-thumb ${className}`} viewBox="-56 -56 112 112" width={size} height={size} aria-hidden="true" focusable="false">
      <ellipse className="pa-ground" cx="0" cy="49" rx="40" ry="5" fill="url(#pa-shadow)" />
      <PartArt name={name} />
    </svg>
  );
}
