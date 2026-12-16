import { useRef, useState } from "react";
import { LuChevronDown, LuChevronUp, LuCornerDownRight, LuImageUp, LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../../lib/api";
import { useChanged } from "../../lib/changed";
import { invalidate, useQuery } from "../../lib/query";
import { useSearchParams } from "../../lib/router";
import type { Brand, Category, Variant } from "../../lib/types";
import { useToast } from "../../state/app";
import { CATEGORY_ART, FALLBACK_ART } from "../../ui/commerce";
import { matchesSearch } from "../../lib/format";
import { Badge, Button, Card, Dialog, ErrorState, Field, FilterBox, NoMatches, PageHeader, SkeletonList, SkeletonTable, Tabs } from "../../ui/core";
import { glyphOf } from "../../lib/partsheets";
import { PartArtDefs, PartThumb } from "../../ui/partart";

interface MakeNode { id: number; name: string; slug: string; country: string | null; is_active: boolean; models: { id: number; make_id: number; name: string; body_type: string; is_active: boolean; variants: Variant[] }[] }

const BODY = ["hatchback", "sedan", "suv", "muv", "pickup", "coupe", "van"];
const COUNTRIES = [
  "India", "Japan", "South Korea", "China", "Germany", "France", "Italy", "United Kingdom",
  "United States", "Sweden", "Czech Republic", "Spain", "Vietnam",
];
const FUEL = ["petrol", "diesel", "cng", "electric", "hybrid"];
const TRANS = ["manual", "automatic", "amt", "cvt", "dct"];

type Editing =
  | { kind: "make"; id?: number; name: string; country: string; is_active: boolean }
  | { kind: "model"; id?: number; make_id: number; name: string; body_type: string; is_active: boolean }
  | { kind: "variant"; id?: number; model_id: number; name: string; generation: string; year_from: string; year_to: string; fuel: string; transmission: string; engine_cc: string; engine_code: string; is_active: boolean };

function Vehicles() {
  const q = useQuery<MakeNode[]>("/api/admin/vehicles");
  const toast = useToast();
  const [edit, setEdit] = useState<Editing | null>(null);
  const { changed: editChanged } = useChanged(edit, edit !== null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [find, setFind] = useState("");
  // Search: a matching make shows all its models, a matching model all its variants; otherwise
  // only the variants that match (by name, code, generation, engine or fuel) are kept.
  const tree = q.data?.flatMap((mk) => {
    if (matchesSearch(find, mk.name)) return [mk];
    const models = mk.models.flatMap((mo) => {
      if (matchesSearch(find, mk.name, mo.name)) return [mo];
      const variants = mo.variants.filter((v) => matchesSearch(find, mk.name, mo.name, v.name, v.code, v.generation, v.engine_code, v.fuel_label, v.transmission_label));
      return variants.length ? [{ ...mo, variants }] : [];
    });
    return models.length ? [{ ...mk, models }] : [];
  });
  const searching = find.trim() !== "";
  // With the full Indian catalogue the tree holds well over a thousand variants, so a make's
  // models are only drawn once that make is opened. A search opens its matches by itself, unless
  // it is so broad that it matches a large part of the catalogue.
  const [openMakes, setOpenMakes] = useState<Set<number>>(new Set());
  const matched = tree?.reduce((n, mk) => n + mk.models.reduce((m, mo) => m + mo.variants.length, 0), 0) ?? 0;
  const autoOpen = searching && matched <= 250;
  const isOpen = (id: number) => autoOpen || openMakes.has(id);
  const toggleMake = (id: number, open: boolean) => setOpenMakes((prev) => {
    if (prev.has(id) === open) return prev;
    const next = new Set(prev);
    if (open) next.add(id); else next.delete(id);
    return next;
  });

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setErrors({});
    try {
      if (edit.kind === "make") {
        const body = { name: edit.name, country: edit.country || null, is_active: edit.is_active };
        await (edit.id ? api.patch(`/api/admin/makes/${edit.id}`, body) : api.post("/api/admin/makes", body));
      } else if (edit.kind === "model") {
        const body = { make_id: edit.make_id, name: edit.name, body_type: edit.body_type, is_active: edit.is_active };
        await (edit.id ? api.patch(`/api/admin/models/${edit.id}`, body) : api.post("/api/admin/models", body));
      } else {
        const body = {
          model_id: edit.model_id, name: edit.name, generation: edit.generation || null, year_from: Number(edit.year_from),
          year_to: edit.year_to ? Number(edit.year_to) : null, fuel: edit.fuel, transmission: edit.transmission,
          engine_cc: edit.engine_cc ? Number(edit.engine_cc) : null, engine_code: edit.engine_code || null, is_active: edit.is_active,
        };
        await (edit.id ? api.patch(`/api/admin/variants/${edit.id}`, body) : api.post("/api/admin/variants", body));
      }
      invalidate("/api/vehicles");
      q.reload();
      toast("Saved.");
      setEdit(null);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };

  const variantEdit = (model_id: number, v?: Variant): Editing => ({
    kind: "variant", id: v?.id, model_id, name: v?.name ?? "", generation: v?.generation ?? "", year_from: String(v?.year_from ?? new Date().getFullYear()),
    year_to: v?.year_to ? String(v.year_to) : "", fuel: v?.fuel ?? "petrol", transmission: v?.transmission ?? "manual",
    engine_cc: v?.engine_cc ? String(v.engine_cc) : "", engine_code: v?.engine_code ?? "", is_active: v?.is_active ?? true,
  });

  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  return (
    <div className="stack">
      <div className="row row--between row--wrap-sm"><p className="small muted">{q.data ? `${q.data.length} makes · ${q.data.reduce((n, mk) => n + mk.models.length, 0)} models · ${q.data.reduce((n, mk) => n + mk.models.reduce((m, mo) => m + mo.variants.length, 0), 0)} variants. ` : ""}Sellers attach parts to these variants. Deactivate rather than delete — existing fitment keeps working.</p><Button variant="primary" icon={LuPlus} onClick={() => setEdit({ kind: "make", name: "", country: "", is_active: true })}>Add make</Button></div>
      <FilterBox value={find} onChange={setFind} placeholder="Search make, model, variant or engine code" />
      {!q.data && <Card><SkeletonList rows={6} /></Card>}
      {tree && tree.length === 0 && <Card><NoMatches query={find} /></Card>}
      <div className="vehicle-tree">
        {tree?.map((mk) => (
          <details key={mk.id} className="card tree-make" open={isOpen(mk.id)} onToggle={(e: { currentTarget: HTMLDetailsElement }) => { if (!autoOpen) toggleMake(mk.id, e.currentTarget.open); }}>
            <summary>
              <span className="grow">{mk.name} <span className="small muted">· {mk.models.length} models · {mk.models.reduce((s, m) => s + m.variants.length, 0)} variants</span></span>
              {!mk.is_active && <Badge>Inactive</Badge>}
              <span className="row" style={{ "--gap": "4px" }} onClick={(e: { preventDefault: () => void }) => e.preventDefault()}>
                <Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setEdit({ kind: "make", id: mk.id, name: mk.name, country: mk.country ?? "", is_active: mk.is_active })}>Edit</Button>
                <Button size="sm" icon={LuPlus} onClick={() => setEdit({ kind: "model", make_id: mk.id, name: "", body_type: "hatchback", is_active: true })}>Model</Button>
              </span>
            </summary>
            {isOpen(mk.id) && mk.models.map((mo) => (
              <div key={mo.id} className="tree-model">
                <div className="row row--between mb-2">
                  <span><strong>{mo.name}</strong> <span className="small muted">{mo.body_type}</span> {!mo.is_active && <Badge>Inactive</Badge>}</span>
                  <span className="row" style={{ "--gap": "4px" }}>
                    <Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setEdit({ kind: "model", id: mo.id, make_id: mk.id, name: mo.name, body_type: mo.body_type, is_active: mo.is_active })}>Edit</Button>
                    <Button size="sm" icon={LuPlus} onClick={() => setEdit(variantEdit(mo.id))}>Variant</Button>
                  </span>
                </div>
                <div className="table-wrap"><table className="table">
                  <thead><tr><th>Variant</th><th>Years</th><th>Engine</th><th>Fuel / gearbox</th><th className="right">Listings</th><th /></tr></thead>
                  <tbody>{mo.variants.map((v) => (
                    <tr key={v.id}>
                      <td className="strong">{v.name}<span className="cell-sub">{v.generation}</span></td><td className="nowrap">{v.years}</td>
                      <td>{v.engine_cc ? `${v.engine_cc} cc` : "—"}<span className="cell-sub">{v.engine_code}</span></td><td>{v.fuel_label} · {v.transmission_label}</td>
                      <td className="right">{v.fitment_count}</td>
                      <td>{!v.is_active && <Badge>Inactive</Badge>} <Button size="sm" variant="ghost" icon={LuPencil} aria-label={`Edit ${v.name}`} onClick={() => setEdit(variantEdit(mo.id, v))} /></td>
                    </tr>
                  ))}</tbody>
                </table></div>
              </div>
            ))}
          </details>
        ))}
      </div>
      <Dialog open={edit !== null} onClose={() => setEdit(null)} title={edit ? `${edit.id ? "Edit" : "Add"} ${edit.kind}` : ""} wide footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" busy={busy} disabled={!edit || (edit.id ? !editChanged : !edit.name.trim())} onClick={() => void save()}>Save</Button></>}>
        {edit && (
          <div className="form-grid">
            <Field label="Name" error={errors.name}>{(p) => <input className="input" {...p} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
            {edit.kind === "make" && <Field label="Country" optional error={errors.country}>{(p) => <select className="select" {...p} value={edit.country} onChange={(e) => setEdit({ ...edit, country: e.target.value })}><option value="">Not set</option>{(edit.country && !COUNTRIES.includes(edit.country) ? [edit.country, ...COUNTRIES] : COUNTRIES).map((c) => <option key={c}>{c}</option>)}</select>}</Field>}
            {edit.kind === "model" && <Field label="Body type" error={errors.body_type}>{(p) => <select className="select" {...p} value={edit.body_type} onChange={(e) => setEdit({ ...edit, body_type: e.target.value })}>{BODY.map((b) => <option key={b}>{b}</option>)}</select>}</Field>}
            {edit.kind === "variant" && (
              <>
                <Field label="Generation" optional error={errors.generation}>{(p) => <input className="input" {...p} placeholder="e.g. 3rd gen" value={edit.generation} onChange={(e) => setEdit({ ...edit, generation: e.target.value })} />}</Field>
                <Field label="From year" error={errors.year_from}>{(p) => <input className="input" {...p} inputMode="numeric" value={edit.year_from} onChange={(e) => setEdit({ ...edit, year_from: e.target.value.replace(/\D/g, "") })} />}</Field>
                <Field label="To year" optional hint="Blank if still on sale" error={errors.year_to}>{(p) => <input className="input" {...p} inputMode="numeric" value={edit.year_to} onChange={(e) => setEdit({ ...edit, year_to: e.target.value.replace(/\D/g, "") })} />}</Field>
                <Field label="Fuel" error={errors.fuel}>{(p) => <select className="select" {...p} value={edit.fuel} onChange={(e) => setEdit({ ...edit, fuel: e.target.value })}>{FUEL.map((f) => <option key={f}>{f}</option>)}</select>}</Field>
                <Field label="Transmission" error={errors.transmission}>{(p) => <select className="select" {...p} value={edit.transmission} onChange={(e) => setEdit({ ...edit, transmission: e.target.value })}>{TRANS.map((t) => <option key={t}>{t}</option>)}</select>}</Field>
                <Field label="Engine (cc)" optional error={errors.engine_cc}>{(p) => <input className="input" {...p} inputMode="numeric" value={edit.engine_cc} onChange={(e) => setEdit({ ...edit, engine_cc: e.target.value.replace(/\D/g, "") })} />}</Field>
                <Field label="Engine code" optional error={errors.engine_code}>{(p) => <input className="input" {...p} value={edit.engine_code} onChange={(e) => setEdit({ ...edit, engine_code: e.target.value })} />}</Field>
              </>
            )}
            <label className="toggle span-2"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />Active (visible in the car selector)</label>
          </div>
        )}
      </Dialog>
    </div>
  );
}

/**
 * Home page tile picture for a top-level category: shows the uploaded picture (or the built-in
 * drawing), with Upload / Remove. Saves straight away, separately from the form's Save button.
 */
function CategoryPicture({ id, slug, image, onChange }: { id: number; slug: string; image: string | null; onChange: (image: string | null) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const done = (next: string | null, message: string) => { invalidate("/api/categories"); invalidate("/api/home"); onChange(next); toast(message); };
  const upload = async (file: File) => {
    setBusy("upload");
    try {
      const r = await api.upload<{ image: string }>(`/api/admin/categories/${id}/image`, file);
      done(r.image, "Picture updated.");
    } catch (err) { toast(errorMessage(err), "bad"); } finally { setBusy(null); if (input.current) input.current.value = ""; }
  };
  const remove = async () => {
    setBusy("remove");
    try { await api.del(`/api/admin/categories/${id}/image`); done(null, "Picture removed. The built-in drawing is back."); }
    catch (err) { toast(errorMessage(err), "bad"); } finally { setBusy(null); }
  };
  return (
    <div className="catpic">
      <span className="catpic__label">Home page picture</span>
      <div className="catpic__row">
        <img className="catpic__img" src={image ?? CATEGORY_ART[slug] ?? FALLBACK_ART} alt="" />
        <div className="stack catpic__side">
          <span className="small muted">{image ? "Your picture." : "Built-in drawing."} JPEG, PNG or WebP, at least 300 × 300 pixels. A 4:3 picture fits the tile best.</span>
          <div className="row" style={{ "--gap": "8px" }}>
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
            <Button size="sm" icon={LuImageUp} busy={busy === "upload"} disabled={busy !== null} onClick={() => input.current?.click()}>{image ? "Change picture" : "Upload picture"}</Button>
            {image && <Button size="sm" variant="ghost" icon={LuTrash2} busy={busy === "remove"} disabled={busy !== null} onClick={() => void remove()}>Remove</Button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Categories() {
  const q = useQuery<Category[]>("/api/admin/categories");
  const toast = useToast();
  const [edit, setEdit] = useState<{ id?: number; name: string; parent_id: string; position: string; is_active: boolean; icon: string; slug: string; image: string | null } | null>(null);
  // The picture uploads on its own, so it doesn't count as an unsaved change.
  const { changed: editChanged } = useChanged(edit && { ...edit, image: undefined }, edit !== null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<Category | null>(null);
  const [busy, setBusy] = useState(false);
  // Groups the admin has opened. The first group starts open; a search opens every group it matches.
  const [opened, setOpened] = useState<Set<number> | null>(null);
  const save = async () => {
    if (!edit) return;
    setErrors({});
    const body = { name: edit.name, parent_id: edit.parent_id ? Number(edit.parent_id) : null, position: Number(edit.position) || 0, is_active: edit.is_active, icon: edit.icon };
    try {
      await (edit.id ? api.patch(`/api/admin/categories/${edit.id}`, body) : api.post("/api/admin/categories", body));
      invalidate("/api/categories"); q.reload(); toast("Saved."); setEdit(null);
      if (body.parent_id) setOpened((o) => new Set([...(o ?? []), body.parent_id!]));
    } catch (err) { if (err instanceof ApiError) setErrors(err.fields); toast(errorMessage(err), "bad"); }
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try { await api.del(`/api/admin/categories/${removing.id}`); invalidate("/api/categories"); q.reload(); toast(`${removing.name} deleted.`); setRemoving(null); }
    catch (err) { toast(errorMessage(err), "bad"); }
    finally { setBusy(false); }
  };
  const [find, setFind] = useState("");
  // A matching group shows all its categories; otherwise only the categories that match.
  const groups = q.data?.flatMap((c) => {
    if (matchesSearch(find, c.name)) return [c];
    const children = c.children.filter((ch) => matchesSearch(find, c.name, ch.name));
    return children.length ? [{ ...c, children }] : [];
  });
  const isOpen = (id: number) => (find.trim() ? true : opened ? opened.has(id) : id === q.data?.[0]?.id);
  const toggle = (id: number) => setOpened((o) => {
    const next = new Set(o ?? (q.data?.[0] ? [q.data[0].id] : []));
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const open = (c?: Category, parent?: number) => setEdit({ id: c?.id, name: c?.name ?? "", parent_id: String(c?.parent_id ?? parent ?? ""), position: String(c?.position ?? 0), is_active: c?.is_active ?? true, icon: c?.icon ?? "box", slug: c?.slug ?? "", image: c?.image ?? null });
  const isGroup = edit ? !edit.parent_id : false;
  return (
    <div className="stack">
      <PartArtDefs />
      <div className="row row--between"><p className="small muted">Groups (Brakes) hold the categories shoppers filter by (Brake Pads).</p><Button variant="primary" icon={LuPlus} onClick={() => open()}>Add group</Button></div>
      <FilterBox value={find} onChange={setFind} placeholder="Search group or category" />
      {groups && groups.length === 0 && <Card><NoMatches query={find} /></Card>}
      {!q.data && [0, 1, 2, 3].map((i) => <Card key={i}><SkeletonList rows={2} trail={false} /></Card>)}
      <div className="catgroups">
        {groups?.map((c) => {
          const expanded = isOpen(c.id);
          return (
            <section key={c.id} className={`catgroup${expanded ? " is-open" : ""}`}>
              <div className="catgroup__head">
                <button type="button" className="catgroup__toggle" aria-expanded={expanded} aria-controls={`catgroup-${c.id}`} onClick={() => toggle(c.id)}>
                  {expanded ? <LuChevronUp aria-hidden="true" /> : <LuChevronDown aria-hidden="true" />}
                  <span className="catgroup__icon"><img src={c.image ?? CATEGORY_ART[c.slug] ?? FALLBACK_ART} alt="" /></span>
                  <span className="catgroup__name">{c.name}</span>
                  <span className="catgroup__count">{c.children.length} {c.children.length === 1 ? "category" : "categories"}</span>
                  {!c.is_active && <Badge>Inactive</Badge>}
                </button>
                <div className="catgroup__actions">
                  <Button size="sm" icon={LuPlus} onClick={() => open(undefined, c.id)}>Add category</Button>
                  <Button size="sm" icon={LuPencil} aria-label={`Edit ${c.name}`} onClick={() => open(c)} />
                  <Button size="sm" icon={LuTrash2} aria-label={`Delete ${c.name}`} onClick={() => setRemoving(c)} />
                </div>
              </div>
              {expanded && (
                <ul className="catgroup__list" id={`catgroup-${c.id}`}>
                  {c.children.length === 0 && <li className="catgroup__empty small muted">No categories yet. Use Add category.</li>}
                  {c.children.map((ch) => (
                    <li key={ch.id} className="catrow">
                      <LuCornerDownRight className="catrow__arrow" aria-hidden="true" />
                      <span className="catrow__icon"><PartThumb name={glyphOf(ch.slug)} size={30} /></span>
                      <span className="catrow__name">{ch.name}</span>
                      {!ch.is_active && <Badge>Inactive</Badge>}
                      <span className="catrow__count small muted">{ch.product_count} live</span>
                      <Button size="sm" icon={LuPencil} aria-label={`Edit ${ch.name}`} onClick={() => open(ch)} />
                      <Button size="sm" icon={LuTrash2} aria-label={`Delete ${ch.name}`} onClick={() => setRemoving(ch)} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      <Dialog open={edit !== null} onClose={() => setEdit(null)} title={edit?.id ? (isGroup ? "Edit group" : "Edit category") : (isGroup ? "Add group" : "Add category")} footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" disabled={!edit || (edit.id ? !editChanged : !edit.name.trim())} onClick={() => void save()}>Save</Button></>}>
        {edit && (
          <div className="stack">
            <Field label="Name" error={errors.name}>{(p) => <input className="input" {...p} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
            <Field label="Group" error={errors.parent_id}>{(p) => <select className="select" {...p} value={edit.parent_id} onChange={(e) => setEdit({ ...edit, parent_id: e.target.value })}><option value="">None (this is a group)</option>{q.data?.filter((c) => c.id !== edit.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>
            <Field label="Sort position" error={errors.position}>{(p) => <input className="input" {...p} inputMode="numeric" value={edit.position} onChange={(e) => setEdit({ ...edit, position: e.target.value.replace(/\D/g, "") })} />}</Field>
            <label className="toggle"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />Active</label>
            {edit.id && !edit.parent_id && (
              <CategoryPicture id={edit.id} slug={edit.slug} image={edit.image} onChange={(image) => { setEdit((e) => (e ? { ...e, image } : e)); q.reload(); }} />
            )}
          </div>
        )}
      </Dialog>
      <Dialog open={removing !== null} onClose={() => setRemoving(null)} title={`Delete ${removing?.name ?? ""}?`} footer={<><Button variant="ghost" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" busy={busy} onClick={() => void remove()}>Delete</Button></>}>
        <p className="small">
          {removing && removing.parent_id === null && removing.children.length > 0
            ? `This group still has ${removing.children.length} ${removing.children.length === 1 ? "category" : "categories"}. Delete or move them first.`
            : "This can't be undone. A category that listings use can't be deleted; switch it off with Edit instead."}
        </p>
      </Dialog>
    </div>
  );
}

function Brands() {
  const q = useQuery<Brand[]>("/api/admin/brands");
  const toast = useToast();
  const [edit, setEdit] = useState<{ id?: number; name: string; is_oem: boolean; is_active: boolean } | null>(null);
  const { changed: editChanged } = useChanged(edit, edit !== null);
  const [error, setError] = useState<string | undefined>();
  const [find, setFind] = useState("");
  const brands = q.data?.filter((b) => matchesSearch(find, b.name, b.is_oem ? "oem" : "aftermarket"));
  const save = async () => {
    if (!edit) return;
    setError(undefined);
    const body = { name: edit.name, is_oem: edit.is_oem, is_active: edit.is_active };
    try { await (edit.id ? api.patch(`/api/admin/brands/${edit.id}`, body) : api.post("/api/admin/brands", body)); invalidate("/api/brands"); q.reload(); toast("Saved."); setEdit(null); }
    catch (err) { setError(err instanceof ApiError ? err.fields.name ?? err.message : errorMessage(err)); }
  };
  return (
    <div className="stack">
      <div className="row row--between"><p className="small muted">Only vehicle-maker (OEM) brands can be listed as “OEM genuine”.</p><Button variant="primary" icon={LuPlus} onClick={() => setEdit({ name: "", is_oem: false, is_active: true })}>Add brand</Button></div>
      <Card>
        <div className="toolbar"><FilterBox value={find} onChange={setFind} placeholder="Search brand" /></div>
        {!q.data && <SkeletonTable rows={6} cols={5} />}
        {brands && brands.length === 0 && <NoMatches query={find} />}
        {brands && brands.length > 0 && <div className="table-wrap"><table className="table">
          <thead><tr><th>Brand</th><th>Type</th><th className="right">Listings</th><th>Status</th><th /></tr></thead>
          <tbody>{brands.map((b) => <tr key={b.id}><td className="strong">{b.name}</td><td>{b.is_oem ? <Badge kind="oem">OEM</Badge> : "Aftermarket"}</td><td className="right">{b.product_count}</td><td>{b.is_active ? <Badge kind="ok">Active</Badge> : <Badge>Inactive</Badge>}</td><td><Button size="sm" variant="ghost" icon={LuPencil} onClick={() => setEdit({ id: b.id, name: b.name, is_oem: b.is_oem, is_active: b.is_active ?? true })}>Edit</Button></td></tr>)}</tbody>
        </table></div>}
      </Card>
      <Dialog open={edit !== null} onClose={() => setEdit(null)} title={edit?.id ? "Edit brand" : "Add brand"} footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" disabled={!edit || (edit.id ? !editChanged : !edit.name.trim())} onClick={() => void save()}>Save</Button></>}>
        {edit && <div className="stack">
          <Field label="Name" error={error}>{(p) => <input className="input" {...p} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
          <label className="toggle"><input type="checkbox" checked={edit.is_oem} onChange={(e) => setEdit({ ...edit, is_oem: e.target.checked })} />Vehicle maker (OEM)</label>
          <label className="toggle"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />Active</label>
        </div>}
      </Dialog>
    </div>
  );
}

export function CatalogPage() {
  const [params, update] = useSearchParams();
  const tab = (params.get("tab") ?? "vehicles") as "vehicles" | "categories" | "brands";
  return (
    <>
      <PageHeader title="Vehicles &amp; catalogue" />
      <Tabs label="Catalogue" value={tab} onChange={(t) => update({ tab: t === "vehicles" ? null : t })} items={[{ value: "vehicles", label: "Vehicles" }, { value: "categories", label: "Categories" }, { value: "brands", label: "Brands" }]} />
      <div className="mt-5">
        {tab === "vehicles" && <Vehicles />}
        {tab === "categories" && <Categories />}
        {tab === "brands" && <Brands />}
      </div>
    </>
  );
}
