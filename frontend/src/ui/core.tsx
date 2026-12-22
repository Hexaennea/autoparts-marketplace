// Core UI primitives. Every interactive component has hover, focus, disabled and loading states.
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LuArchive, LuChevronLeft, LuChevronRight, LuCircleAlert, LuCircleCheck, LuCirclePause, LuCircleX, LuClock, LuFilePen, LuInfo, LuLayers, LuMinus, LuPlus, LuSearch, LuShieldCheck, LuStore, LuTriangleAlert, LuTruck, LuUndo2, LuUsers, LuWrench, LuX } from "react-icons/lu";
import type { IconType } from "react-icons";
import { Link } from "../lib/router";
import { swapTabContent, useDrawerSwipe, useSlidingIndicator } from "./motion";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "ink" | "sticker" | "buy";

interface ButtonProps {
  children?: ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  type?: "button" | "submit" | "reset";
  block?: boolean;
  busy?: boolean;
  disabled?: boolean;
  icon?: IconType;
  iconRight?: IconType;
  onClick?: () => void;
  to?: string;
  className?: string;
  title?: string;
  "aria-label"?: string;
  form?: string;
}

export function Button({
  children, variant = "secondary", size = "md", type = "button", block, busy, disabled, icon: Icon, iconRight: IconRight,
  onClick, to, className = "", ...rest
}: ButtonProps) {
  const cls = `btn btn--${variant} ${size !== "md" ? `btn--${size}` : ""} ${block ? "btn--block" : ""} ${!children ? "btn--icon" : ""} ${className}`;
  const content = (
    <>
      {Icon && <Icon aria-hidden="true" />}
      {children}
      {IconRight && <IconRight aria-hidden="true" />}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={cls} {...rest}>
        {content}
      </Link>
    );
  }
  return (
    <button type={type} className={cls} disabled={disabled || busy} aria-busy={busy ? "true" : undefined} onClick={onClick} {...rest}>
      {content}
    </button>
  );
}

/* ---------- form fields ---------- */

interface FieldProps {
  label: ReactNode;
  error?: string | undefined;
  hint?: ReactNode;
  optional?: boolean;
  className?: string;
  children: (props: { id: string; "aria-invalid"?: "true"; "aria-describedby"?: string }) => ReactNode;
}

export function Field({ label, error, hint, optional, className = "", children }: FieldProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`field ${className}`}>
      <label className="field__label" htmlFor={id}>
        {label} {optional && <span className="opt">(optional)</span>}
      </label>
      {children({ id, "aria-invalid": error ? "true" : undefined, "aria-describedby": describedBy })}
      {hint && !error && <span className="field__hint" id={`${id}-hint`}>{hint}</span>}
      {error && (
        <span className="field__error" id={`${id}-err`} role="alert">
          <LuCircleAlert aria-hidden="true" size={14} /> {error}
        </span>
      )}
    </div>
  );
}

/* ---------- feedback ---------- */

const ALERT_ICON: Record<string, IconType> = { info: LuInfo, ok: LuCircleCheck, warn: LuTriangleAlert, bad: LuCircleAlert };

