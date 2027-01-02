/**
 * Core's `NumberSequence` over SQL: the definitions in the
 * `sequence_definitions` table, and the counters in `sequences`, with one row
 * for each company, document type and period.
 *
 * A gap-less number is a write of the command's batch, guarded by the counter
 * the command read. Where gaps are allowed, one `INSERT … ON CONFLICT DO
 * UPDATE … RETURNING` takes the number at once.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Column from "./Column.js";
import * as Dialect from "./Dialect.js";
import * as Rows from "./internal/rows.js";
import * as SqlFailure from "./internal/sqlFailure.js";
import type * as Migrator from "./Migrator.js";
import * as SqlRepository from "./SqlRepository.js";
import * as SqlUnitOfWork from "./SqlUnitOfWork.js";
import * as Tables from "./Tables.js";

const DEFINITIONS = "sequence_definitions";
const COUNTERS = "sequences";
const ENTITY = "SequenceDefinition";

const entity = Entity.make(ENTITY, NumberSequence.SequenceDefinition);

/** How the definitions are stored in the table called `table`. */
const optionsFor = (table: string) =>
  ({
    table,
    entity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      documentType: NumberSequence.DocumentType,
      pattern: NumberSequence.Pattern,
      padding: NumberSequence.Padding,
      reset: NumberSequence.ResetPeriod,
      mode: NumberSequence.NumberingMode,
      companyCode: columns.nullable(Schema.NonEmptyString),
    }),
    // `reset` and `mode` are key words in some dialects.
    columns: { reset: "reset_period", mode: "numbering_mode" },
    filterable: { companyId: "id", documentType: "text" },
  }) as const;

/** Creates the tables of definitions and counters: one of `Foundation.module`'s migrations. */
export const migration: Migrator.Migration = {
  id: "0002_create_number_sequences",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const definitions = yield* Tables.name(DEFINITIONS);
    const counters = yield* Tables.name(COUNTERS);
    const dialect = yield* Dialect.current;

    const id = sql.literal(dialect.idType);
    const timestamp = sql.literal(dialect.timestampType);
    return [
      sql`CREATE TABLE ${sql(definitions)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        document_type text NOT NULL,
        pattern text NOT NULL,
        padding integer NOT NULL,
        reset_period text NOT NULL,
        numbering_mode text NOT NULL,
        company_code text,
        version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp},
        UNIQUE (tenant_id, company_id, document_type)
      )`,
      sql`CREATE TABLE ${sql(counters)} (
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        document_type text NOT NULL,
        period text NOT NULL,
        last bigint NOT NULL,
        PRIMARY KEY (tenant_id, company_id, document_type, period)
      )`,
    ];
  }),
};

const keyOf = (companyId: Tenancy.CompanyId, documentType: NumberSequence.DocumentType): string =>
  `${companyId}/${documentType}`;

const makeDefinitions = Effect.fnUntraced(function* () {
  const repository = yield* SqlRepository.make(optionsFor(yield* Tables.name(DEFINITIONS)));

  const stored = (companyId: Tenancy.CompanyId, documentType: NumberSequence.DocumentType) =>
    Effect.map(
      // The query is this module's own, so it is always valid.
      Effect.catchTag(
        repository.find({ eq: { companyId, documentType } }, { limit: 1 }),
        "ValidationError",
        Effect.die,
      ),
      (page) => Array.head(page.items),
    );
  return NumberSequence.SequenceDefinitions.of({
    get: (companyId, documentType) =>
      Effect.flatMap(stored(companyId, documentType), (found) =>
        Effect.fromOption(
          found,
          () => new BizError.NotFound({ entity: ENTITY, id: keyOf(companyId, documentType) }),
        ),
      ),
    list: (companyId) =>
      Rows.everyPage((request) =>
        repository.find({ eq: { companyId }, sort: [{ field: "documentType" }] }, request),
      ),
    // A definition inserted since this read breaks the table's unique key, which is a conflict
    // at commit, so the command runs again and finds it here.
    insert: (definition) =>
      Effect.flatMap(
        stored(definition.companyId, definition.documentType),
        Option.match({
          onNone: () => repository.insert(definition),
          onSome: () =>
            Effect.fail(
              new BizError.AlreadyExists({
                entity: ENTITY,
                key: keyOf(definition.companyId, definition.documentType),
              }),
            ),
        }),
      ),
    update: (definition) =>
      Effect.flatMap(stored(definition.companyId, definition.documentType), (found) =>
        Option.exists(found, (existing) => existing.id === definition.id)
          ? // Nothing archives a definition, so it is never refused as archived.
            Effect.catchTag(repository.update(definition), "InvalidTransition", Effect.die)
          : Effect.fail(new BizError.NotFound({ entity: ENTITY, id: definition.id })),
      ),
  });
});

