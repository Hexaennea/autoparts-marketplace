import { LuArrowRight, LuLock, LuStore, LuTrash2, LuTriangleAlert } from "react-icons/lu";
import cartArt from "../../assets/art/cart.webp";
import { rupees } from "../../lib/format";
import { Link } from "../../lib/router";
import { useAuth, useCart } from "../../state/app";
import { FALLBACK_ART, SummaryRows } from "../../ui/commerce";
import { Button, Crumbs, Empty, Quantity, Skeleton, SkeletonCards } from "../../ui/core";

export function CartPage() {
  const { quote, loading, setQuantity, remove } = useCart();
  const { user } = useAuth();

  if (!quote && loading) {
    return (
      <div className="container page" role="status" aria-busy="true">
        <span className="sr-only">Loading your cart</span>
        <Crumbs items={[{ label: "Cart" }]} />
        <Skeleton height={34} width={140} style={{ marginBottom: 24 }} />
        <div className="cart-layout">
          <SkeletonCards count={2} />
          <div className="card skel-card">
            <Skeleton height={20} width="55%" />
            {[0, 1, 2].map((i) => <div key={i} className="row row--between"><Skeleton height={12} width="45%" /><Skeleton height={12} width={70} /></div>)}
            <Skeleton height={18} />
            <Skeleton height={48} />
          </div>
        </div>
      </div>
    );
  }
  if (!quote || (quote.groups.length === 0 && quote.issues.length === 0)) {
    return (
      <div className="container page cart-empty">
        <Crumbs items={[{ label: "Cart" }]} />
        <Empty art={cartArt} title="Your cart is empty" action={<Button to="/search" variant="primary">Shop now</Button>}>
          Find parts by your car or by part number — they'll wait here while you compare.
        </Empty>
      </div>
    );
  }
  const s = quote.summary;
  const trade = s.mechanic_discount_paise ?? 0;
  // MRP less the list price only; the trade discount has its own row (older servers sent one combined figure).
  const mrpSaving = s.mrp_savings_paise ?? Math.max(0, s.savings_paise - trade);
  // Number of different parts in the cart (not the total quantity).
  const items = quote.groups.reduce((n, g) => n + g.lines.length, 0);
  const itemsLabel = `${items} item${items === 1 ? "" : "s"}`;
  return (
    <div className="container page">
      <Crumbs items={[{ label: "Cart" }]} />
      <div className="cart-head">
        <img className="cart-head__img" src={cartArt} alt="" width={64} height={57} />
        <div>
          <h1 className="page__title cart-head__title">Cart</h1>
          <div className="small muted">{itemsLabel}</div>
        </div>
      </div>
      <div className="cart-layout">
        <div className="stack" style={{ "--gap": "16px" }}>
          {quote.issues.map((issue) => (
            <div key={issue.product_id} className="alert alert--warn" role="status">
              <LuTriangleAlert aria-hidden="true" />
              <div className="grow"><div className="alert__title">{issue.title ?? "A part in your cart"}</div><p>{issue.message}</p></div>
              {issue.code !== "quantity_reduced" && <Button size="sm" variant="ghost" onClick={() => void remove(issue.product_id)}>Remove</Button>}
            </div>
          ))}
          {quote.groups.map((g) => (
            <section key={g.seller.id} className="card shipment" aria-label={`Shipment from ${g.seller.name}`}>
              <header className="card__head">
                <div className="row"><LuStore aria-hidden="true" /><span><span className="small muted">Ships from </span><strong>{g.seller.name}</strong></span></div>
                <span className="small">{g.shipping_paise === 0 ? <span className="ok-text strong">Free delivery</span> : <>Delivery {rupees(g.shipping_paise)}</>}</span>
              </header>
              <ul className="cart-lines">
                {g.lines.map((line) => (
                  <li key={line.product_id} className="cart-line">
                    <Link to={`/p/${line.product_id}/${line.slug}`} className="cart-line__img"><img src={line.image ?? FALLBACK_ART} alt="" width={96} height={96} /></Link>
                    <div className="cart-line__info">
                      <div className="micro">{line.brand}</div>
                      <Link to={`/p/${line.product_id}/${line.slug}`} className="cart-line__title">{line.title}</Link>
                      <div className="pn small"><span className="pn__tag">PN</span> {line.part_number}</div>
                      <div className="row cart-line__actions">
                        <Quantity small value={line.quantity} max={line.max_quantity} onChange={(n) => void setQuantity(line.product_id, n)} />
                        <Button size="sm" variant="ghost" icon={LuTrash2} onClick={() => void remove(line.product_id)}>Remove</Button>
                      </div>
                    </div>
                    <div className="cart-line__price">
                      <div className="price">{rupees(line.line_total_paise)}</div>
                      {line.mrp_paise * line.quantity > line.line_total_paise && (
                        <div className="mrp"><span className="sr-only">MRP </span>{rupees(line.mrp_paise * line.quantity)}</div>
                      )}
                      {line.quantity > 1 && <div className="xs muted">{rupees(line.price_paise)} each</div>}
                      {line.list_price_paise !== undefined && line.list_price_paise > line.price_paise && (
                        <div className="xs ok-text">Trade price</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="card__foot shipment__hint">
                <div className="row row--between small">
                  <span className="muted">
                    Items {rupees(g.items_paise)} + delivery {g.shipping_paise ? rupees(g.shipping_paise) : "free"}
                  </span>
                  <span>Subtotal <strong>{rupees(g.subtotal_paise ?? g.items_paise + g.shipping_paise)}</strong></span>
                </div>
                {g.free_shipping_remaining_paise > 0 && (
                  <>
                    <span className="small">Add <strong>{rupees(g.free_shipping_remaining_paise)}</strong> more from {g.seller.name} for free delivery.</span>
                    <div className="progress"><span style={{ width: `${Math.min(100, (g.items_paise / quote.rules.free_shipping_threshold_paise) * 100)}%` }} /></div>
                  </>
                )}
              </div>
            </section>
          ))}
        </div>
        <aside className="card cart-summary" aria-label="Order summary">
          <div className="card__body stack">
            <h2>Order summary</h2>
            <SummaryRows
              rows={[
                { label: `Items (${items})`, value: rupees(s.items_paise + trade) },
                ...(trade ? [{ label: `Trade discount (Tier ${quote?.mechanic?.tier ?? 1})`, value: <span className="ok-text">− {rupees(trade)}</span> }] : []),
                { label: `Delivery (${quote.groups.length} shipment${quote.groups.length === 1 ? "" : "s"})`, value: s.shipping_paise ? rupees(s.shipping_paise) : "Free" },
                { label: "Includes GST", value: rupees(s.gst_paise), muted: true },
              ]}
              total={{ label: "Total", value: rupees(s.total_paise) }}
            />
            {(mrpSaving > 0 || trade > 0) && (
              <p className="small ok-text">
                {mrpSaving > 0 && trade > 0
                  ? <>You save {rupees(mrpSaving + trade)}: {rupees(mrpSaving)} MRP saving and {rupees(trade)} trade discount.</>
                  : mrpSaving > 0
                    ? <>MRP saving: you pay {rupees(mrpSaving)} less than MRP.</>
                    : <>Trade discount: {rupees(trade)} off list prices.</>}
              </p>
            )}
            <Button to={user ? "/checkout" : "/login?next=/checkout"} variant="primary" size="lg" block iconRight={LuArrowRight} className={quote.groups.length ? "" : "is-disabled"}>
              {user ? "Checkout" : "Sign in to checkout"}
            </Button>
            <p className="xs muted row"><LuLock aria-hidden="true" size={14} /> Prices are confirmed again when you place the order.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