export function Alert({ kind = "info", title, children, action }: { kind?: "info" | "ok" | "warn" | "bad"; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const Icon = ALERT_ICON[kind]!;
  return (
    <div className={`alert alert--${kind}`} role={kind === "bad" ? "alert" : "status"}>
      <Icon aria-hidden="true" />
      <div className="grow">
        {title && <div className="alert__title">{title}</div>}
        {children && <p>{children}</p>}
      </div>
      {action}
    </div>
  );
}

const BADGE_ICON: Partial<Record<string, IconType>> = { ok: LuCircleCheck, warn: LuClock, bad: LuCircleX, info: LuInfo };

export function Badge({ kind, children, plain }: { kind?: "ok" | "warn" | "bad" | "info" | "ink" | "oem"; children: ReactNode; plain?: boolean }) {
  // Status badges carry a small icon (tick, clock, cross) so the state reads at a glance.
  const Icon = !plain && kind ? BADGE_ICON[kind] : undefined;
  return <span className={`badge ${kind ? `badge--${kind}` : ""} ${plain ? "badge--plain" : ""} ${Icon ? "badge--icon" : ""}`}>{Icon && <Icon aria-hidden="true" />}{children}</span>;
}

export function Skeleton({ width = "100%", height = 14, style, onDark }: { width?: number | string; height?: number | string; style?: Record<string, string | number>; onDark?: boolean }) {
  return <span className={`skel ${onDark ? "skel--on-dark" : ""}`} style={{ display: "block", width, height, ...style }} aria-hidden="true" />;
}

/* ---------- shaped loading placeholders ----------
   Each mirrors the real component's box so nothing jumps when data arrives. */
const W = [72, 58, 84, 64, 76, 52, 68, 80];
const w = (i: number, scale = 1) => `${Math.round(W[i % W.length]! * scale)}%`;

function Busy({ className = "", style, children }: { className?: string; style?: Record<string, string | number>; children: ReactNode }) {
  return (
    <div className={`skel-group ${className}`} style={style} role="status" aria-busy="true">
      <span className="sr-only">Loading</span>
      {children}
    </div>
  );
}

/** A few lines of text: heading-ish first line, body lines after. */
export function SkeletonText({ lines = 3, heading = false }: { lines?: number; heading?: boolean }) {
  return (
    <Busy className="skel-text">
      {heading && <Skeleton height={22} width="45%" />}
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} height={12} width={i === lines - 1 ? w(i, 0.7) : "100%"} />)}
    </Busy>
  );
}

/** Same grid as `.kpis` with label / value / note lines per tile. */
export function SkeletonKpis({ n = 4 }: { n?: number }) {
  return (
    <Busy className="kpis" style={{ "--n": n }}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="kpi">
          <Skeleton height={10} width={w(i, 0.8)} />
          <Skeleton height={34} width="55%" />
          <Skeleton height={10} width={w(i + 3, 0.7)} />
        </div>
      ))}
    </Busy>
  );
}

/** A real `.table` with shimmer cells; the first column can carry a thumbnail. */
export function SkeletonTable({ rows = 5, cols = 4, thumb = false }: { rows?: number; cols?: number; thumb?: boolean }) {
  return (
    <Busy className="table-wrap">
      <table className="table skel-table">
        <thead><tr>{Array.from({ length: cols }, (_, c) => <th key={c}><Skeleton height={9} width={c === 0 ? 90 : 56} /></th>)}</tr></thead>
        <tbody>
          {Array.from({ length: rows }, (_, r) => (
            <tr key={r}>
              {Array.from({ length: cols }, (_, c) => (
                <td key={c}>
                  {c === 0 ? (
                    <div className="row" style={{ "--gap": "12px" }}>
                      {thumb && <Skeleton width={48} height={48} style={{ flex: "none" }} />}
                      <div className="skel-text grow"><Skeleton height={13} width={w(r, 1.1)} /><Skeleton height={10} width={w(r + 2, 0.6)} /></div>
                    </div>
                  ) : <Skeleton height={12} width={w(r + c, 0.9)} style={c === cols - 1 ? { marginLeft: "auto" } : undefined} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Busy>
  );
}

/** Divided list rows (queues, rankings, notifications, simple lists). */
export function SkeletonList({ rows = 4, lead = false, trail = true }: { rows?: number; lead?: boolean; trail?: boolean }) {
  return (
    <Busy className="skel-list">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel-list__row">
          {lead && <Skeleton width={32} height={32} style={{ flex: "none", borderRadius: "50%" }} />}
          <div className="skel-text grow"><Skeleton height={13} width={w(i)} /><Skeleton height={10} width={w(i + 4, 0.55)} /></div>
          {trail && <Skeleton height={20} width={64} style={{ flex: "none", borderRadius: 999 }} />}
        </div>
      ))}
    </Busy>
  );
}

/** Stacked cards, e.g. order rows or address cards. */
export function SkeletonCards({ count = 3, grid = false, height, thumb = !grid }: { count?: number; grid?: boolean; height?: number; thumb?: boolean }) {
  return (
    <Busy className={grid ? "address-grid" : "stack"} style={grid ? undefined : { "--gap": "12px" }}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card skel-card" style={height ? { minHeight: height } : undefined}>
          <div className="row row--between">
            <div className="skel-text"><Skeleton height={9} width={48} /><Skeleton height={14} width={120} /></div>
            <Skeleton height={22} width={80} style={{ borderRadius: 999 }} />
          </div>
          <div className="row" style={{ "--gap": "12px" }}>
            {thumb && <Skeleton width={56} height={56} style={{ flex: "none" }} />}
            <div className="skel-text grow"><Skeleton height={13} width={w(i, 1.1)} /><Skeleton height={10} width={w(i + 3, 0.6)} /></div>
          </div>
        </div>
      ))}
    </Busy>
  );
}

/** Label + input pairs laid out like `.form-grid`. */
export function SkeletonForm({ fields = 4, columns = 2 }: { fields?: number; columns?: 1 | 2 }) {
  return (
    <Busy className={columns === 2 ? "form-grid" : "stack"}>
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="skel-text"><Skeleton height={10} width={w(i, 0.45)} /><Skeleton height={44} /></div>
      ))}
    </Busy>
  );
}

