import { useState } from "react";
import { LuCar, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import wishArt from "../../assets/art/wishlist-empty.gif";
import wishArtStill from "../../assets/art/wishlist-empty-still.png";
import { api, ApiError, errorMessage } from "../../lib/api";
import { useChanged } from "../../lib/changed";
import { useQuery } from "../../lib/query";
import { Link, useSearchParams } from "../../lib/router";
import type { Address, GarageEntry, Order, Paged, ProductCard, User } from "../../lib/types";
import { useAuth, useConfig, useToast, useVehicle } from "../../state/app";
import { ProductGrid } from "../../ui/commerce";
import { Badge, Button, Card, Dialog, Empty, Field, PageHeader, SkeletonCards, SkeletonList, Tabs } from "../../ui/core";
import { PasswordInput } from "./Auth";
import { MyCarDialog } from "../../ui/vehicle";
import { AddressForm } from "./AddressForm";
import { useWishlist } from "./wishlist";

type Tab = "profile" | "addresses" | "garage" | "wishlist" | "security";

function Profile() {
  const { user, setSession } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ full_name: user?.full_name ?? "", phone: user?.phone ?? "" });
  const { changed, reset } = useChanged(form);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      const updated = await api.patch<User>("/api/me", { full_name: form.full_name, phone: form.phone || null });
      const session = await api.get<{ csrf: string }>("/api/auth/session");
      setSession({ user: updated, csrf: session.csrf });
      reset(form);
      toast("Profile saved.");
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };
  return (
    <Card title="Profile" pad>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Full name" error={errors.full_name}>{(p) => <input className="input" {...p} value={form.full_name} maxLength={80} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />}</Field>
        <Field label="Mobile number" optional error={errors.phone}>{(p) => <input className="input" {...p} type="tel" value={form.phone} maxLength={20} onChange={(e) => setForm({ ...form, phone: e.target.value })} />}</Field>
        <Field label="Email" hint="Contact support to change your sign-in email.">{(p) => <input className="input" {...p} value={user?.email ?? ""} disabled />}</Field>
        <div className="span-2"><Button type="submit" variant="primary" busy={busy} disabled={!changed}>Save changes</Button></div>
      </form>
    </Card>
  );
}

/** Orders by status, from the same counts as the tabs on the orders page. */
const ORDER_STATUS_ROWS: { key: string; label: string }[] = [
  { key: "awaiting_payment", label: "Awaiting payment" },
  { key: "active", label: "In progress" },
  { key: "delivered", label: "Delivered" },
  { key: "returns", label: "Returns" },
  { key: "cancelled", label: "Cancelled" },
];

