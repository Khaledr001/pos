import type { Currency, Locale, OrderType, PrintFormat, TaxMode } from "./enums.js";
import { DEFAULT_EINVOICE_SETTINGS, resolveEinvoiceSettings, type EinvoiceSettings, type PartyAddress } from "./einvoice.js";

/**
 * Shape of `tenants.settings` (JSONB).
 *
 * Everything a tenant can vary without a code change lives here. Read it
 * through `resolveTenantSettings()` so a tenant row written before a field
 * existed still produces a complete object.
 */
export interface TenantSettings {
  /** Legal / display identity, used on invoices and quotation PDFs. */
  legalName?: string;
  /** UAE Tax Registration Number. Printed on tax invoices. */
  trn?: string;
  logoUrl?: string;
  addressLines?: string[];
  /** Structured address of the legal entity: what an e-invoice needs where `addressLines` is just print. */
  legalAddress?: PartyAddress;
  phone?: string;
  email?: string;

  currency: {
    /** Books currency. Every stored amount is in this unless the row says otherwise. */
    base: Currency;
    /** Currencies a document may be issued in. Must include `base`. */
    enabled: Currency[];
    /** Symbol placement + decimals for display only. Never for arithmetic. */
    decimals: number;
  };

  /**
   * VAT is per tenant, not hardcoded. UAE is 5% today; a tenant in another
   * emirate/country or a non-registered tenant sets its own.
   */
  tax: {
    enabled: boolean;
    /** Label printed on documents: "VAT", "GST", "Sales Tax". */
    label: string;
    /** Default percentage applied to new document lines, e.g. 5. */
    defaultRate: number;
    /** Whether unit_price already contains the tax. */
    mode: TaxMode;
    /** Show a tax breakdown block on receipts and invoices. */
    showBreakdown: boolean;
  };

  locale: {
    default: Locale;
    /** Locales the admin UI and WhatsApp AI will respond in. */
    enabled: Locale[];
    timezone: string;
    /** date-fns format string. */
    dateFormat: string;
  };

  sales: {
    /** Block a sale that would take a customer past their credit limit. */
    enforceCreditLimit: boolean;
    /** Block selling below `product_prices.min_selling_price`. */
    enforceFloorPrice: boolean;
    /** Allow the cart to go negative on stock. POS offline mode can force this. */
    allowNegativeStock: boolean;
    /** Max line discount a `sale:discount` holder can apply without escalation. */
    maxDiscountPercent: number;
    /** Days a quotation stays valid by default. */
    quotationValidityDays: number;
  };

  printing: {
    defaultReceiptFormat: PrintFormat;
    /** Formats the POS offers in its print dialog. */
    enabledFormats: PrintFormat[];
    receiptFooter?: string;
    /** Print a second copy for the customer's signature on credit sales. */
    duplicateOnCredit: boolean;
  };

  whatsapp: {
    enabled: boolean;
    /** Bot replies automatically; false = queue for a human. */
    autoReply: boolean;
    /** Hand off to a human after this many AI turns without resolution. */
    escalateAfterTurns: number;
    /** Outside these hours inbound messages get the away template. */
    businessHours?: { start: string; end: string; days: number[] };
    greetingTemplate?: string;
  };

  inventory: {
    /** Reserve stock when a quotation is confirmed, not just when ordered. */
    reserveOnQuotationConfirm: boolean;
    /**
     * Fire a low-stock notification when a stock movement drops a variant's
     * available quantity (on hand minus reserved) to or below its minStock.
     * Matches the predicate in inventory.service.ts's lowStock() query —
     * turning this off suppresses the notification, not the report.
     */
    lowStockAlerts: boolean;
  };

  loyalty: {
    enabled: boolean;
    /** Points earned per whole unit of base currency spent (post-tax, post-discount). */
    pointsPerCurrencyUnit: number;
    /** Currency value of ONE point when redeemed, e.g. 0.05 = 20 points per AED 1. */
    redemptionValue: number;
    /** Points a customer must hold before any may be redeemed. */
    minimumRedeemable: number;
  };

  /** UAE e-invoicing (PINT AE over Peppol, through an accredited service provider). */
  einvoice: EinvoiceSettings;

  /** The restaurant module. Off for every tenant until it is switched on. */
  restaurant: RestaurantSettings;

  /** The back-office assistant. Also needs the plan's `assistant` feature. */
  assistant: {
    enabled: boolean;
  };

  /**
   * Scan invoice. Also needs the plan's `invoiceScan` feature. Off until the
   * owner turns it on, because the photos are sent to DeepSeek to be read.
   */
  invoiceScan: {
    enabled: boolean;
  };
}

