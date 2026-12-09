import assert from "node:assert/strict";
import { test } from "node:test";
import { carLogoUrl } from "./car-logos.ts";

test("carLogoUrl finds makes by name, including aliases", () => {
  assert.match(carLogoUrl("Tata") ?? "", /\/tata\.png$/);
  assert.match(carLogoUrl("Maruti Suzuki") ?? "", /\/suzuki\.png$/);
  assert.match(carLogoUrl("Force Motors") ?? "", /\/force-motors\.png$/);
  assert.match(carLogoUrl("Mercedes-Benz") ?? "", /\/mercedes-benz\.png$/);
  assert.match(carLogoUrl("Citroën") ?? "", /\/citroen\.png$/);
});

test("carLogoUrl returns null for an unknown make", () => {
  assert.equal(carLogoUrl("Zzqx Motors"), null);
});
