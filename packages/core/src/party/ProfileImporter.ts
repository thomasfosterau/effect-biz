/**
 * Brings the terms that a company trades with its customers and suppliers on
 * in from files.
 *
 * See {@link customerProfiles} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as BizError from "../BizError.js";
import type * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Importer from "../imports/Importer.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";
import type { Has } from "./internal/importing.js";
import { customerTerms, supplierTerms } from "./internal/profileCommands.js";
import * as Party from "./Party.js";
import * as PartyImporter from "./PartyImporter.js";
import * as Profile from "./Profile.js";
import * as Profiles from "./Profiles.js";

/** What {@link customerProfiles} is known by. */
export const CUSTOMER_PROFILES = "party.customer-profiles";

/** What {@link supplierProfiles} is known by. */
export const SUPPLIER_PROFILES = "party.supplier-profiles";

/** What {@link creditHolds} is known by. */
export const CREDIT_HOLDS = "party.credit-holds";

const Amount = Decimal.Decimal.check(
  Schema.makeFilter((value: BigDecimal.BigDecimal) => !BigDecimal.isNegative(value), {
    identifier: "AmountCell",
    title: "Amount",
    description: "An amount, zero or more",
    expected: "a decimal of zero or more",
  }),
);

/** That an amount has a currency. */
const inCurrency = <Field extends string>(field: Field) =>
  Schema.makeFilter(
    (row: { readonly currency?: string } & { readonly [K in Field]?: BigDecimal.BigDecimal }) =>
      row[field] === undefined ||
      row.currency !== undefined || { path: ["currency"], issue: "An amount needs a currency" },
    {
      identifier: `${field}InCurrency`,
      title: "Amount in a currency",
      description: "No amount, or one in a currency",
      expected: "a currency beside an amount",
    },
  );

const party = Importer.requiredReference(PartyImporter.NAME, Party.PartyId);

const { fields: customer } = Profile.CustomerInput;

const CustomerRow = Schema.Struct({
  party: Schema.NonEmptyString,
  currency: customer.currency,
  creditLimit: Schema.optionalKey(Amount),
  salesRep: Schema.optionalKey(Schema.NonEmptyString),
  group: customer.group,
  shouldShipComplete: Schema.optionalKey(Importer.YesOrNo),
  shippingMethod: customer.shippingMethod,
  invoicing: customer.invoicing,
  paymentTerms: customer.paymentTerms,
  taxTreatment: customer.taxTreatment,
  accountCategory: customer.accountCategory,
}).check(inCurrency("creditLimit"));

type CustomerRow = typeof CustomerRow.Type;

/** What a row says of a field where the file has a column for it, and what there was where it has none. */
const over =
  <Row>(has: Has<Row>) =>
  <A>(field: keyof Row & string, given: Option.Option<A>, before: Option.Option<A>) =>
    has(field) ? given : before;

/** An amount that a row gives in its currency. */
const moneyOf = (
  amount: Option.Option<BigDecimal.BigDecimal>,
  currency: Option.Option<Currency.CurrencyCode>,
): Option.Option<Money.Money> => Option.zipWith(amount, currency, Money.make);

/** All of a customer's terms: what a row says of them, over those there were. */
const customerTermsOf = (
  row: CustomerRow,
  salesRep: Option.Option<Party.PartyId>,
  stored: Option.Option<Profile.CustomerProfile>,
  has: Has<CustomerRow>,
): Profile.CustomerInput => {
  const before = Option.getOrElse(stored, () => customerTerms({}));
  const given = customerTerms(Struct.omit(row, ["party", "creditLimit", "salesRep"]));
  const at = over(has);
  const limit = moneyOf(Option.fromUndefinedOr(row.creditLimit), given.currency);

  return {
    ...Record.getSomes({ billingAddressId: before.billingAddressId }),
    ...Record.getSomes({ shippingAddressId: before.shippingAddressId }),
    ...Record.getSomes({ currency: at("currency", given.currency, before.currency) }),
    ...Record.getSomes({ creditLimit: at("creditLimit", limit, before.creditLimit) }),
    ...Record.getSomes({ salesRepId: at("salesRep", salesRep, before.salesRepId) }),
    ...Record.getSomes({ group: at("group", given.group, before.group) }),
    ...Record.getSomes({
      shouldShipComplete: at(
        "shouldShipComplete",
        given.shouldShipComplete,
        before.shouldShipComplete,
      ),
    }),
    ...Record.getSomes({
      shippingMethod: at("shippingMethod", given.shippingMethod, before.shippingMethod),
    }),
    ...Record.getSomes({ invoicing: at("invoicing", given.invoicing, before.invoicing) }),
    ...Record.getSomes({
      paymentTerms: at("paymentTerms", given.paymentTerms, before.paymentTerms),
    }),
    ...Record.getSomes({
      taxTreatment: at("taxTreatment", given.taxTreatment, before.taxTreatment),
    }),
    ...Record.getSomes({
      accountCategory: at("accountCategory", given.accountCategory, before.accountCategory),
    }),
  };
};

