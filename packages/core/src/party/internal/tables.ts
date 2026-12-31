/**
 * The tables of parties and their profiles: every column, index and migration
 * in this one file, for `./Sql` to read and write.
 *
 * @internal
 */

import * as Extension from "../../Extension.js";
import * as Currency from "../../Currency.js";
import * as Money from "../../Money.js";
import * as Tenancy from "../../Tenancy.js";
import type * as Column from "../../sql/Column.js";
import * as Dialect from "../../sql/Dialect.js";
import type * as Migrator from "../../sql/Migrator.js";
import * as SqlRepository from "../../sql/SqlRepository.js";
import * as Tables from "../../sql/Tables.js";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Party from "../Party.js";
import * as Profile from "../Profile.js";
import { entity } from "./commands.js";
import { customerEntity, supplierEntity } from "./profileCommands.js";

const { fields: party } = Party.Party;
const { fields: customer } = Profile.CustomerProfile;
const { fields: supplier } = Profile.SupplierProfile;

/** How parties are stored in `table`: one row each, their lists as JSON. */
export const partyOptions = (table: string) =>
  ({
    table,
    entity,
    fields: (columns: Column.Columns) => ({
      displayName: party.displayName,
      details: columns.json(party.details),
      roles: columns.json(party.roles),
      identifiers: columns.json(party.identifiers),
      addresses: columns.json(party.addresses),
      contactMechanisms: columns.json(party.contactMechanisms),
      relationships: columns.json(party.relationships),
      accounts: columns.json(party.accounts),
      tags: columns.json(party.tags),
      extensions: columns.json(Extension.Extensions),
      mergedInto: party.mergedInto,
    }),
    filterable: { displayName: "text" },
  }) as const;

/** How customer profiles are stored in `table`. */
export const customerOptions = (table: string) =>
  ({
    table,
    entity: customerEntity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      partyId: Party.PartyId,
      currency: columns.nullable(Currency.CurrencyCode),
      creditLimit: columns.nullable(columns.json(Money.Money)),
      onCreditHold: columns.boolean,
      billingAddressId: customer.billingAddressId,
      shippingAddressId: customer.shippingAddressId,
      salesRepId: customer.salesRepId,
      group: customer.group,
      shouldShipComplete: columns.nullable(columns.boolean),
      invoicing: customer.invoicing,
      paymentTerms: customer.paymentTerms,
      taxTreatment: customer.taxTreatment,
    }),
    // `group` is a reserved word.
    columns: { group: "customer_group" },
    filterable: { companyId: "id", partyId: "id", onCreditHold: "boolean" },
  }) as const;

/** How supplier profiles are stored in `table`. */
export const supplierOptions = (table: string) =>
  ({
    table,
    entity: supplierEntity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      partyId: Party.PartyId,
      currency: columns.nullable(Currency.CurrencyCode),
      leadTimeDays: supplier.leadTimeDays,
      minimumOrder: columns.nullable(columns.json(Money.Money)),
      remittanceAddressId: supplier.remittanceAddressId,
      category: supplier.category,
      paymentTerms: supplier.paymentTerms,
      taxTreatment: supplier.taxTreatment,
    }),
    filterable: { companyId: "id", partyId: "id" },
  }) as const;

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    parties: Tables.name("parties"),
    lookups: Tables.name("party_lookups"),
    customers: Tables.name("customer_profiles"),
    suppliers: Tables.name("supplier_profiles"),
  },
  { concurrency: 1 },
);

/** The columns every table of an entity ends with. */
const audited = (sql: SqlClient.SqlClient, { timestampType }: Dialect.Info) =>
  sql.literal(`version integer NOT NULL,
        created_at ${timestampType} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestampType} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestampType}`);

