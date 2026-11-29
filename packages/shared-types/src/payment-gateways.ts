/**
 * Every way a shop can take money online or at the door, labelled by the
 * countries it works in. A business may sell in several countries, so any
 * gateway can be connected and switched on wherever the shop is based; the
 * labels say where each one works and which currency it charges in, and the
 * shop's own country only decides what is listed first. `available: false` is
 * on the roadmap: shown, so the shop knows it is coming, but not connectable.
 *
 * The code is what a gateway is called everywhere: `storefront_payment_accounts.provider`
 * for the ones with a merchant account, `settings.checkout.<code>` for its switch.
 */
export const PAYMENT_GATEWAY_CODES = ["cod", "stripe", "bkash", "nagad", "sslcommerz", "tabby", "tamara"] as const;
export type PaymentGatewayCode = (typeof PAYMENT_GATEWAY_CODES)[number];

export type PaymentGatewayKind = "cash" | "card" | "wallet" | "aggregator" | "bnpl";

export const PAYMENT_GATEWAY_KIND_LABELS: Record<PaymentGatewayKind, string> = {
  cash: "Cash",
  card: "Cards",
  wallet: "Mobile wallet",
  aggregator: "Cards + wallets",
  bnpl: "Buy now, pay later",
};

export interface PaymentGatewayDefinition {
  code: PaymentGatewayCode;
  name: string;
  kind: PaymentGatewayKind;
  /** ISO 3166-1 alpha-2 codes where a shop can open a merchant account, or "any". */
  countries: readonly string[] | "any";
  /** Countries where it does not open merchant accounts, though `countries` is "any". */
  excludes?: readonly string[];
  /** Currencies it charges in, or "any". */
  currencies: readonly string[] | "any";
  /** What the shopper gets, in a few words. */
  offers: string;
  /** Needs the shop's own merchant account connected before it can be offered. */
  needsAccount: boolean;
  /** Built in this version of the platform. */
  available: boolean;
}

export const PAYMENT_GATEWAY_CATALOG: Record<PaymentGatewayCode, PaymentGatewayDefinition> = {
  cod: {
    code: "cod",
    name: "Cash on delivery",
    kind: "cash",
    countries: "any",
    currencies: "any",
    offers: "Pay the driver on delivery, or at the counter for pickup",
    needsAccount: false,
    available: true,
  },
  stripe: {
    code: "stripe",
    name: "Stripe",
    kind: "card",
    countries: "any",
    // Stripe does not open merchant accounts in Bangladesh.
    excludes: ["BD"],
    currencies: "any",
    offers: "Visa, Mastercard, Apple Pay, Google Pay",
    needsAccount: true,
    available: true,
  },
  bkash: {
    code: "bkash",
    name: "bKash",
    kind: "wallet",
    countries: ["BD"],
    currencies: ["BDT"],
    offers: "Pay from a bKash wallet with code and PIN",
    needsAccount: true,
    available: true,
  },
  nagad: {
    code: "nagad",
    name: "Nagad",
    kind: "wallet",
    countries: ["BD"],
    currencies: ["BDT"],
    offers: "Pay from a Nagad wallet",
    needsAccount: true,
    available: false,
  },
  sslcommerz: {
    code: "sslcommerz",
    name: "SSLCommerz",
    kind: "aggregator",
    countries: ["BD"],
    currencies: ["BDT"],
    offers: "Local and international cards, bKash, Nagad, Rocket and net banking in one",
    needsAccount: true,
    available: true,
  },
  tabby: {
    code: "tabby",
    name: "Tabby",
    kind: "bnpl",
    countries: ["AE", "SA", "KW"],
    currencies: ["AED", "SAR", "KWD"],
    offers: "Split the total into 4 interest-free payments",
    needsAccount: true,
    available: false,
  },
  tamara: {
    code: "tamara",
    name: "Tamara",
    kind: "bnpl",
    countries: ["AE", "SA", "KW"],
    currencies: ["AED", "SAR", "KWD"],
    offers: "Pay later or in instalments",
    needsAccount: true,
    available: false,
  },
};

/** Whether the gateway works in this country — for sorting and labels, never to lock a gateway away. */
export function gatewayServesCountry(gateway: PaymentGatewayDefinition, country: string): boolean {
  if (gateway.excludes?.includes(country)) return false;
  return gateway.countries === "any" || gateway.countries.includes(country);
}

/** Short country labels for the catalogue's badges. */
export const GATEWAY_COUNTRY_LABELS: Record<string, string> = {
  AE: "UAE",
  BD: "Bangladesh",
  SA: "Saudi Arabia",
  KW: "Kuwait",
  QA: "Qatar",
};

/** Whether the gateway can charge in this currency. A gateway that cannot is never shown to shoppers. */
export function gatewayChargesIn(gateway: PaymentGatewayDefinition, currency: string): boolean {
  return gateway.currencies === "any" || gateway.currencies.includes(currency);
}
