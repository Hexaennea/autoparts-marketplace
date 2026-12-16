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

test("return parcel statuses map to return stages", async () => {
  const { returnStage } = await import("../src/services/shipping.js");
  assert.equal(returnStage("PICKUP SCHEDULED"), "booked");
  assert.equal(returnStage("Out For Pickup"), "out_for_pickup");
  assert.equal(returnStage("PICKED UP"), "picked_up");
  assert.equal(returnStage("IN TRANSIT"), "in_transit");
  assert.equal(returnStage("OUT FOR DELIVERY"), "in_transit");
  assert.equal(returnStage("DELIVERED"), "arrived");
  assert.equal(returnStage("RETURN DELIVERED"), "arrived");
  assert.equal(returnStage("RTO DELIVERED"), "arrived");
  assert.equal(returnStage("UNDELIVERED"), "failed");
  assert.equal(returnStage("PICKUP FAILED"), "failed");
  assert.equal(returnStage("CANCELED"), "cancelled");
});
