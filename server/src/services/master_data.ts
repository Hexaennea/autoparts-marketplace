// Loads the bundled India master data (vehicles, part categories, part brands) into the database.
//
// * It only ever ADDS what is missing. Nothing an admin created, renamed, reordered or switched off
//   is changed, and nothing is deleted.
// * It is safe to run any number of times: catalogue variants are recognised by variants.catalog_key,
//   makes / models / categories / brands by their slug.
// * Variants that were entered before the catalogue existed (the original demo trims such as
//   "VXi 1.2", or rows an admin typed in) have no catalog_key. Where one of those already covers a
//   catalogue powertrain (same model, fuel, gearbox and engine size over the same years) the
//   catalogue row is skipped, so a car never lists the same choice twice.
//
// ensureMasterData() runs this once per catalogue version when the server starts (app.ts); the
// version is kept in the settings table. `npm run catalog-sync` runs it by hand.

import { type CatalogVariant, indiaVehicles } from "../catalog/india_vehicles.js";
import { INDIA_AFTERMARKET_BRANDS, INDIA_CATEGORIES, INDIA_OEM_BRANDS } from "../catalog/india_taxonomy.js";
import type { Database, Db, Row } from "../db.js";
import { slugify } from "../util.js";
import { TRANSMISSION_LABEL } from "./catalog.js";

/** Bump when the bundled catalogue changes, so running servers pick up the additions on next start. */
export const MASTER_DATA_VERSION = 1;
const VERSION_KEY = "master_data_version";

export interface SyncResult { makes: number; models: number; variants: number; categories: number; brands: number }

function abbr(text: string, n: number): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, n);
}

/** Readable variant code, e.g. MS-SWIF3-12-P-MT-18 (same scheme as the original demo data). */
function variantCodeBase(make: string, model: string, v: CatalogVariant): string {
  const makePart = make.includes(" ") ? make.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase() : abbr(make, 2);
  const genPart = v.generation && /^\d/.test(v.generation) ? abbr(v.generation, 1) : "";
  const trim = abbr(v.name.split(/\s+/)[0] ?? "", 5) || "X";
  return `${makePart}-${abbr(model, 4)}${genPart}-${trim}-${v.fuel[0]!.toUpperCase()}-${TRANSMISSION_LABEL[v.transmission]}-${String(v.yearFrom).slice(2)}`;
}

/** True when a variant without a catalogue key already offers this powertrain for these years. */
function coveredByExisting(v: CatalogVariant, existing: Row[], thisYear: number): boolean {
  const end = v.yearTo ?? thisYear;
  const span = end - v.yearFrom + 1;
  const needed = Math.min(span, Math.max(2, Math.ceil(span / 2)));
  return existing.some((row) => {
    if (row.fuel !== v.fuel || row.transmission !== v.transmission) return false;
    if (row.engine_cc !== null && v.engineCc !== null && Math.abs(Number(row.engine_cc) - v.engineCc) > 5) return false;
    const overlap = Math.min(end, Number(row.year_to ?? thisYear)) - Math.max(v.yearFrom, Number(row.year_from)) + 1;
    return overlap >= needed;
  });
}

