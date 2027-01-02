/**
 * The terms a company trades with a party on: a {@link CustomerProfile} for
 * selling to it and a {@link SupplierProfile} for buying from it.
 *
 * A profile belongs to one party and one of the tenant's companies, so a
 * party can be a customer of two companies on different terms. It is written
 * only through `./Profiles`. Having one is independent of the party's roles.
 *
 * See {@link profileIdOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import * as PaymentTerm from "../payment-terms/PaymentTerm.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Party from "./Party.js";

/** The kind of entity a customer profile is. */
export const CUSTOMER_ENTITY = "CustomerProfile";

/** The kind of entity a supplier profile is. */
export const SUPPLIER_ENTITY = "SupplierProfile";

/** A profile's id: its company's id and its party's, joined by a full stop. */
export const ProfileId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f-]{36}\.[0-9a-f-]{36}$/),
).pipe(Schema.brand("ProfileId"));

/** A profile's id: its company's id and its party's. */
export type ProfileId = typeof ProfileId.Type;

/**
 * The id of a party's profile with a company, for customers and suppliers
 * alike: there is at most one of each.
 *
 * @example
 * ```ts
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
 *
 * const companyId = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");
 * const partyId = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");
 * console.log(Profile.profileIdOf(companyId, partyId));
 * // "0190a6e4-1c2d-7abc-8def-0000000000c1.0190a6e4-1c2d-7abc-8def-0000000000d1"
 * ```
 */