const Last = Schema.Array(Schema.Struct({ last: Rows.Integer }));

const makeCounters = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  const table = yield* Tables.name(COUNTERS);

  const where = ({ tenantId, companyId, documentType, period }: NumberSequence.CounterKey) =>
    sql`tenant_id = ${tenantId} AND company_id = ${companyId} AND document_type = ${documentType} AND period = ${period.key}`;
  /** The last number committed in the period; 0 before its first. */
  const lastOf = (
    key: NumberSequence.CounterKey,
  ): Effect.Effect<Rows.Integer, BizError.Unavailable> =>
    sql`SELECT last FROM ${sql(table)} WHERE ${where(key)}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Last)),
      Effect.map((rows) =>
        Option.getOrElse(
          Option.map(Array.head(rows), (row) => row.last),
          () => 0,
        ),
      ),
      Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
    );
  const first = ({ tenantId, companyId, documentType, period }: NumberSequence.CounterKey) =>
    sql`INSERT INTO ${sql(table)} (tenant_id, company_id, document_type, period, last)
      VALUES (${tenantId}, ${companyId}, ${documentType}, ${period.key}, 1)`;
  return {
    take: (key) =>
      Effect.gen(function* () {
        const read = yield* lastOf(key);
        const conflict = Effect.map(
          lastOf(key),
          (actual) =>
            new BizError.ConcurrencyConflict({
              entity: "NumberSequence",
              id: `${keyOf(key.companyId, key.documentType)}/${key.period.key}`,
              expected: read,
              actual,
            }),
        );
        yield* SqlUnitOfWork.stage(
          committer,
          SqlUnitOfWork.guarded(
            read === 0
              ? sql`${first(key)} ON CONFLICT DO NOTHING RETURNING last`
              : sql`UPDATE ${sql(table)} SET last = last + 1 WHERE ${where(key)} AND last = ${read} RETURNING last`,
            { conflict },
          ),
        );

        return read + 1;
      }),
    increment: (key) =>
      sql`${first(key)} ON CONFLICT (tenant_id, company_id, document_type, period)
        DO UPDATE SET last = ${sql(table)}.last + 1 RETURNING last`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Last)),
        Effect.flatMap((rows) => Effect.fromOption(Array.head(rows))),
        Effect.map((row) => row.last),
        Effect.catchTags({
          SqlError: SqlFailure.raise,
          SchemaError: Effect.die,
          NoSuchElementError: Effect.die,
        }),
      ),
  } satisfies NumberSequence.Counters;
});

/**
 * The `NumberSequence.NumberSequences` and `SequenceDefinitions` over the
 * tables that `Foundation.module`'s migrations create. It reads companies
 * from the host's `Company.CompanyRepository`, such as `./SqlCompanies`'s.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Company from "@thomasfosterau/effect-biz/Company";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
 * import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
 * import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const invoice = NumberSequence.DocumentType.make("sales.invoice");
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
 *   yield* NumberSequence.define({
 *     companyId: company.id,
 *     documentType: invoice,
 *     pattern: NumberSequence.Pattern.make("INV-{#}"),
 *   });
 *   const take = UnitOfWork.transaction(NumberSequence.next(company.id, invoice));
 *   return [yield* take, yield* take];
 * });
 *
 * const layer = SqlNumberSequences.layer.pipe(
 *   Layer.provideMerge(Layer.mergeAll(SqlCompanies.layer, Id.layer, Localisation.layerDefault)),
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // ["INV-0001", "INV-0002"]
 * ```
 */
export const layer: Layer.Layer<
  NumberSequence.NumberSequences | NumberSequence.SequenceDefinitions,
  never,
  | Company.CompanyRepository
  | UnitOfWork.UnitOfWork
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
> = Layer.effect(
  NumberSequence.NumberSequences,
  Effect.flatMap(makeCounters(), NumberSequence.make),
).pipe(Layer.provideMerge(Layer.effect(NumberSequence.SequenceDefinitions, makeDefinitions())));