function OrdersOverview() {
  const orders = useQuery<Paged<Order> & { counts: Record<string, number> }>("/api/orders", { per_page: 1 });
  const c = orders.data?.counts;
  return (
    <Card title="Orders" actions={<Link to="/orders" className="small">View all orders</Link>} pad>
      {!c && orders.loading && <SkeletonList rows={3} />}
      {c && (c.all ?? 0) === 0 && <p className="muted">You haven't placed any orders yet.</p>}
      {c && (c.all ?? 0) > 0 && (
        <dl className="summary">
          {ORDER_STATUS_ROWS.filter((r) => r.key !== "awaiting_payment" || (c[r.key] ?? 0) > 0).map((r) => (
            <div key={r.key} className="summary__row">
              <dt><Link to={`/orders?status=${r.key}`}>{r.label}</Link></dt>
              <dd>{c[r.key] ?? 0}</dd>
            </div>
          ))}
          <div className="summary__row summary__total"><dt>All orders</dt><dd>{c.all}</dd></div>
        </dl>
      )}
    </Card>
  );
}

function Addresses() {
  const list = useQuery<Address[]>("/api/me/addresses");
  const toast = useToast();
  const [editing, setEditing] = useState<Address | "new" | null>(null);
  const { max_addresses } = useConfig();
  const saved = list.data?.length ?? 0;
  const atLimit = saved >= max_addresses;
  const remove = async (a: Address) => {
    try { await api.del(`/api/me/addresses/${a.id}`); list.reload(); toast("Address removed."); } catch (err) { toast(errorMessage(err), "bad"); }
  };
  return (
    <Card
      title="Addresses"
      actions={<>
        {list.data && <span className="small muted nowrap">{saved} of {max_addresses} saved</span>}
        <Button size="sm" icon={LuPlus} onClick={() => setEditing("new")} disabled={!list.data || atLimit}>Add address</Button>
      </>}
      pad
    >
      {list.data?.length === 0 && <p className="muted">No saved addresses yet. You can save up to {max_addresses}.</p>}
      {list.data && atLimit && <p className="small muted" style={{ marginBottom: 12 }}>You've saved the maximum of {max_addresses} addresses. Edit one, or remove one to add a new address.</p>}
      {!list.data && list.loading && <SkeletonCards count={2} grid />}
      <div className="address-grid">
        {list.data?.map((a) => (
          <div key={a.id} className="address-card">
            <div className="row row--between"><strong>{a.full_name}</strong>{a.is_default && <Badge kind="info" plain>Default</Badge>}</div>
            <p className="small">{a.line1}{a.line2 ? `, ${a.line2}` : ""}{a.landmark ? ` (near ${a.landmark})` : ""}<br />{a.city}, {a.state} {a.pincode}<br /><span className="muted">{a.phone}</span></p>
            <div className="row">
              <Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setEditing(a)}>Edit</Button>
              <Button size="sm" variant="ghost" icon={LuTrash2} onClick={() => void remove(a)}>Remove</Button>
            </div>
          </div>
        ))}
      </div>
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "New address" : "Edit address"} wide>
        {editing !== null && <AddressForm initial={editing === "new" ? undefined : editing} onSaved={() => { setEditing(null); list.reload(); }} />}
      </Dialog>
    </Card>
  );
}

function Garage() {
  const list = useQuery<GarageEntry[]>("/api/me/garage");
  const { vehicle, setVehicle } = useVehicle();
  const [open, setOpen] = useState(false);
  const remove = async (id: number) => list.mutate(await api.del<GarageEntry[]>(`/api/me/garage/${id}`));
  return (
    <Card title="My garage" actions={<Button size="sm" icon={LuPlus} onClick={() => setOpen(true)}>Add a car</Button>} pad>
      {list.data?.length === 0 && <p className="muted">Save the cars you buy parts for and switch between them in one tap.</p>}
      {!list.data && list.loading && <SkeletonList rows={2} lead />}
      <ul className="garage-list garage-list--page">
        {list.data?.map((g) => {
          const current = vehicle?.variant.id === g.variant.id && vehicle.year === g.year;
          return (
            <li key={g.id} className={current ? "is-current" : ""}>
              <LuCar aria-hidden="true" />
              <div className="grow">
                {g.nickname && <div className="micro">{g.nickname}</div>}
                <strong>{g.variant.make} {g.variant.model} {g.variant.name}</strong><div className="small muted">{g.year} · {g.variant.fuel_label} · {g.variant.transmission_label}{g.variant.engine_cc ? ` · ${g.variant.engine_cc} cc` : ""}</div></div>
              {current ? <Badge kind="ok">Shopping for this car</Badge> : <Button size="sm" onClick={() => setVehicle({ variant: g.variant, year: g.year })}>Shop for this car</Button>}
              <Button size="sm" variant="ghost" icon={LuTrash2} aria-label={`Remove ${g.label}`} onClick={() => void remove(g.id)} />
            </li>
          );
        })}
      </ul>
      <MyCarDialog open={open} onClose={() => { setOpen(false); list.reload(); }} />
    </Card>
  );
}