/** Nothing where a party has no profile yet. */
const ifAny = <A, E, R>(effect: Effect.Effect<A, E | BizError.NotFound, R>) =>
  effect.pipe(
    Effect.asSome,
    Effect.catchTag("NotFound", () => Effect.succeedNone),
  );

const setCustomer = Effect.fnUntraced(function* (
  row: CustomerRow,
  ids: { readonly party: Party.PartyId; readonly salesRep: Option.Option<Party.PartyId> },
  has: Has<CustomerRow>,
) {
  const service = yield* Profiles.Profiles;
  const companyId = yield* Tenancy.currentCompany;
  const stored = yield* ifAny(service.getCustomerProfile(companyId, ids.party));
  const terms = customerTermsOf(row, ids.salesRep, stored, has);
  const { id } = yield* service.setCustomerProfile(companyId, ids.party, terms);

  return id;
});

/** Whether a row says something of a field: terms that were set by hand stay where it does not. */
const says =
  <Row>(row: Row): Has<Row> =>
  (field) =>
    row[field] !== undefined;

/**
 * The terms that the current company sells to its customers on, each under
 * the `party` whose they are: one that `./PartyImporter` brought in.
 *
 * - `currency` is what to bill in, and `creditLimit` the most that they may
 *   owe, in that currency.
 * - `salesRep` is who looks after them: a party of that importer, with the
 *   role `employee`.
 * - `shouldShipComplete` is `yes` or `no`, and `invoicing` is `on-order`,
 *   `on-shipment`, `on-delivery`, `milestone` or `manual`.
 * - `shippingMethod` is how their orders are shipped unless they say
 *   otherwise, as the host names it: `express`.
 * - `accountCategory` is what they are in the company's accounts, for its
 *   account mapping to name: `related-party`.
 * - `group`, `paymentTerms` and `taxTreatment` are as the profile has them.
 *
 * It brings no credit hold in: {@link creditHolds} does. It takes
 * `customer-profile:read` and `customer-profile:set`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ProfileImporter from "@thomasfosterau/effect-biz/party/ProfileImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties`.
 * console.log(Effect.isEffect(ProfileImporter.customerProfiles)); // true
 * ```
 */
export const customerProfiles: Effect.Effect<Importer.Importer, never, Profiles.Profiles> =
  Importer.make({
    name: CUSTOMER_PROFILES,
    entity: Profile.CUSTOMER_ENTITY,
    id: Profile.ProfileId,
    scope: "company",
    row: CustomerRow,
    key: ["party"],
    references: Schema.Struct({
      party,
      salesRep: Importer.reference(PartyImporter.NAME, Party.PartyId),
    }),
    create: (row, ids) => setCustomer(row, ids, says(row)),
    update: (_, row, ids, { has }) => setCustomer(row, ids, has),
  });

const HoldRow = Schema.Struct({
  party: Schema.NonEmptyString,
  onCreditHold: Importer.YesOrNo,
});

const hold = Effect.fnUntraced(function* (
  { onCreditHold }: typeof HoldRow.Type,
  partyId: Party.PartyId,
) {
  const service = yield* Profiles.Profiles;
  const companyId = yield* Tenancy.currentCompany;
  const { id } = yield* onCreditHold
    ? service.placeOnCreditHold(companyId, partyId)
    : service.releaseCreditHold(companyId, partyId);

  return id;
});

/**
 * Which customers the current company refuses credit: `onCreditHold` is `yes`
 * or `no` for each `party`. Bring {@link customerProfiles} in first, from the
 * same file if it has both. It takes `customer-profile:place-hold` and
 * `customer-profile:release-hold`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ProfileImporter from "@thomasfosterau/effect-biz/party/ProfileImporter";
 *
 * // Give it to `Importer.layer`, beside `ProfileImporter.customerProfiles`.
 * console.log(Effect.isEffect(ProfileImporter.creditHolds)); // true
 * ```
 */
