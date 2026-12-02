// Admin -> Theme (super admins only): colours, button shape, fonts, text size, icon weight and the
// admin/seller panel style for the whole marketplace. Changes are previewed here first; "Save &
// publish" stores them and the server pushes them to every open browser and the app (WebSocket).
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  LuBell, LuChartColumn, LuCircleCheck, LuHeart, LuPackage, LuPalette, LuRotateCcw, LuSearch, LuSettings, LuShoppingCart,
  LuStore, LuTriangleAlert, LuUser,
} from "react-icons/lu";
import { api, errorMessage } from "../../lib/api";
import { useQuery } from "../../lib/query";
import {
  DEFAULT_THEME, PRESET_COLORS, type ThemeColors, type ThemeSettings, contrastWithWhite, normalizeTheme, sameTheme, themeAttrs, themeVars,
} from "../../lib/theme";
import { useConfig, useToast } from "../../state/app";
import { Badge, Button, Card, ErrorState, PageHeader, SkeletonForm } from "../../ui/core";

const PRESET_INFO: { id: ThemeSettings["preset"]; name: string; note: string }[] = [
  { id: "classic", name: "Classic Blue", note: "Blue header, black buttons, green Add to cart" },
  { id: "midnight", name: "Midnight", note: "Black header, black buttons, green Add to cart" },
  { id: "forest", name: "Forest Green", note: "Green header and buttons, orange Add to cart" },
  { id: "crimson", name: "Crimson", note: "Red header and buttons, black Add to cart" },
  { id: "ocean", name: "Ocean Teal", note: "Teal header and buttons, amber Add to cart" },
];

const COLOR_INFO: { key: keyof ThemeColors; label: string; hint: string }[] = [
  { key: "brand", label: "Header & footer", hint: "Top strip, header, menu bar and footer. Darker bands are worked out for you." },
  { key: "button", label: "Main buttons", hint: "Primary buttons across the store, seller and admin panels." },
  { key: "buy", label: "Add to cart", hint: "Buy buttons on product cards and pages." },
  { key: "accent", label: "Links & focus", hint: "Inline links, focus rings and info messages." },
];

const SHAPE_INFO: { id: ThemeSettings["shape"]; name: string; note: string }[] = [
  { id: "sharp", name: "Sharp", note: "Square corners" },
  { id: "standard", name: "Standard", note: "Slightly rounded (default)" },
  { id: "rounded", name: "Rounded", note: "Soft, friendly corners" },
  { id: "pill", name: "Pill", note: "Fully round buttons" },
];

const FONT_INFO: { id: ThemeSettings["font"]; name: string; note: string }[] = [
  { id: "inter", name: "Modern", note: "Inter — clean and precise (default)" },
  { id: "system", name: "Device native", note: "Each phone or computer's own font" },
  { id: "serif", name: "Editorial", note: "Serif headings, sans-serif text" },
  { id: "classic", name: "Classic", note: "Helvetica / Arial" },
];

const ICON_INFO: { id: ThemeSettings["icons"]; name: string }[] = [
  { id: "light", name: "Light" },
  { id: "regular", name: "Regular" },
  { id: "bold", name: "Bold" },
];

/** A group of option tiles that behaves like a radio group. */
function Choices<T extends string>({ label, value, options, onChange, render }: {
  label: string; value: T; options: { id: T; name: string; note?: string }[]; onChange: (v: T) => void; render?: (id: T) => ReactNode;
}) {
  return (
    <div className="theme-choices" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={`theme-choice ${value === o.id ? "is-active" : ""}`} onClick={() => onChange(o.id)}>
          {render && <span className="theme-choice__sample" aria-hidden="true">{render(o.id)}</span>}
          <span className="theme-choice__name">{o.name}{value === o.id && <LuCircleCheck aria-hidden="true" size={15} />}</span>
          {o.note && <span className="theme-choice__note">{o.note}</span>}
        </button>
      ))}
    </div>
  );
}

function ContrastNote({ hex }: { hex: string }) {
  const ratio = contrastWithWhite(hex);
  const text = `${ratio.toFixed(1)}:1`;
  if (ratio >= 4.5) return <Badge kind="ok" plain>Readable · {text}</Badge>;
  if (ratio >= 3) return <Badge kind="warn" plain>Low for small text · {text}</Badge>;
  return <Badge kind="bad" plain><LuTriangleAlert aria-hidden="true" size={12} /> Hard to read · {text}</Badge>;
}

