// The bundled India catalogue: the data itself, loading it, and how search treats the new models.
import assert from "node:assert/strict";
import { test } from "node:test";
import { indiaVehicles, parseVehicles } from "../src/catalog/india_vehicles.js";
import { INDIA_AFTERMARKET_BRANDS, INDIA_CATEGORIES, INDIA_MAKE_OEM, INDIA_OEM_BRANDS } from "../src/catalog/india_taxonomy.js";
import { VEHICLES } from "../src/seed_data.js";
import { ensureMasterData, syncMasterData } from "../src/services/master_data.js";
import { detectModel } from "../src/services/search.js";
import { slugify } from "../src/util.js";
import { type TestEnv, setup } from "./helpers.js";

async function withEnv(fn: (env: TestEnv) => Promise<void>) {
  const env = await setup();
  try {
    await fn(env);
  } finally {
    await env.close();
  }
}

const unique = (values: string[]) => new Set(values).size === values.length;

test("the vehicle catalogue is well formed", () => {
  const makes = indiaVehicles();
  assert.ok(makes.length >= 40, "all the makes sold in India");
  assert.ok(unique(makes.map((m) => slugify(m.name))));
  let variants = 0;
  for (const make of makes) {
    assert.ok(unique(make.models.map((m) => slugify(m.name))), `${make.name}: two models would share a web address`);
    for (const model of make.models) {
      for (const v of model.variants) {
        variants++;
        assert.ok(v.name.length >= 1 && v.name.length <= 80, `${make.name} ${model.name}: ${v.name}`);
        assert.ok(v.yearFrom >= 1950 && (v.yearTo === null || v.yearTo >= v.yearFrom));
        assert.ok(v.yearTo === null || v.yearTo <= 2026, `${make.name} ${model.name} ${v.name} ends in the future`);
        assert.ok(v.fuel === "electric" ? v.engineCc === null : (v.engineCc ?? 0) >= 200, `${make.name} ${model.name} ${v.name}: engine size`);
        assert.ok((v.generation ?? "").length <= 40 && (v.engineCode ?? "").length <= 30);
      }
    }
  }
  assert.ok(variants > 1200);
  // Every car the original demo data had is still in the catalogue.
  for (const [make, , models] of VEHICLES) {
    const found = makes.find((m) => m.name === make);
    assert.ok(found, make);
    for (const [model] of models) assert.ok(found.models.some((m) => m.name === model), `${make} ${model}`);
  }
  for (const make of Object.keys(INDIA_MAKE_OEM)) assert.ok(makes.some((m) => m.name === make), make);
  for (const brand of Object.values(INDIA_MAKE_OEM)) assert.ok(INDIA_OEM_BRANDS.includes(brand), brand);
});

test("the text format rejects mistakes instead of loading them", () => {
  const ok = "= Test | India\n# Car | sedan\n- | 2020- | 1.2, P, M/AMT, 1197, K12N; 1.2 CNG, C, M, 1197, K12N, 2022-";
  const [make] = parseVehicles(ok);
  assert.deepEqual(make!.models[0]!.variants.map((v) => `${v.name}|${v.fuel}|${v.transmission}|${v.yearFrom}`), [
    "1.2|petrol|manual|2020", "1.2|petrol|amt|2020", "1.2 CNG|cng|manual|2022",
  ]);
  for (const bad of [
    "# Car | sedan", // model before a make
    "= Test | India\n# Car | spaceship\n- | 2020- | 1.2, P, M, 1197", // unknown body type
    "= Test | India\n# Car | sedan\n- | 2020- | 1.2, X, M, 1197", // unknown fuel
    "= Test | India\n# Car | sedan\n- | 2020- | 1.2, P, Z, 1197", // unknown gearbox
    "= Test | India\n# Car | sedan\n- | 2020-2019 | 1.2, P, M, 1197", // ends before it starts
    "= Test | India\n# Car | sedan\n- | 2020- | 1.2, P, M, 1197; 1.2, P, M, 1197", // same powertrain twice
    "= Test | India\n# Car | sedan", // model with nothing in it
  ]) assert.throws(() => parseVehicles(bad), bad);
});

test("categories and brands have no duplicates", () => {
  const slugs = INDIA_CATEGORIES.flatMap(([name, , children]) => [name, ...children]).map((n) => slugify(n));
  assert.ok(unique(slugs), "two categories would share a web address");
  assert.ok(INDIA_CATEGORIES.length >= 15);
  assert.ok(unique([...INDIA_OEM_BRANDS, ...INDIA_AFTERMARKET_BRANDS].map((n) => slugify(n))));
});