/** Bar-chart placeholder matching the DailyBars card body. */
export function SkeletonChart({ bars = 30, height = 200 }: { bars?: number; height?: number }) {
  return (
    <Busy className="card__body">
      <div className="skel-chart" style={{ height }}>
        {Array.from({ length: bars }, (_, i) => <Skeleton key={i} height={`${25 + ((i * 37) % 70)}%`} style={{ borderRadius: "2px 2px 0 0" }} />)}
      </div>
    </Busy>
  );
}

/** Whole detail page: header line, then main column + side card. */
export function SkeletonDetail({ container = false }: { container?: boolean }) {
  return (
    <Busy className={container ? "container page" : ""}>
      <div className="skel-text" style={{ marginBottom: 24 }}><Skeleton height={10} width={120} /><Skeleton height={30} width="min(320px, 70%)" /></div>
      <div className="skel-detail">
        <div className="stack">
          <div className="card skel-card"><SkeletonText lines={2} heading /></div>
          <div className="card skel-card"><SkeletonText lines={4} /></div>
        </div>
        <div className="card skel-card"><SkeletonText lines={5} heading /></div>
      </div>
    </Busy>
  );
}

export function Empty({ art, title, children, action }: { art?: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {art && <img className="empty__art" src={art} alt="" />}
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty">
      <h2>That didn't load</h2>
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/* ---------- containers ---------- */

export function Card({ title, actions, children, footer, pad = false, className = "" }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; footer?: ReactNode; pad?: boolean; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card__head">
          {typeof title === "string" ? <h2>{title}</h2> : title}
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      <div className={pad ? "card__body" : ""}>{children}</div>
      {footer && <footer className="card__foot">{footer}</footer>}
    </section>
  );
}

/**
 * Native <dialog>: focus trap, Esc to close and backdrop come from the platform.
 * It animates in and out (styles/motion.css). While it is leaving it keeps showing what it last
 * held, so the content doesn't vanish a moment before the box does. Drawers can be swiped away.
 */
export function Dialog({ open, onClose, title, children, footer, wide, drawer }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean; drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const held = useRef({ title, children, footer });
  if (open) held.current = { title, children, footer };
  // "visible" outlives "open" by the length of the exit animation.
  const [visible, setVisible] = useState(open);
  if (open && !visible) setVisible(true);
  const leaving = visible && !open;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const tidy = () => {
      el.classList.remove("is-settling", "is-swiped-out", "no-enter");
      el.style.transform = "";
      delete el.dataset.swiped;
    };
    if (open) {
      // The dialog itself takes focus, so the close button doesn't open with a focus ring on it.
      if (!el.open) { tidy(); el.showModal(); el.focus({ preventScroll: true }); }
      return;
    }
    const finish = () => { if (el.open) el.close(); tidy(); setVisible(false); };
    // Never shown, or a swipe has already carried the drawer off the screen: nothing to animate.
    if (!el.open || el.dataset.swiped) { finish(); return; }
    const timer = window.setTimeout(finish, drawer ? 220 : 160);
    return () => window.clearTimeout(timer);
  }, [open, drawer]);
  useDrawerSwipe(ref, Boolean(drawer) && open, onClose);
  const show = open || visible;
  const content = open ? { title, children, footer } : held.current;
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={`dialog ${wide ? "dialog--wide" : ""} ${drawer ? "drawer" : ""} ${leaving ? "is-closing" : ""}`}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e: { preventDefault: () => void }) => { e.preventDefault(); onClose(); }}
      onClick={(e: { target: EventTarget; currentTarget: EventTarget }) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {show && (
        <>
          <div className="dialog__head">
            <h2 id={titleId}>{content.title}</h2>
            <Button variant="ghost" size="sm" icon={LuX} onClick={onClose} aria-label="Close" />
          </div>
          <div className="dialog__body">{content.children}</div>
          {content.footer && <div className="dialog__foot">{content.footer}</div>}
        </>
      )}
    </dialog>
  );
}