function Wishlist() {
  const list = useQuery<ProductCard[]>("/api/me/wishlist");
  const wish = useWishlist();
  // Saved parts the list leaves out because the seller took them down.
  const shown = new Set((list.data ?? []).map((p) => p.id));
  const hidden = list.data ? [...wish.ids].filter((id) => !shown.has(id)).length : 0;
  const note = hidden > 0 && <p className="small muted">{hidden} saved part{hidden === 1 ? " is" : "s are"} no longer available.</p>;
  if (list.data?.length === 0) {
    // The parts-in-a-box animation loops; people who ask for less motion get its first frame.
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    return <Card pad className="wish-empty"><Empty art={still ? wishArtStill : wishArt} title={hidden > 0 ? "None of your saved parts are on sale now" : "Nothing saved yet"} action={<Button to="/search">Browse parts</Button>}>Tap the heart on any part to keep it here.</Empty>{note}</Card>;
  }
  return (
    <div className="stack" style={{ "--gap": "12px" }}>
      {note}
      <ProductGrid products={list.data?.filter((p) => wish.ids.has(p.id) || !wish.ids.size)} loading={list.loading} wishlist={wish.ids} onWish={wish.toggle} skeletons={4} />
    </div>
  );
}

function Security() {
  const toast = useToast();
  const [form, setForm] = useState({ current_password: "", new_password: "", confirm_password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setErrors({});
    // Checked here only: the server gets the current and new password, as before. An empty box
    // gets its own message; "don't match" is only for two different passwords.
    const problems: Record<string, string> = {};
    if (!form.current_password) problems.current_password = "Current password can't be empty.";
    if (!form.new_password) problems.new_password = "New password can't be empty.";
    if (!form.confirm_password) problems.confirm_password = "Type the new password again.";
    else if (form.new_password && form.confirm_password !== form.new_password) problems.confirm_password = "The two passwords don't match.";
    if (Object.keys(problems).length) {
      setErrors(problems);
      return;
    }
    setBusy(true);
    try {
      await api.post("/api/auth/password", { current_password: form.current_password, new_password: form.new_password });
      setForm({ current_password: "", new_password: "", confirm_password: "" });
      toast("Password changed. Other devices have been signed out.");
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };
  return (
    <Card title="Password" pad>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="span-2 account-pw__current">
          <Field label="Current password" error={errors.current_password}>{(p) => <PasswordInput {...p} required={false} autoComplete="current-password" value={form.current_password} onChange={(v) => setForm({ ...form, current_password: v })} />}</Field>
        </div>
        <Field label="New password" error={errors.new_password} hint="6 to 12 characters.">{(p) => <PasswordInput {...p} required={false} autoComplete="new-password" value={form.new_password} onChange={(v) => setForm({ ...form, new_password: v })} />}</Field>
        <Field label="Confirm new password" error={errors.confirm_password}>{(p) => <PasswordInput {...p} required={false} autoComplete="new-password" value={form.confirm_password} onChange={(v) => { setForm({ ...form, confirm_password: v }); setErrors((x) => ({ ...x, confirm_password: "" })); }} />}</Field>
        <div className="span-2"><Button type="submit" variant="primary" busy={busy}>Change password</Button></div>
      </form>
    </Card>
  );
}

export function AccountPage() {
  const [params, update] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "profile";
  return (
    <div className="container page">
      <PageHeader title="Your account" />
      <Tabs<Tab>
        label="Account sections"
        value={tab}
        onChange={(t) => update({ tab: t === "profile" ? null : t })}
        items={[
          { value: "profile", label: "Profile" }, { value: "addresses", label: "Addresses" }, { value: "garage", label: "My garage" },
          { value: "wishlist", label: "Wishlist" }, { value: "security", label: "Security" },
        ]}
      />
      <div className="account-body">
        {tab === "profile" && <div className="stack" style={{ "--gap": "16px" }}><OrdersOverview /><Profile /></div>}
        {tab === "addresses" && <Addresses />}
        {tab === "garage" && <Garage />}
        {tab === "wishlist" && <Wishlist />}
        {tab === "security" && <Security />}
      </div>
    </div>
  );
}
