import assert from "node:assert/strict";
import { test } from "node:test";
import { pickupName } from "../src/services/shipping.js";
import { courierStage, courierStatusLabel } from "../src/services/shiprocket.js";

test("courier statuses map to stages", () => {
  assert.equal(courierStage("DELIVERED"), "delivered");
  assert.equal(courierStage("Out For Delivery"), "out_for_delivery");
  assert.equal(courierStage("PICKED UP"), "picked_up");
  assert.equal(courierStage("IN TRANSIT"), "in_transit");
  assert.equal(courierStage("Reached at Destination Hub"), "in_transit");
  assert.equal(courierStage("PICKUP SCHEDULED"), "booked");
  assert.equal(courierStage("AWB ASSIGNED"), "booked");
  assert.equal(courierStage("UNDELIVERED"), "failed");
  assert.equal(courierStage("RTO INITIATED"), "rto");
  assert.equal(courierStage("RTO DELIVERED"), "rto");
  assert.equal(courierStage("CANCELED"), "cancelled");
});

test("status label and pickup name", () => {
  assert.equal(courierStatusLabel("OUT FOR DELIVERY"), "Out for delivery");
  assert.equal(courierStatusLabel(null), null);
  assert.equal(pickupName(12, "Lakshmi Auto Spares & Co."), "PZ12-Lakshmi-Auto-Spares-Co");
  assert.ok(pickupName(7, "A very long shop name that keeps going and going").length <= 36);
  assert.equal(pickupName(3, "***"), "PZ3-shop");
});