export const profileIdOf = (companyId: Tenancy.CompanyId, partyId: Party.PartyId): ProfileId =>
  ProfileId.make(`${companyId}.${partyId}`);

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** An amount of zero or more. */
const Amount = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money) || "Must not be negative", {
    identifier: "NonNegativeMoney",
    title: "Amount",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

/**
 * When a sale may be invoiced: `on-order` all of it once confirmed,
 * `on-shipment` or `on-delivery` what was shipped or delivered, `milestone` a
 * share as each milestone is reached, and `manual` whatever staff say.
 */
export const InvoicingPolicy = Schema.Literals([
  "on-order",
  "on-shipment",
  "on-delivery",
  "milestone",
  "manual",
]);

/** When a sale may be invoiced. */
export type InvoicingPolicy = typeof InvoicingPolicy.Type;

/** A whole number of days, zero or more. */
const Days = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** The terms one company sells to a party on. */
export class CustomerProfile extends Schema.Class<
  CustomerProfile,
  { readonly brand: unique symbol }
>("@effect-biz/party/Profile/CustomerProfile")({
  /** Its id ({@link profileIdOf}). */
  id: ProfileId,
  /** The company that sells. */
  companyId: Tenancy.CompanyId,
  /** The customer. */
  partyId: Party.PartyId,
  /** The currency to quote and bill in; the company's base currency when none is set. */
  currency: Schema.OptionFromNullOr(Currency.CurrencyCode),
  /** The most the customer may owe. No limit is set when it is `None`. */
  creditLimit: Schema.OptionFromNullOr(Amount),
  /** Whether new credit is refused, whatever the limit. */
  onCreditHold: Schema.Boolean,
  /** Which of the party's addresses to bill; its default billing address when none is set. */
  billingAddressId: Schema.OptionFromNullOr(Party.PartyAddressId),
  /** Which of the party's addresses to ship to; its default shipping address when none is set. */
  shippingAddressId: Schema.OptionFromNullOr(Party.PartyAddressId),
  /** The employee who looks after the customer. */
  salesRepId: Schema.OptionFromNullOr(Party.PartyId),
  /** The host's grouping of its customers: `"wholesale"`. */
  group: Schema.OptionFromNullOr(Text),
  /** Whether its orders ship only once all of them is there; `None` for as each order says. */
  shouldShipComplete: Schema.OptionFromNullOr(Schema.Boolean),
  /** How its orders are shipped unless they say otherwise, as the host names it: `"express"`. */
  shippingMethod: Schema.OptionFromNullOr(Text),
  /** When its orders may be invoiced; `None` for as each order says. */
  invoicing: Schema.OptionFromNullOr(InvoicingPolicy),
  /** The code of the payment terms that its documents name unless given others: `"NET30"`. */
  paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
  /** How it is taxed when that is not as others are, for the company's tax rules to name: `"export"`. */
  taxTreatment: Schema.OptionFromNullOr(Text),
  /** What it is in the company's accounts, for its account mapping to name: `"related-party"`. */
  accountCategory: Schema.OptionFromNullOr(Text),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** The terms one company buys from a party on. */
export class SupplierProfile extends Schema.Class<
  SupplierProfile,
  { readonly brand: unique symbol }
>("@effect-biz/party/Profile/SupplierProfile")({
  /** Its id ({@link profileIdOf}). */
  id: ProfileId,
  /** The company that buys. */
  companyId: Tenancy.CompanyId,
  /** The supplier. */
  partyId: Party.PartyId,
  /** The currency to order in; the company's base currency when none is set. */
  currency: Schema.OptionFromNullOr(Currency.CurrencyCode),
  /** The days from order to delivery, unless a product says otherwise. */
  leadTimeDays: Schema.OptionFromNullOr(Days),
  /** The least an order may come to. */
  minimumOrder: Schema.OptionFromNullOr(Amount),
  /** Which of the party's addresses remittance advice goes to; its default billing address when none is set. */
  remittanceAddressId: Schema.OptionFromNullOr(Party.PartyAddressId),
  /** The host's category of supplier: `"freight"`. */
  category: Schema.OptionFromNullOr(Text),
  /** The code of the payment terms that its documents name unless given others: `"NET30"`. */
  paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
  /** How it is taxed when that is not as others are, for the company's tax rules to name: `"export"`. */
  taxTreatment: Schema.OptionFromNullOr(Text),
  /** What it is in the company's accounts, for its account mapping to name: `"related-party"`. */
  accountCategory: Schema.OptionFromNullOr(Text),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** All of a customer profile's terms: one left out is unset. Its credit hold has commands of its own. */
export const CustomerInput = Schema.Struct({
  /** The currency to quote and bill in. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** The most the customer may owe. */
  creditLimit: Schema.optionalKey(Amount),
  /** Which of the party's addresses to bill. */
  billingAddressId: Schema.optionalKey(Party.PartyAddressId),
  /** Which of the party's addresses to ship to. */
  shippingAddressId: Schema.optionalKey(Party.PartyAddressId),
  /** The employee who looks after the customer: a person with the role `"employee"`. */
  salesRepId: Schema.optionalKey(Party.PartyId),
  /** The host's grouping of its customers. */
  group: Schema.optionalKey(Text),
  /** Whether its orders ship only once all of them is there. */
  shouldShipComplete: Schema.optionalKey(Schema.Boolean),
  /** How its orders are shipped unless they say otherwise, as the host names it. */
  shippingMethod: Schema.optionalKey(Text),
  /** When its orders may be invoiced. */
  invoicing: Schema.optionalKey(InvoicingPolicy),
  /** The code of the payment terms that its documents name unless given others. */
  paymentTerms: Schema.optionalKey(PaymentTerm.Code),
  /** How it is taxed when that is not as others are, for the company's tax rules to name. */
  taxTreatment: Schema.optionalKey(Text),
  /** What it is in the company's accounts, for its account mapping to name: `"related-party"`. */
  accountCategory: Schema.optionalKey(Text),
});

/** All of a customer profile's terms. */
export type CustomerInput = typeof CustomerInput.Type;

/** All of a supplier profile's terms: one left out is unset. */
export const SupplierInput = Schema.Struct({
  /** The currency to order in. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** The days from order to delivery. */
  leadTimeDays: Schema.optionalKey(Days),
  /** The least an order may come to. */
  minimumOrder: Schema.optionalKey(Amount),
  /** Which of the party's addresses remittance advice goes to. */
  remittanceAddressId: Schema.optionalKey(Party.PartyAddressId),
  /** The host's category of supplier. */
  category: Schema.optionalKey(Text),
  /** The code of the payment terms that its documents name unless given others. */
  paymentTerms: Schema.optionalKey(PaymentTerm.Code),
  /** How it is taxed when that is not as others are, for the company's tax rules to name. */
  taxTreatment: Schema.optionalKey(Text),
  /** What it is in the company's accounts, for its account mapping to name: `"related-party"`. */
  accountCategory: Schema.optionalKey(Text),
});

/** All of a supplier profile's terms. */
export type SupplierInput = typeof SupplierInput.Type;