/** A status tab gets an icon and a colour from its value, so every list's tabs look alike. */
const TAB_ICON: Record<string, [IconType, string]> = {
  all: [LuLayers, "band"],
  approved: [LuCircleCheck, "ok"], active: [LuCircleCheck, "ok"], delivered: [LuCircleCheck, "ok"], done: [LuCircleCheck, "ok"], paid: [LuCircleCheck, "ok"],
  pending: [LuClock, "wait"], placed: [LuClock, "wait"], packed: [LuClock, "wait"], to_ship: [LuClock, "wait"], due: [LuClock, "wait"], open: [LuClock, "wait"], unpaid: [LuClock, "wait"],
  draft: [LuFilePen, "wait"], shipped: [LuTruck, "wait"],
  suspended: [LuCirclePause, "hold"], low_stock: [LuTriangleAlert, "hold"], late: [LuTriangleAlert, "hold"], escalated: [LuTriangleAlert, "hold"],
  rejected: [LuCircleX, "bad"], cancelled: [LuCircleX, "bad"],
  returns: [LuUndo2, "hold"], archived: [LuArchive, "muted"],
  buyer: [LuUsers, "band"], mechanic: [LuWrench, "band"], seller: [LuStore, "band"], admin: [LuShieldCheck, "band"],
};