export const creditHolds: Effect.Effect<Importer.Importer, never, Profiles.Profiles> =
  Importer.make({
    name: CREDIT_HOLDS,
    entity: Profile.CUSTOMER_ENTITY,
    id: Profile.ProfileId,
    scope: "company",
    row: HoldRow,
    key: ["party"],
    references: Schema.Struct({ party }),
    create: (row, ids) => hold(row, ids.party),
    update: (_, row, ids) => hold(row, ids.party),
  });

const { fields: supplier } = Profile.SupplierInput;

const SupplierRow = Schema.Struct({
  party: Schema.NonEmptyString,
  currency: supplier.currency,
  leadTimeDays: Schema.optionalKey(
    Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  ),
  minimumOrder: Schema.optionalKey(Amount),
  category: supplier.category,
  paymentTerms: supplier.paymentTerms,
  taxTreatment: supplier.taxTreatment,
  accountCategory: supplier.accountCategory,
}).check(inCurrency("minimumOrder"));

type SupplierRow = typeof SupplierRow.Type;

/** All of a supplier's terms: what a row says of them, over those there were. */
const supplierTermsOf = (
  row: SupplierRow,
  stored: Option.Option<Profile.SupplierProfile>,
  has: Has<SupplierRow>,
): Profile.SupplierInput => {
  const before = Option.getOrElse(stored, () => supplierTerms({}));
  const given = supplierTerms(Struct.omit(row, ["party", "minimumOrder"]));
  const at = over(has);
  const minimum = moneyOf(Option.fromUndefinedOr(row.minimumOrder), given.currency);

  return {
    ...Record.getSomes({ remittanceAddressId: before.remittanceAddressId }),
    ...Record.getSomes({ currency: at("currency", given.currency, before.currency) }),
    ...Record.getSomes({
      leadTimeDays: at("leadTimeDays", given.leadTimeDays, before.leadTimeDays),
    }),
    ...Record.getSomes({ minimumOrder: at("minimumOrder", minimum, before.minimumOrder) }),
    ...Record.getSomes({ category: at("category", given.category, before.category) }),
    ...Record.getSomes({
      paymentTerms: at("paymentTerms", given.paymentTerms, before.paymentTerms),
    }),
    ...Record.getSomes({
      taxTreatment: at("taxTreatment", given.taxTreatment, before.taxTreatment),
    }),
    ...Record.getSomes({
      accountCategory: at("accountCategory", given.accountCategory, before.accountCategory),
    }),
  };
};

const setSupplier = Effect.fnUntraced(function* (
  row: SupplierRow,
  partyId: Party.PartyId,
  has: Has<SupplierRow>,
) {
  const service = yield* Profiles.Profiles;
  const companyId = yield* Tenancy.currentCompany;
  const stored = yield* ifAny(service.getSupplierProfile(companyId, partyId));
  const terms = supplierTermsOf(row, stored, has);
  const { id } = yield* service.setSupplierProfile(companyId, partyId, terms);

  return id;
});

/**
 * The terms that the current company buys from its suppliers on, each under
 * the `party` whose they are: one that `./PartyImporter` brought in.
 *
 * - `currency` is what to order in, and `minimumOrder` the least that an order
 *   may come to, in that currency.
 * - `leadTimeDays` are the days from order to delivery.
 * - `accountCategory` is what they are in the company's accounts, for its
 *   account mapping to name: `related-party`.
 * - `category`, `paymentTerms` and `taxTreatment` are as the profile has them.
 *
 * It takes `supplier-profile:read` and `supplier-profile:set`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ProfileImporter from "@thomasfosterau/effect-biz/party/ProfileImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties`.
 * console.log(Effect.isEffect(ProfileImporter.supplierProfiles)); // true
 * ```
 */
export const supplierProfiles: Effect.Effect<Importer.Importer, never, Profiles.Profiles> =
  Importer.make({
    name: SUPPLIER_PROFILES,
    entity: Profile.SUPPLIER_ENTITY,
    id: Profile.ProfileId,
    scope: "company",
    row: SupplierRow,
    key: ["party"],
    references: Schema.Struct({ party }),
    create: (row, ids) => setSupplier(row, ids.party, says(row)),
    update: (_, row, ids, { has }) => setSupplier(row, ids.party, has),
  });