export interface RestaurantSettings {
  /** Needs the plan's `restaurant` feature; the API refuses to turn it on otherwise. */
  enabled: boolean;
  /** What the till offers, in this order. At least one. */
  orderTypes: OrderType[];
  defaultOrderType: OrderType;
  serviceCharge: {
    /** 0 turns it off. A percentage of the bill's net, after discounts. */
    percent: number;
    /** Added only on these order types; a takeaway usually carries none. */
    orderTypes: OrderType[];
    /** VAT on the service charge at the tenant's standard rate (UAE: yes). */
    taxable: boolean;
    /** Only from this many guests up; 0 means every bill. */
    minCovers: number;
  };
  /** Let a customer add a tip when paying. A tip is not revenue and carries no VAT. */
  tipsEnabled: boolean;
  /**
   * Keep the retail tools in view: quotations, serial numbers, brands, trade
   * accounts, parcel couriers. Off for a restaurant, which has no use for them
   * and is better off not seeing them; on for a shop that also runs a café.
   * Only hides screens; no data is touched, and switching it on brings them back.
   */
  retailTools: boolean;
}

export const DEFAULT_TENANT_SETTINGS: TenantSettings = {
  currency: {
    base: "AED",
    enabled: ["AED"],
    decimals: 2,
  },
  tax: {
    enabled: true,
    label: "VAT",
    defaultRate: 5,
    mode: "exclusive",
    showBreakdown: true,
  },
  locale: {
    default: "en",
    enabled: ["en", "ar"],
    timezone: "Asia/Dubai",
    dateFormat: "dd/MM/yyyy",
  },
  sales: {
    enforceCreditLimit: true,
    enforceFloorPrice: true,
    allowNegativeStock: false,
    maxDiscountPercent: 10,
    quotationValidityDays: 14,
  },
  printing: {
    defaultReceiptFormat: "thermal_80",
    enabledFormats: ["thermal_58", "thermal_80", "a4"],
    duplicateOnCredit: true,
  },
  whatsapp: {
    enabled: false,
    autoReply: true,
    escalateAfterTurns: 6,
  },
  inventory: {
    reserveOnQuotationConfirm: true,
    lowStockAlerts: true,
  },
  loyalty: {
    enabled: false,
    pointsPerCurrencyUnit: 1,
    redemptionValue: 0.05,
    minimumRedeemable: 100,
  },
  einvoice: DEFAULT_EINVOICE_SETTINGS,
  restaurant: {
    enabled: false,
    orderTypes: ["dine_in", "takeaway", "delivery"],
    defaultOrderType: "dine_in",
    serviceCharge: { percent: 0, orderTypes: ["dine_in"], taxable: true, minCovers: 0 },
    tipsEnabled: false,
    retailTools: false,
  },
  // On wherever the plan includes it: the owner can switch it off, but a
  // feature that has to be found and enabled first is one nobody tries.
  assistant: { enabled: true },
  invoiceScan: { enabled: false },
};

/**
 * Shape of `branches.settings` (JSONB). Anything here overrides the tenant.
 * Deliberately narrow — a branch should not be able to redefine tax.
 */
export interface BranchSettings {
  receiptFooter?: string;
  defaultReceiptFormat?: PrintFormat;
  /** Branch-local invoice/receipt number prefix, e.g. "DXB". */
  documentPrefix?: string;
  /** Overrides tenant business hours for the WhatsApp away message. */
  businessHours?: { start: string; end: string; days: number[] };
}

/** Merge stored partial settings over the defaults. One level per section. */
export function resolveTenantSettings(stored: unknown): TenantSettings {
  const s = (stored ?? {}) as Partial<TenantSettings>;
  const d = DEFAULT_TENANT_SETTINGS;
  return {
    ...d,
    ...s,
    currency: { ...d.currency, ...s.currency },
    tax: { ...d.tax, ...s.tax },
    locale: { ...d.locale, ...s.locale },
    sales: { ...d.sales, ...s.sales },
    printing: { ...d.printing, ...s.printing },
    whatsapp: { ...d.whatsapp, ...s.whatsapp },
    inventory: { ...d.inventory, ...s.inventory },
    loyalty: { ...d.loyalty, ...s.loyalty },
    einvoice: resolveEinvoiceSettings(s.einvoice),
    restaurant: {
      ...d.restaurant,
      ...s.restaurant,
      serviceCharge: { ...d.restaurant.serviceCharge, ...s.restaurant?.serviceCharge },
    },
    assistant: { ...d.assistant, ...s.assistant },
    invoiceScan: { ...d.invoiceScan, ...s.invoiceScan },
  };
}
