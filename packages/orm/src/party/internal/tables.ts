/** The tables of parties and their profiles, declared once. */

import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const declareParties = (declare: Tables.Declare) => {
  const { fields } = Party.Party;
  const parties = declare.entity("parties", Party.PartyId, {
    displayName: declare.text(Schema.String),
    details: declare.json(Party.Details),
    roles: declare.json(fields.roles),
    identifiers: declare.json(fields.identifiers),
    addresses: declare.json(fields.addresses),
    contactMechanisms: declare.json(fields.contactMechanisms),
    relationships: declare.json(fields.relationships),
    accounts: declare.json(fields.accounts),
    tags: declare.json(fields.tags),
    extensions: declare.json(Extension.Extensions),
    mergedInto: declare.id(Party.PartyId).nullable(),
  });
  // What a party is found by that is in no column of its row (`./lookups.ts`).
  const lookups = declare.table("party_lookups", {
    tenantId: declare.id(Tenancy.TenantId),
    partyId: declare.id(Party.PartyId),
    kind: declare.text(Schema.String),
    qualifier: declare.text(Schema.String),
    value: declare.text(Schema.String),
  });
  const { tenantId, partyId, kind, qualifier, value } = lookups;
  return {
    parties,
    lookups,
    indexes: [
      ...declare.findIndexes(parties, { displayName: "text" }),
      ...declare.extensionIndexes(parties, parties.extensions),
      declare.index(lookups, "party_idx", [tenantId, partyId]),
      declare.index(lookups, "value_idx", [tenantId, kind, value, qualifier]),
      declare.index(lookups, "key", [tenantId, kind, qualifier, value], {
        unique: true,
        where: sql`${kind} IN ('account', 'identifier')`.as(Schema.Boolean),
      }),
    ],
  };
};

/** The columns that both kinds of profile have in the first version, which never change. */
const termsOf = (declare: Tables.Declare) => ({
  // It is made of its company's id and its party's, so it is no UUID.
  id: declare.text(Profile.ProfileId).primaryKey(),
  companyId: declare.id(Tenancy.CompanyId),
  partyId: declare.id(Party.PartyId),
  currency: declare.text(Currency.CurrencyCode).nullable(),
  paymentTerms: declare.text(Schema.String).nullable(),
  taxTreatment: declare.text(Schema.String).nullable(),
});

/** The columns of a customer profile in the first version, which never change. */
const customerColumns = (declare: Tables.Declare) => ({
  ...termsOf(declare),
  creditLimit: declare.json(Money.Money).nullable(),
  onCreditHold: declare.boolean(),
  billingAddressId: declare.id(Party.PartyAddressId).nullable(),
  shippingAddressId: declare.id(Party.PartyAddressId).nullable(),
  salesRepId: declare.id(Party.PartyId).nullable(),
  // `group` is a reserved word.
  group: declare.text(Schema.String).named("customer_group").nullable(),
  shouldShipComplete: declare.boolean().nullable(),
  invoicing: declare.text(Profile.InvoicingPolicy).nullable(),
});

/** The columns of a supplier profile in the first version, which never change. */
const supplierColumns = (declare: Tables.Declare) => ({
  ...termsOf(declare),
  leadTimeDays: declare.integer(Schema.Int).nullable(),
  minimumOrder: declare.json(Money.Money).nullable(),
  remittanceAddressId: declare.id(Party.PartyAddressId).nullable(),
  category: declare.text(Schema.String).nullable(),
});

const declareProfiles = (declare: Tables.Declare) => {
  const customers = declare.entity(
    "customer_profiles",
    Profile.ProfileId,
    customerColumns(declare),
  );
  const suppliers = declare.entity(
    "supplier_profiles",
    Profile.ProfileId,
    supplierColumns(declare),
  );
  return {
    customers,
    suppliers,
    indexes: [
      ...declare.findIndexes(customers, { companyId: "id", partyId: "id" }),
      ...declare.findIndexes(suppliers, { companyId: "id", partyId: "id" }),
    ],
  };
};

/** The first version, which never changes. Its indexes are those of parties and profiles still. */
const first = Tables.make((declare) => {
  const { indexes: ofParties, ...parties } = declareParties(declare);
  const { indexes: ofProfiles, ...profiles } = declareProfiles(declare);
  return { ...parties, ...profiles, indexes: [...ofParties, ...ofProfiles] };
});

/** What the second version adds: how a customer's orders ship, and what either is in the accounts. */
const second = Tables.make((declare) => {
  const accountCategory = () => declare.text(Schema.String).nullable();
  return {
    customers: declare.entity("customer_profiles", Profile.ProfileId, {
      ...customerColumns(declare),
      shippingMethod: declare.text(Schema.String).nullable(),
      accountCategory: accountCategory(),
    }),
    suppliers: declare.entity("supplier_profiles", Profile.ProfileId, {
      ...supplierColumns(declare),
      accountCategory: accountCategory(),
    }),
  };
});

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(first, second, (before, now) => ({ ...before, ...now }));

const everything = ({
  parties,
  lookups,
  customers,
  suppliers,
  indexes,
}: {
  readonly parties: Tables.Declared;
  readonly lookups: Tables.Declared;
  readonly customers: Tables.Declared;
  readonly suppliers: Tables.Declared;
  readonly indexes: ReadonlyArray<Tables.Declared>;
}): ReadonlyArray<Tables.Declared> => [parties, lookups, customers, suppliers, ...indexes];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "party",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_parties",
      declared: Effect.map(first, everything),
    },
    {
      id: "0002_add_shipping_and_accounts",
      declared: Effect.map(tables, everything),
    },
  ],
});