test("loading the catalogue adds what is missing, once, and leaves existing rows alone", () =>
  withEnv(async (env) => {
    const count = async (table: string) => Number(await env.db.scalar(`SELECT COUNT(*) FROM ${table}`));
    const before = { makes: await count("makes"), models: await count("models"), variants: await count("variants"), categories: await count("categories"), brands: await count("brands") };
    assert.ok(before.makes >= 40 && before.variants > 1200 && before.categories > 150 && before.brands > 150);

    // Already loaded (the seed did it): starting the server again adds nothing.
    assert.equal(await ensureMasterData(env.database), null);
    const again = await env.database.writer((db) => syncMasterData(db));
    assert.deepEqual(again, { makes: 0, models: 0, variants: 0, categories: 0, brands: 0 });

    // The demo trims are kept and not doubled by a catalogue row for the same engine and years.
    const swift2019 = await env.db.all(
      `SELECT v.name, v.catalog_key FROM variants v JOIN models mo ON mo.id = v.model_id
       WHERE mo.name = 'Swift' AND v.fuel = 'petrol' AND v.year_from <= 2019 AND COALESCE(v.year_to, 9999) >= 2019`,
    );
    assert.ok(swift2019.length > 0 && swift2019.every((v) => v.catalog_key === null), "only the trims for a 2019 petrol Swift");
    assert.ok(Number(await env.db.scalar("SELECT COUNT(*) FROM variants v JOIN models mo ON mo.id = v.model_id WHERE mo.name = 'Swift' AND v.fuel = 'diesel'")) >= 3);

    // An admin renames a catalogue variant and removes a make and a category: nothing comes back
    // doubled, and what was removed is added again only by an explicit re-run.
    const renamed = Number(await env.db.scalar("SELECT id FROM variants WHERE catalog_key IS NOT NULL ORDER BY id LIMIT 1"));
    await env.db.execute("UPDATE variants SET name = 'Renamed by admin' WHERE id = ?", [renamed]);
    await env.db.execute("UPDATE categories SET position = 99 WHERE slug = 'brakes'"); // admin moved Brakes to the end
    await env.db.execute("DELETE FROM variants WHERE model_id IN (SELECT mo.id FROM models mo JOIN makes mk ON mk.id = mo.make_id WHERE mk.name = 'Opel')");
    await env.db.execute("DELETE FROM models WHERE make_id IN (SELECT id FROM makes WHERE name = 'Opel')");
    await env.db.execute("DELETE FROM makes WHERE name = 'Opel'");
    await env.db.execute("DELETE FROM categories WHERE slug = 'ev-chargers-cables'");
    const forced = (await ensureMasterData(env.database, { force: true }))!;
    assert.equal(forced.makes, 1);
    assert.equal(forced.models, 2);
    assert.equal(forced.categories, 1);
    assert.equal(await env.db.scalar("SELECT name FROM variants WHERE id = ?", [renamed]), "Renamed by admin");
    assert.equal(Number(await env.db.scalar("SELECT position FROM categories WHERE slug = 'brakes'")), 99, "an admin's order is kept");
    assert.deepEqual({ makes: await count("makes"), models: await count("models"), variants: await count("variants"), categories: await count("categories"), brands: await count("brands") }, before);
    assert.equal(Number(await env.db.scalar("SELECT COUNT(*) FROM (SELECT code FROM variants GROUP BY code HAVING COUNT(*) > 1) d")), 0);
  }));

test("a fresh database gets the groups in catalogue order", () =>
  withEnv(async (env) => {
    const roots = (await env.db.all("SELECT name FROM categories WHERE parent_id IS NULL ORDER BY position, name")).map((r) => r.name);
    assert.deepEqual(roots, INDIA_CATEGORIES.map(([name]) => name));
    const brakes = (await env.db.all("SELECT c.name FROM categories c JOIN categories p ON p.id = c.parent_id WHERE p.slug = 'brakes' ORDER BY c.position")).map((r) => r.name);
    assert.deepEqual(brakes.slice(0, 4), ["Brake Pads", "Brake Discs", "Brake Shoes", "Brake Fluid"]);
  }));

test("search: a parts word that is also a model name is not taken for the car", () =>
  withEnv(async (env) => {
    const model = async (q: string) => (await detectModel(env.db, q))[0]?.name ?? null;
    assert.equal(await model("spark plug"), null);
    assert.equal(await model("wheel bolt m12"), null);
    assert.equal(await model("crankshaft oil seal"), null);
    assert.equal(await model("uno minda horn"), null);
    assert.equal(await model("xenon bulb"), null);
    assert.equal(await model("coolant 800 ml"), null);
    assert.equal(await model("chevrolet spark clutch plate"), "Spark");
    assert.equal(await model("tata bolt brake pads"), "Bolt");
    assert.equal(await model("maruti 800 clutch cable"), "800");
    assert.equal(await model("swift brake pads"), "Swift");
    assert.equal(await model("grand i10 nios air filter"), "Grand i10 Nios");
    assert.equal(await model("honda city oil filter"), "City");
    const [detected, rest] = await detectModel(env.db, "chevrolet spark clutch plate");
    assert.equal(detected?.make, "Chevrolet");
    assert.equal(rest, "clutch plate");
  }));
