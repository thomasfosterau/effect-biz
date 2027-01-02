/**
 * Core's `Company.CompanyRepository` over SQL, in the `companies` table.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Column from "./Column.js";
import * as Dialect from "./Dialect.js";
import * as Rows from "./internal/rows.js";
import type * as Migrator from "./Migrator.js";
import * as SqlRepository from "./SqlRepository.js";
import type * as SqlUnitOfWork from "./SqlUnitOfWork.js";
import * as Tables from "./Tables.js";

const TABLE = "companies";

/** How the companies are stored in the table called `table`. */
const optionsFor = (table: string) =>
  ({
    table,
    entity: Company.entity,
    fields: (columns: Column.Columns) => ({
      legalName: Schema.NonEmptyString,
      tradingName: columns.nullable(Schema.NonEmptyString),
      registrations: columns.json(Schema.Array(Identifier.Identifier)),
      baseCurrency: Currency.CurrencyCode,
      country: Company.CountryCode,
      locale: Schema.NonEmptyString,
      timeZone: Schema.NonEmptyString,
      fiscalYearStart: columns.json(Company.FiscalYearStart),
      rounding: columns.json(Rounding.RoundingPolicy),
    }),
    filterable: { legalName: "text", country: "text", baseCurrency: "text" },
    searchable: ["legalName"],
  }) as const;

/** Creates the table of companies: one of `Foundation.module`'s migrations. */
export const migration: Migrator.Migration = {
  id: "0001_create_companies",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = yield* Tables.name(TABLE);
    const dialect = yield* Dialect.current;

    const id = sql.literal(dialect.idType);
    const json = sql.literal(dialect.jsonType);
    const timestamp = sql.literal(dialect.timestampType);
    return [
      sql`CREATE TABLE ${sql(table)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        legal_name text NOT NULL,
        trading_name text,
        registrations ${json} NOT NULL,
        base_currency text NOT NULL,
        country text NOT NULL,
        locale text NOT NULL,
        time_zone text NOT NULL,
        fiscal_year_start ${json} NOT NULL,
        rounding ${json} NOT NULL,
        version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp}
      )`,
      ...(yield* SqlRepository.indexes(optionsFor(table), [])),
    ];
  }),
};

/**
 * The `Company.CompanyRepository` over the `companies` table that
 * `Foundation.module`'s migrations create.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Company from "@thomasfosterau/effect-biz/Company";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module]);
 *   const company = yield* Company.create({
 *     legalName: "Example Pty Ltd",
 *     tradingName: Option.none(),
 *     registrations: [],
 *     baseCurrency: Currency.make("AUD"),
 *     country: Company.CountryCode.make("AU"),
 *     locale: "en-AU",
 *     timeZone: "Australia/Sydney",
 *     fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
 *     rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
 *   });
 *   return (yield* Company.get(company.id)).legalName;
 * });
 *
 * const layer = Layer.mergeAll(SqlCompanies.layer, Id.layer, Localisation.layerDefault).pipe(
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // "Example Pty Ltd"
 * ```
 */
export const layer: Layer.Layer<
  Company.CompanyRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(
  Company.CompanyRepository,
  Effect.gen(function* () {
    const companies = yield* SqlRepository.make(optionsFor(yield* Tables.name(TABLE)));

    return Company.CompanyRepository.of({
      ...companies,
      list: Rows.everyPage((request) => companies.find({}, request)),
    });
  }),
);
