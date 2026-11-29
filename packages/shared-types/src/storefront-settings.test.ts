import { describe, expect, it } from "vitest";
import { gatewayChargesIn, gatewayServesCountry, PAYMENT_GATEWAY_CATALOG } from "./payment-gateways.js";
import { resolveStorefrontSettings } from "./storefront.js";

describe("checkout settings", () => {
  it("defaults to no advance and every online gateway off", () => {
    const { checkout } = resolveStorefrontSettings({});
    expect(checkout.cod).toMatchObject({ enabled: true, advance: "off", advanceVia: "bkash" });
    expect(checkout.bkash.enabled).toBe(false);
    expect(checkout.sslcommerz.enabled).toBe(false);
  });

  it("keeps a shop's advance saved when it was bKash's own setting", () => {
    const { checkout } = resolveStorefrontSettings({ checkout: { bkash: { enabled: true, codAdvance: "delivery" } } });
    expect(checkout.cod).toMatchObject({ advance: "delivery", advanceVia: "bkash" });
    expect(checkout.bkash).toEqual({ enabled: true });
  });

  it("lets a newer COD setting win over the old one", () => {
    const { checkout } = resolveStorefrontSettings({
      checkout: { bkash: { enabled: true, codAdvance: "delivery" }, cod: { enabled: true, maxTotal: "500.00", advance: "off", advanceVia: "sslcommerz" } },
    });
    expect(checkout.cod).toMatchObject({ advance: "off", advanceVia: "sslcommerz", maxTotal: "500.00" });
  });
});

describe("payment gateway catalogue", () => {
  it("labels where a gateway works without locking it away", () => {
    expect(gatewayServesCountry(PAYMENT_GATEWAY_CATALOG.sslcommerz, "BD")).toBe(true);
    expect(gatewayServesCountry(PAYMENT_GATEWAY_CATALOG.sslcommerz, "AE")).toBe(false);
    expect(gatewayServesCountry(PAYMENT_GATEWAY_CATALOG.stripe, "BD")).toBe(false);
    expect(gatewayServesCountry(PAYMENT_GATEWAY_CATALOG.cod, "BD")).toBe(true);
  });

  it("knows which currencies each one charges in", () => {
    expect(gatewayChargesIn(PAYMENT_GATEWAY_CATALOG.sslcommerz, "BDT")).toBe(true);
    expect(gatewayChargesIn(PAYMENT_GATEWAY_CATALOG.bkash, "AED")).toBe(false);
    expect(gatewayChargesIn(PAYMENT_GATEWAY_CATALOG.stripe, "AED")).toBe(true);
  });
});