const createParties: Migrator.Migration = {
  id: "0001_create_parties",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const dialect = yield* Dialect.current;
    const { parties, lookups } = yield* names;
    const { prefix } = yield* Tables.Current;

    const id = sql.literal(dialect.idType);
    const json = sql.literal(dialect.jsonType);
    return [
      sql`CREATE TABLE ${sql(parties)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        display_name text NOT NULL,
        details ${json} NOT NULL,
        roles ${json} NOT NULL,
        identifiers ${json} NOT NULL,
        addresses ${json} NOT NULL,
        contact_mechanisms ${json} NOT NULL,
        relationships ${json} NOT NULL,
        accounts ${json} NOT NULL,
        tags ${json} NOT NULL,
        extensions ${json} NOT NULL,
        merged_into ${id},
        ${audited(sql, dialect)}
      )`,
      ...(yield* SqlRepository.indexes(partyOptions(parties), ["displayName"])),
      ...(dialect.name === "postgres"
        ? [
            sql`CREATE INDEX ${sql(`${prefix}parties_extensions_idx`)} ON ${sql(parties)} USING gin (extensions jsonb_path_ops)`,
          ]
        : []),
      sql`CREATE TABLE ${sql(lookups)} (
        tenant_id ${id} NOT NULL,
        party_id ${id} NOT NULL,
        kind text NOT NULL,
        qualifier text NOT NULL,
        value text NOT NULL
      )`,
      sql`CREATE INDEX ${sql(`${prefix}party_lookups_party_idx`)} ON ${sql(lookups)} (party_id)`,
      sql`CREATE INDEX ${sql(`${prefix}party_lookups_value_idx`)} ON ${sql(lookups)} (tenant_id, kind, qualifier, value)`,
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}party_lookups_unique_idx`)} ON ${sql(lookups)} (tenant_id, kind, qualifier, value) WHERE kind IN ('identifier', 'account')`,
    ];
  }),
};

const createProfiles: Migrator.Migration = {
  id: "0002_create_profiles",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const dialect = yield* Dialect.current;
    const { customers, suppliers } = yield* names;

    const id = sql.literal(dialect.idType);
    const json = sql.literal(dialect.jsonType);
    // A profile's id is its company's and its party's, so it is text on every dialect.
    return [
      sql`CREATE TABLE ${sql(customers)} (
        id text PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        party_id ${id} NOT NULL,
        currency text,
        credit_limit ${json},
        on_credit_hold ${sql.literal(dialect.booleanType)} NOT NULL,
        billing_address_id ${id},
        shipping_address_id ${id},
        sales_rep_id ${id},
        customer_group text,
        ${audited(sql, dialect)}
      )`,
      ...(yield* SqlRepository.indexes(customerOptions(customers), ["companyId", "partyId"])),
      sql`CREATE TABLE ${sql(suppliers)} (
        id text PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        party_id ${id} NOT NULL,
        currency text,
        lead_time_days integer,
        minimum_order ${json},
        remittance_address_id ${id},
        category text,
        ${audited(sql, dialect)}
      )`,
      ...(yield* SqlRepository.indexes(supplierOptions(suppliers), ["companyId", "partyId"])),
    ];
  }),
};

const addOrderTerms: Migrator.Migration = {
  id: "0003_add_order_terms",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { booleanType } = yield* Dialect.current;
    const { customers } = yield* names;

    return [
      sql`ALTER TABLE ${sql(customers)} ADD COLUMN should_ship_complete ${sql.literal(booleanType)}`,
      sql`ALTER TABLE ${sql(customers)} ADD COLUMN invoicing text`,
    ];
  }),
};

const addPaymentTerms: Migrator.Migration = {
  id: "0004_add_payment_terms",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { customers, suppliers } = yield* names;

    return [
      sql`ALTER TABLE ${sql(customers)} ADD COLUMN payment_terms text`,
      sql`ALTER TABLE ${sql(suppliers)} ADD COLUMN payment_terms text`,
    ];
  }),
};

const addTaxTreatment: Migrator.Migration = {
  id: "0005_add_tax_treatment",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { customers, suppliers } = yield* names;

    return [
      sql`ALTER TABLE ${sql(customers)} ADD COLUMN tax_treatment text`,
      sql`ALTER TABLE ${sql(suppliers)} ADD COLUMN tax_treatment text`,
    ];
  }),
};

/** The migrations of `Sql.module`, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [
  createParties,
  createProfiles,
  addOrderTerms,
  addPaymentTerms,
  addTaxTreatment,
];
