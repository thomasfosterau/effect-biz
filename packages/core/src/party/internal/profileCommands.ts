import * as Entity from "../../Entity.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Profile from "../Profile.js";
import * as ProfileEvent from "../ProfileEvent.js";

/** A customer profile as an effect-domain type and aggregate, with the events its commands record. */
export const customerEntity = Entity.make(Profile.CUSTOMER_ENTITY, Profile.CustomerProfile, {
  events: [
    ProfileEvent.CustomerProfileSet,
    ProfileEvent.CreditHoldPlaced,
    ProfileEvent.CreditHoldReleased,
  ],
});

/** A supplier profile as an effect-domain type and aggregate, with the event its command records. */
export const supplierEntity = Entity.make(Profile.SUPPLIER_ENTITY, Profile.SupplierProfile, {
  events: [ProfileEvent.SupplierProfileSet],
});

export class SetCustomer extends Schema.TaggedClass<
  SetCustomer,
  { readonly brand: unique symbol }
>()("SetCustomerProfile", { input: Schema.toType(Profile.CustomerInput) }) {}

export class PlaceHold extends Schema.TaggedClass<PlaceHold, { readonly brand: unique symbol }>()(
  "PlaceOnCreditHold",
  {},
) {}

export class ReleaseHold extends Schema.TaggedClass<
  ReleaseHold,
  { readonly brand: unique symbol }
>()("ReleaseCreditHold", {}) {}

export class SetSupplier extends Schema.TaggedClass<
  SetSupplier,
  { readonly brand: unique symbol }
>()("SetSupplierProfile", { input: Schema.toType(Profile.SupplierInput) }) {}

/** A customer input as the profile's fields. */
export const customerTerms = (input: Profile.CustomerInput) => ({
  currency: Option.fromUndefinedOr(input.currency),
  creditLimit: Option.fromUndefinedOr(input.creditLimit),
  billingAddressId: Option.fromUndefinedOr(input.billingAddressId),
  shippingAddressId: Option.fromUndefinedOr(input.shippingAddressId),
  salesRepId: Option.fromUndefinedOr(input.salesRepId),
  group: Option.fromUndefinedOr(input.group),
  shouldShipComplete: Option.fromUndefinedOr(input.shouldShipComplete),
  shippingMethod: Option.fromUndefinedOr(input.shippingMethod),
  invoicing: Option.fromUndefinedOr(input.invoicing),
  paymentTerms: Option.fromUndefinedOr(input.paymentTerms),
  taxTreatment: Option.fromUndefinedOr(input.taxTreatment),
  accountCategory: Option.fromUndefinedOr(input.accountCategory),
});

/** A supplier input as the profile's fields. */
export const supplierTerms = (input: Profile.SupplierInput) => ({
  currency: Option.fromUndefinedOr(input.currency),
  leadTimeDays: Option.fromUndefinedOr(input.leadTimeDays),
  minimumOrder: Option.fromUndefinedOr(input.minimumOrder),
  remittanceAddressId: Option.fromUndefinedOr(input.remittanceAddressId),
  category: Option.fromUndefinedOr(input.category),
  paymentTerms: Option.fromUndefinedOr(input.paymentTerms),
  taxTreatment: Option.fromUndefinedOr(input.taxTreatment),
  accountCategory: Option.fromUndefinedOr(input.accountCategory),
});

/** What a profile's events carry. */
export const payloadOf = ({
  id,
  companyId,
  partyId,
}: Pick<Profile.CustomerProfile, "id" | "companyId" | "partyId">) => ({
  profileId: id,
  companyId,
  partyId,
});

/** Whether the fields already hold every one of the terms. */
const holds = <T extends object>(fields: T, terms: { readonly [K in keyof T]?: T[K] }): boolean =>
  Array.every(Struct.keys(terms), (field) => Equal.equals(fields[field], terms[field]));

/** A customer profile's aggregate, deciding every command of this module. */
export const customerAggregate = customerEntity.aggregate
  .handles(SetCustomer, (profile, { input }) => {
    const terms = customerTerms(input);
    return Effect.succeed(
      holds(profile.fields, terms)
        ? Decision.unchanged
        : Decision.accept(Type.patch(profile, terms), [
            ProfileEvent.CustomerProfileSet.happened(payloadOf(profile.fields)),
          ]),
    );
  })
  .handles(PlaceHold, (profile) =>
    Effect.succeed(
      profile.fields.onCreditHold
        ? Decision.unchanged
        : Decision.accept(Type.patch(profile, { onCreditHold: true }), [
            ProfileEvent.CreditHoldPlaced.happened(payloadOf(profile.fields)),
          ]),
    ),
  )
  .handles(ReleaseHold, (profile) =>
    Effect.succeed(
      profile.fields.onCreditHold
        ? Decision.accept(Type.patch(profile, { onCreditHold: false }), [
            ProfileEvent.CreditHoldReleased.happened(payloadOf(profile.fields)),
          ])
        : Decision.unchanged,
    ),
  );

/** A supplier profile's aggregate, deciding every command of this module. */
export const supplierAggregate = supplierEntity.aggregate.handles(
  SetSupplier,
  (profile, { input }) => {
    const terms = supplierTerms(input);
    return Effect.succeed(
      holds(profile.fields, terms)
        ? Decision.unchanged
        : Decision.accept(Type.patch(profile, terms), [
            ProfileEvent.SupplierProfileSet.happened(payloadOf(profile.fields)),
          ]),
    );
  },
);