function ColorRow({ info, theme, onChange }: { info: (typeof COLOR_INFO)[number]; theme: ThemeSettings; onChange: (hex: string | null) => void }) {
  const custom = theme.colors[info.key];
  const value = custom ?? PRESET_COLORS[theme.preset][info.key];
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `theme-color-${info.key}`;
  return (
    <div className="theme-color">
      <input id={id} type="color" className="theme-color__swatch" value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${info.label} colour`} />
      <div className="theme-color__text">
        <label htmlFor={id} className="strong">{info.label}</label>
        <span className="xs muted">{info.hint}</span>
        <div className="row row--wrap" style={{ "--gap": "8px", marginTop: 4 }}>
          <input
            className="input theme-color__hex" value={text} maxLength={7} spellCheck={false} aria-label={`${info.label} hex code`}
            onChange={(e) => { const v = e.target.value.trim(); setText(v); if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toLowerCase()); }}
            onBlur={() => setText(value)}
          />
          <ContrastNote hex={value} />
          {custom && <button type="button" className="link-btn xs" onClick={() => onChange(null)}>Use theme colour</button>}
        </div>
      </div>
    </div>
  );
}

/** The live preview: real components painted with the draft theme. */
function Preview({ theme }: { theme: ThemeSettings }) {
  const attrs = themeAttrs(theme);
  const style = themeVars(theme);
  return (
    <div className="theme-preview" {...attrs} style={style} aria-label="Preview">
      <div className="theme-preview__strip">Genuine parts · GST invoice on every order</div>
      <div className="theme-preview__hdr">
        <span className="theme-preview__logo">PARTPILOT</span>
        <span className="theme-preview__search"><span>Search parts</span><LuSearch aria-hidden="true" size={14} /></span>
        <LuUser aria-hidden="true" size={18} />
        <LuShoppingCart aria-hidden="true" size={18} />
      </div>
      <div className="theme-preview__menu"><span>Brakes</span><span>Filters</span><span>Engine</span><span>Lighting</span></div>
      <div className="theme-preview__body">
        <h3 className="theme-preview__h">Front brake pad set</h3>
        <p className="small muted">Fits your Swift VXi 2021. <a href="#preview" onClick={(e) => e.preventDefault()}>See all variants</a></p>
        <div className="theme-preview__card">
          <span className="theme-preview__img" />
          <div className="stack" style={{ "--gap": "6px", flex: 1, minWidth: 0 }}>
            <Badge kind="ok">Fits your car</Badge>
            <strong>₹1,240</strong>
            <Button variant="buy" size="sm" icon={LuShoppingCart} block>Add to cart</Button>
          </div>
        </div>
        <div className="row row--wrap" style={{ "--gap": "8px" }}>
          <Button variant="primary" size="sm">Primary</Button>
          <Button variant="secondary" size="sm">Secondary</Button>
          <Button variant="ghost" size="sm" icon={LuHeart}>Save</Button>
        </div>
        <input className="input" placeholder="Input field" aria-label="Sample input" />
        <div className="row" style={{ "--gap": "14px" }}>
          {[LuPackage, LuBell, LuHeart, LuSettings, LuStore].map((I, i) => <I key={i} aria-hidden="true" size={20} />)}
          <span className="xs muted">Icons</span>
        </div>
      </div>
      <div className={`theme-preview__rail ${theme.portal === "brand" ? "is-brand" : ""}`}>
        <span className="micro">Admin panel</span>
        <span className="theme-preview__nav is-active"><LuChartColumn aria-hidden="true" size={15} /> Overview</span>
        <span className="theme-preview__nav"><LuPackage aria-hidden="true" size={15} /> Orders</span>
        <span className="theme-preview__nav"><LuPalette aria-hidden="true" size={15} /> Theme</span>
      </div>
    </div>
  );
}

export function ThemePage() {
  const q = useQuery<ThemeSettings>("/api/admin/theme");
  const { setTheme } = useConfig();
  const toast = useToast();
  const saved = useMemo(() => (q.data ? normalizeTheme(q.data) : null), [q.data]);
  const [draft, setDraft] = useState<ThemeSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (saved && !draft) setDraft(saved); }, [saved, draft]);

  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  const header = <PageHeader title="Theme" subtitle="Colours, shapes, fonts and icons for the whole marketplace — store, seller panel, admin panel and the app. Only super admins can change this." />;
  if (!draft || !saved) return <>{header}<Card pad><SkeletonForm fields={6} /></Card></>;

  const dirty = !sameTheme(draft, saved);
  const set = <K extends keyof ThemeSettings>(key: K, value: ThemeSettings[K]) => setDraft({ ...draft, [key]: value });
  const setColor = (key: keyof ThemeColors, hex: string | null) => setDraft({ ...draft, colors: { ...draft.colors, [key]: hex } });

  const publish = async () => {
    setBusy(true);
    try {
      const next = normalizeTheme(await api.put<ThemeSettings>("/api/admin/theme", draft));
      q.mutate(next);
      setDraft(next);
      setTheme(next);
      toast("Theme published. Everyone online sees it now.");
    } catch (err) { toast(errorMessage(err), "bad"); } finally { setBusy(false); }
  };

  return (
    <>
      {header}
      <div className="theme-layout">
        <div className="stack-lg">
          <Card title="Starting palette" pad>
            <p className="small muted" style={{ marginBottom: 14 }}>Pick a ready-made palette. Choosing one clears any custom colours below.</p>
            <div className="theme-grid" role="radiogroup" aria-label="Starting palette">
              {PRESET_INFO.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={draft.preset === t.id} data-brand-theme={t.id}
                  className={`theme-opt ${draft.preset === t.id ? "is-active" : ""}`}
                  onClick={() => setDraft({ ...draft, preset: t.id, colors: { brand: null, button: null, buy: null, accent: null } })}>
                  <span className="theme-opt__preview" aria-hidden="true">
                    <span className="theme-opt__bar"><span /><span /></span>
                    <span className="theme-opt__menu" />
                    <span className="theme-opt__body"><span className="theme-opt__btn">Button</span><span className="theme-opt__buy">Add to cart</span></span>
                  </span>
                  <span className="theme-opt__name">{t.name}{draft.preset === t.id && <LuCircleCheck aria-hidden="true" size={16} />}</span>
                  <span className="theme-opt__note">{t.note}</span>
                </button>
              ))}
            </div>
          </Card>

          <Card title="Colours" pad>
            <p className="small muted" style={{ marginBottom: 14 }}>Fine-tune any colour. White text is used on header and button colours, so keep them dark enough to read.</p>
            <div className="stack" style={{ "--gap": "18px" }}>
              {COLOR_INFO.map((c) => <ColorRow key={c.key} info={c} theme={draft} onChange={(hex) => setColor(c.key, hex)} />)}
            </div>
          </Card>

          <Card title="Button & card shape" pad>
            <Choices label="Shape" value={draft.shape} options={SHAPE_INFO} onChange={(v) => set("shape", v)}
              render={(id) => <span data-shape={id} className="theme-shape-sample"><span className="theme-shape-sample__btn">Button</span><span className="theme-shape-sample__card" /></span>} />
          </Card>

          <Card title="Fonts & text size" pad>
            <Choices label="Font" value={draft.font} options={FONT_INFO} onChange={(v) => set("font", v)}
              render={(id) => <span data-font={id} className="theme-font-sample"><span className="theme-font-sample__h">Brake pads</span><span className="theme-font-sample__p">Fits your car</span></span>} />
            <div style={{ marginTop: 18 }}>
              <div className="micro" style={{ marginBottom: 8 }}>Text size</div>
              <Choices label="Text size" value={draft.text_size} onChange={(v) => set("text_size", v)}
                options={[{ id: "default", name: "Default", note: "Standard reading size" }, { id: "large", name: "Large", note: "About 6% bigger everywhere" }]} />
            </div>
          </Card>

          <Card title="Icons" pad>
            <Choices label="Icon weight" value={draft.icons} options={ICON_INFO} onChange={(v) => set("icons", v)}
              render={(id) => <span data-icons={id} className="theme-icon-sample">{[LuShoppingCart, LuHeart, LuUser, LuPackage].map((I, i) => <I key={i} size={20} />)}</span>} />
          </Card>

          <Card title="Admin & seller panel" pad>
            <Choices label="Panel style" value={draft.portal} onChange={(v) => set("portal", v)}
              options={[{ id: "dark", name: "Dark", note: "Black side menu (default)" }, { id: "brand", name: "Match header", note: "Side menu in the header colour" }]} />
          </Card>
        </div>

        <aside className="theme-side">
          <div className="micro" style={{ marginBottom: 8 }}>Preview</div>
          <Preview theme={draft} />
          <p className="xs muted" style={{ marginTop: 8 }}>Text size applies to the real site only.</p>
        </aside>
      </div>

      <div className={`theme-actions ${dirty ? "is-dirty" : ""}`}>
        <span className="small">{dirty ? "You have unpublished changes." : "This is the live theme."}</span>
        <div className="row row--wrap" style={{ "--gap": "8px" }}>
          <Button variant="ghost" icon={LuRotateCcw} onClick={() => setDraft(DEFAULT_THEME)} disabled={sameTheme(draft, DEFAULT_THEME) || busy}>Reset to default</Button>
          <Button onClick={() => setDraft(saved)} disabled={!dirty || busy}>Discard</Button>
          <Button variant="primary" onClick={() => void publish()} disabled={!dirty} busy={busy}>Save & publish to everyone</Button>
        </div>
      </div>
    </>
  );
}