export function Tabs<T extends string>({ value, onChange, items, label }: {
  value: T; onChange: (value: T) => void; items: { value: T; label: string; count?: number | undefined; icon?: IconType }[]; label: string;
}) {
  // The tab shows as chosen the moment it is clicked, while the old content is still fading out,
  // and the underline slides from the old tab to the new one.
  const [shown, setShown] = useState<T>(value);
  useEffect(() => setShown(value), [value]);
  const listRef = useSlidingIndicator<HTMLDivElement>(shown, {
    selector: ':scope > .tab[aria-selected="true"]',
    className: "tabs__ind",
    signature: items.map((i) => `${i.value}:${i.label}:${i.count ?? ""}`).join("|"),
  });
  return (
    <div className="tabs" role="tablist" aria-label={label} ref={listRef}>
      {items.map((item) => {
        const preset = TAB_ICON[item.value];
        const Icon = item.icon ?? preset?.[0];
        return (
          <button
            key={item.value}
            role="tab"
            type="button"
            className={`tab${preset ? ` tab--${preset[1]}` : ""}`}
            aria-selected={item.value === shown}
            onClick={() => { if (item.value !== value) { setShown(item.value); swapTabContent(listRef.current, () => onChange(item.value)); } }}
          >
            {Icon && <span className="tab__icon"><Icon aria-hidden="true" /></span>}
            {item.label}
            {item.count !== undefined && <span className="tab__count">({item.count.toLocaleString("en-IN")})</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Pagination({ page, pages, total, perPage, onPage }: { page: number; pages: number; total: number; perPage: number; onPage: (p: number) => void }) {
  if (total === 0) return null;
  const from = (page - 1) * perPage + 1;
  const to = Math.min(total, page * perPage);
  const n = (x: number) => x.toLocaleString("en-IN");
  return (
    <nav className="pager" aria-label="Pagination">
      <span>Showing {from === to ? n(from) : `${n(from)}–${n(to)}`} of {n(total)} {total === 1 ? "result" : "results"}</span>
      <div className="pager__pages">
        <button type="button" className="pager__btn" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><LuChevronLeft aria-hidden="true" /></button>
        {pageList(page, Math.max(1, pages)).map((p, i) => p === 0
          ? <span key={`gap${i}`} className="pager__gap" aria-hidden="true">…</span>
          : <button key={p} type="button" className={`pager__btn${p === page ? " is-on" : ""}`} aria-label={`Page ${p}`} aria-current={p === page ? "page" : undefined} onClick={() => p !== page && onPage(p)}>{p}</button>)}
        <button type="button" className="pager__btn" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><LuChevronRight aria-hidden="true" /></button>
      </div>
    </nav>
  );
}

/** Page numbers to show: the first, the last and two either side of the current one; 0 marks a gap. */
export function pageList(page: number, pages: number): number[] {
  const out: number[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1 || (page <= 3 && p <= 4) || (page >= pages - 2 && p >= pages - 3)) out.push(p);
    else if (out[out.length - 1] !== 0) out.push(0);
  }
  return out;
}

export function Quantity({ value, max, onChange, small, label = "Quantity" }: { value: number; max: number; onChange: (n: number) => void; small?: boolean; label?: string }) {
  return (
    <div className={`qty ${small ? "qty--sm" : ""}`} role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= 1} aria-label="Decrease quantity"><LuMinus /></button>
      <output aria-live="polite">{value}</output>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label="Increase quantity"><LuPlus /></button>
    </div>
  );
}

/**
 * Set by the seller and admin portals: a detail page (one with a `back` link) hands its name to the
 * top bar, so the breadcrumb reads "Admin / Sellers / Patel Auto Hub" instead of stopping at "Sellers".
 */
export const PortalCrumbContext = createContext<((name: string | null) => void) | null>(null);

/** Storefront breadcrumb: Home, then each step; the last item is the current page (not a link). */
export function Crumbs({ items }: { items: { label: ReactNode; to?: string }[] }) {
  const trail = [{ label: "Home", to: "/" }, ...items];
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {trail.map((c, i) => {
        const last = i === trail.length - 1;
        return (
          <span key={i} className="crumbs__item">
            {i > 0 && <LuChevronRight aria-hidden="true" />}
            {!last && c.to ? <Link to={c.to}>{c.label}</Link> : <span aria-current={last ? "page" : undefined}>{c.label}</span>}
          </span>
        );
      })}
    </nav>
  );
}

/** The icon of the menu item the page belongs to; the page header shows it in a tile. */
export const PageIconContext = createContext<IconType | null>(null);

export function PageHeader({ title, subtitle, actions, back, crumb, icon }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { to: string; label: string }; crumb?: string; icon?: IconType | null }) {
  const setCrumb = useContext(PortalCrumbContext);
  const sectionIcon = useContext(PageIconContext);
  // Detail pages (with a back link) stay compact; list pages get the icon tile.
  const Icon = icon === null ? null : icon ?? (back ? null : sectionIcon);
  const name = crumb ?? (typeof title === "string" ? title : null);
  useEffect(() => {
    if (!setCrumb || !back?.to || !name) return;
    setCrumb(name);
    return () => setCrumb(null);
  }, [setCrumb, back?.to, name]);
  const header = (
    <header className={`page-head${Icon ? " page-head--icon" : ""}`}>
      {Icon && <span className="page-head__icon" aria-hidden="true"><Icon /></span>}
      <div className="grow">
        {back && setCrumb && (
          <Link to={back.to} className="page-head__back">
            <LuChevronLeft aria-hidden="true" /> {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {subtitle && <p className="page-head__sub">{subtitle}</p>}
      </div>
      {actions && <div className="page-head__actions">{actions}</div>}
    </header>
  );
  // Storefront pages (no portal top bar): Home › section › this page above the header.
  if (setCrumb) return header;
  return (
    <>
      <Crumbs items={[...(back ? [{ label: back.label, to: back.to }] : []), { label: name ?? title }]} />
      {header}
    </>
  );
}

/** Search box for lists already loaded on the page (filters as you type, nothing is fetched). */
export function FilterBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <div className="input-group filter-box">
      <LuSearch aria-hidden="true" />
      <input className="input" type="search" placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Shown in place of a list that has nothing for the chosen tab, filter or search. */
export function NoData() {
  return <p className="no-data" role="status">No data found</p>;
}

/** The same "No data found" line, for a FilterBox search that matches nothing. */
export function NoMatches(_props: { query: string }) {
  return <NoData />;
}