async function syncVehicles(db: Db): Promise<Pick<SyncResult, "makes" | "models" | "variants">> {
  const added = { makes: 0, models: 0, variants: 0 };
  const thisYear = new Date().getUTCFullYear();

  const makeIds = new Map<string, number>();
  for (const r of await db.all("SELECT id, name, slug FROM makes")) {
    makeIds.set(String(r.slug), Number(r.id));
    makeIds.set(`name:${String(r.name).toLowerCase()}`, Number(r.id));
  }
  const modelIds = new Map<string, number>();
  for (const r of await db.all("SELECT id, make_id, name, slug FROM models")) {
    modelIds.set(`${r.make_id}:${r.slug}`, Number(r.id));
    modelIds.set(`${r.make_id}:name:${String(r.name).toLowerCase()}`, Number(r.id));
  }
  const keys = new Set<string>();
  const codes = new Set<string>();
  const unkeyed = new Map<number, Row[]>(); // model id -> variants entered without a catalogue key
  for (const r of await db.all("SELECT model_id, code, fuel, transmission, year_from, year_to, engine_cc, catalog_key FROM variants")) {
    codes.add(String(r.code));
    if (r.catalog_key) keys.add(String(r.catalog_key));
    else {
      const list = unkeyed.get(Number(r.model_id)) ?? [];
      list.push(r);
      unkeyed.set(Number(r.model_id), list);
    }
  }

  const rows: unknown[][] = [];
  for (const make of indiaVehicles()) {
    const makeSlug = slugify(make.name);
    let makeId = makeIds.get(makeSlug) ?? makeIds.get(`name:${make.name.toLowerCase()}`);
    if (makeId === undefined) {
      makeId = await db.insert("INSERT INTO makes (name, slug, country) VALUES (?, ?, ?)", [make.name, makeSlug, make.country]);
      makeIds.set(makeSlug, makeId);
      added.makes++;
    }
    for (const model of make.models) {
      const modelSlug = slugify(model.name);
      let modelId = modelIds.get(`${makeId}:${modelSlug}`) ?? modelIds.get(`${makeId}:name:${model.name.toLowerCase()}`);
      if (modelId === undefined) {
        modelId = await db.insert("INSERT INTO models (make_id, name, slug, body_type) VALUES (?, ?, ?, ?)", [makeId, model.name, modelSlug, model.bodyType]);
        modelIds.set(`${makeId}:${modelSlug}`, modelId);
        added.models++;
      }
      const older = unkeyed.get(modelId) ?? [];
      for (const v of model.variants) {
        if (keys.has(v.key) || coveredByExisting(v, older, thisYear)) continue;
        const base = variantCodeBase(make.name, model.name, v);
        let code = base;
        for (let n = 2; codes.has(code); n++) code = `${base}-${n}`;
        codes.add(code);
        keys.add(v.key);
        rows.push([modelId, code, v.name, v.generation, v.yearFrom, v.yearTo, v.fuel, v.transmission, v.engineCc, v.engineCode, v.key]);
      }
    }
  }
  // A few hundred rows per statement keeps this to a handful of round trips.
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await db.execute(
      `INSERT INTO variants (model_id, code, name, generation, year_from, year_to, fuel, transmission, engine_cc, engine_code, catalog_key)
       VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
      chunk.flat(),
    );
  }
  added.variants = rows.length;
  return added;
}

async function syncCategories(db: Db): Promise<number> {
  let added = 0;
  const existing = await db.all("SELECT id, parent_id, slug, position FROM categories");
  const bySlug = new Map(existing.map((r) => [String(r.slug), r]));
  const roots = existing.filter((r) => r.parent_id === null).sort((a, b) => Number(a.position) - Number(b.position));
  const wanted = INDIA_CATEGORIES.map(([name]) => slugify(name));
  // The root order is ours to set only while it is still the order we shipped: every existing
  // group is one of ours and they sit in our relative order. An admin's own order is kept, and
  // new groups then go to the end.
  const known = roots.filter((r) => wanted.includes(String(r.slug)));
  const untouched = known.length === roots.length && known.every((r, i) => i === 0 || wanted.indexOf(String(known[i - 1]!.slug)) < wanted.indexOf(String(r.slug)));
  let nextRoot = roots.reduce((m, r) => Math.max(m, Number(r.position)), -1) + 1;

  for (const [index, [name, icon, children]] of INDIA_CATEGORIES.entries()) {
    const slug = slugify(name);
    let parent = bySlug.get(slug);
    if (!parent) {
      const position = untouched ? index : nextRoot++;
      const id = await db.insert("INSERT INTO categories (name, slug, icon, position) VALUES (?, ?, ?, ?)", [name, slug, icon, position]);
      parent = { id, parent_id: null, slug, position };
      bySlug.set(slug, parent);
      added++;
    } else if (untouched && parent.parent_id === null && Number(parent.position) !== index) {
      await db.execute("UPDATE categories SET position = ? WHERE id = ?", [index, parent.id]);
    }
    let nextChild = existing.filter((r) => r.parent_id === parent!.id).reduce((m, r) => Math.max(m, Number(r.position)), -1) + 1;
    for (const child of children) {
      const childSlug = slugify(child);
      if (bySlug.has(childSlug)) continue;
      const id = await db.insert("INSERT INTO categories (parent_id, name, slug, icon, position) VALUES (?, ?, ?, ?, ?)", [parent.id, child, childSlug, icon, nextChild]);
      bySlug.set(childSlug, { id, parent_id: parent.id, slug: childSlug, position: nextChild++ });
      added++;
    }
  }
  return added;
}

async function syncBrands(db: Db): Promise<number> {
  let added = 0;
  const have = new Set<string>();
  for (const r of await db.all("SELECT name, slug FROM brands")) {
    have.add(String(r.slug));
    have.add(`name:${String(r.name).toLowerCase()}`);
  }
  for (const [names, isOem] of [[INDIA_OEM_BRANDS, true], [INDIA_AFTERMARKET_BRANDS, false]] as const) {
    for (const name of names) {
      const slug = slugify(name);
      if (have.has(slug) || have.has(`name:${name.toLowerCase()}`)) continue;
      await db.insert("INSERT INTO brands (name, slug, is_oem) VALUES (?, ?, ?)", [name, slug, isOem]);
      have.add(slug);
      added++;
    }
  }
  return added;
}

/** Add every missing make, model, variant, category and brand. Run inside a transaction. */
export async function syncMasterData(db: Db): Promise<SyncResult> {
  const vehicles = await syncVehicles(db);
  const categories = await syncCategories(db);
  const brands = await syncBrands(db);
  await db.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [
    VERSION_KEY,
    String(MASTER_DATA_VERSION),
  ]);
  return { ...vehicles, categories, brands };
}

/**
 * Bring the database up to the bundled catalogue version. Returns what was added, or null when it
 * was already current. Several servers starting together take turns (advisory lock), so the
 * catalogue is loaded once.
 */
export async function ensureMasterData(database: Database, opts: { force?: boolean } = {}): Promise<SyncResult | null> {
  const stored = async (db: Db) => Number.parseInt(String((await db.scalar("SELECT value FROM settings WHERE key = ?", [VERSION_KEY])) ?? "0"), 10) || 0;
  if (!opts.force && (await stored(database.reader())) >= MASTER_DATA_VERSION) return null;
  return database.writer(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(727275)");
    if (!opts.force && (await stored(db)) >= MASTER_DATA_VERSION) return null;
    return syncMasterData(db);
  });
}
