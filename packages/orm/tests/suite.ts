/**
 * The suites every dialect runs against the sample module (`vouchers.ts`),
 * on the tables its migration creates: core's repository contract, `find`
 * against `Query.run`, and commits of several tables at once.
 */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Query from "@thomasfosterau/effect-biz/Query";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import {
  create,
  fields,
  layer as vouchersLayer,
  module,
  Posted,
  renamed,
  type Row,
  type VoucherId,
  Vouchers,
} from "./vouchers.ts";

/** What a dialect's suite runs on: an empty database, and its unit of work. */
type Database = Layer.Layer<
  SqlClient.SqlClient | Dialect.Dialect | UnitOfWork.UnitOfWork | SqlUnitOfWork.Committer,
  SqlError.SqlError | Config.ConfigError | Dialect.UnsupportedDialect | SqlUnitOfWork.BatchRequired
>;

/** The tables, by the migrations a host runs, then every layer over them. */
const servicesOf = (database: Database) =>
  Layer.mergeAll(vouchersLayer, EventRecorder.layer, Localisation.layerDefault).pipe(
    Layer.provideMerge(Layer.merge(SqlOutbox.layer(), SqlNumberSequences.layer)),
    Layer.provideMerge(SqlCompanies.layer),
    Layer.provideMerge(Layer.effectDiscard(Migrator.run([Foundation.module, module]))),
    Layer.provideMerge(Layer.merge(database, Id.layerSequential)),
  );

const asTenant = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-0000-7000-9000-000000000001")),
    Actor.withActor(Actor.system("orm-suite")),
  );

const subject: Testing.Subject<
  typeof VoucherId.Type,
  Row,
  Vouchers,
  Id.IdGenerator | Actor.CurrentActor
> = { repository: Effect.service(Vouchers), make: create({}), change: (row) => renamed(row) };

/** One query for each kind of column, and for the search, sort and paging. */
const queries = {
  "text by code point": { sort: [{ field: "memo" }] },
  "a decimal, descending": { sort: [{ field: "rate", direction: "desc" }] },
  "an equal decimal": { eq: { rate: Decimal.make("12.5") } },
  "a boolean and a range of floats": { eq: { isPosted: false }, range: { weight: { gt: 1 } } },
  "a range of instants": { range: { postedAt: { lte: fields(7).postedAt } } },
  "a search": { search: "APPLE" },
} satisfies Readonly<Record<string, Query.Query<Row>>>;

const seeds = [
  { ...fields(3), memo: "apple" },
  { ...fields(12), memo: "Banana" },
  { ...fields(7), memo: "Zed" },
  { ...fields(10), memo: "Pineapple", isPosted: true },
];

const invoice = NumberSequence.DocumentType.make("test.voucher");

/** A company with a sequence that leaves no gaps. */
const createCompany = Effect.fn("createCompany")(function* () {
  const { id } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Company.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
  });
  yield* NumberSequence.define({
    companyId: id,
    documentType: invoice,
    pattern: NumberSequence.Pattern.make("V-{#}"),
    padding: 3,
  });

  return id;
});

/** Posts a voucher as a module's service does: its number, its row, its lines and its event in one commit. */
const post = Effect.fn("post")(function* (
  companyId: Tenancy.CompanyId,
  given: Partial<ReturnType<typeof fields>>,
) {
  const vouchers = yield* Vouchers;
  return yield* UnitOfWork.transaction(
    Effect.gen(function* () {
      const number = yield* NumberSequence.next(companyId, invoice);
      const row = yield* create({ ...given, isPosted: true, number: Option.some(number) });
      yield* vouchers.insert(row);
      yield* EventRecorder.record(
        Posted.of({
          aggregate: { kind: "Voucher", id: row.id, version: 1 },
          payload: { voucherId: row.id },
        }),
      );

      return row;
    }),
  );
});

/** The ids of the vouchers whose events the outbox holds. */
const announced = Effect.flatMap(Outbox.Outbox, (outbox) =>
  Effect.map(
    outbox.claimBatch({
      owner: "suite",
      subscriptions: [{ name: "suite", types: ["test.voucher.posted"] }],
      limit: 10,
      leaseFor: "30 seconds",
    }),
    Array.map(({ envelope }) => envelope.aggregate.id),
  ),
);

/** More than a double holds, and near the most a 64-bit integer does. */
const huge = 4_611_686_018_427_387_905n;

/** The services of the suites. */
interface Suite {
  readonly name: string;
  readonly database: Database;
  /** Skips a case where the database is not there (Postgres without its URL). */
  readonly guard: (ctx: {
    readonly skip: (note?: string) => void;
  }) => Effect.Effect<void, never, Dialect.Dialect>;
}

/** Registers every suite of a dialect. */
export const suites = ({ name, database, guard }: Suite): void => {
  const services = servicesOf(database);
  const options = { buildPerTest: true, excludeTestServices: true };

  layer(services, options)(`a repository over a declared table on ${name}`, (it) => {
    Array.forEach(Testing.repositoryContract(subject), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );

    Array.forEach(Record.toEntries(queries), ([label, query]) =>
      it.effect(`find agrees with Query.run: ${label}`, (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const vouchers = yield* Vouchers;
          const rows = yield* Effect.forEach(
            seeds,
            (seed) => Effect.tap(create(seed), vouchers.insert),
            { concurrency: 1 },
          );
          const memory = yield* Effect.fromResult(
            Query.run(rows, query, { limit: 2 }, { searchable: ["memo"] }),
          );
          const page = yield* vouchers.find(query, { limit: 2 });
          expect(Array.isReadonlyArrayNonEmpty(page.items)).toBe(true);
          expect(page).toEqual(memory);
        }).pipe(asTenant),
      ),
    );
  });

  layer(services, options)(`a commit of several tables on ${name}`, (it) => {
    it.effect("takes the number, the row, its lines and its event together", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const vouchers = yield* Vouchers;
        const companyId = yield* createCompany();
        const first = yield* post(companyId, {
          lines: [
            { account: "cash", amount: huge },
            { account: "sales", amount: -huge },
          ],
        });
        // More lines than one statement of D1's holds.
        const second = yield* post(companyId, {
          lines: Array.makeBy(60, () => ({ account: "cash", amount: 1n })),
        });
        expect([first.number, second.number]).toEqual([Option.some("V-001"), Option.some("V-002")]);
        expect(yield* vouchers.get(first.id)).toEqual(first);
        expect(yield* vouchers.amounts(first.id, "cash")).toEqual([{ amount: huge }]);
        expect(yield* vouchers.totals).toEqual([
          { account: "cash", total: huge + 60n },
          { account: "sales", total: -huge },
        ]);
        expect(yield* announced).toEqual([first.id, second.id]);
      }).pipe(asTenant),
    );

    it.effect("leaves nothing behind when a unique key is taken", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const vouchers = yield* Vouchers;
        const companyId = yield* createCompany();
        const lines = [{ account: "cash", amount: 1n }];
        const taken = { key: Option.some("order-1"), lines };
        const first = yield* post(companyId, taken);
        const refused = yield* Effect.flip(post(companyId, taken));
        expect(refused).toBeInstanceOf(BizError.ConcurrencyConflict);
        expect(yield* vouchers.totals).toEqual([{ account: "cash", total: 1n }]);
        // The refused command's number was not used up.
        const next = yield* post(companyId, { lines });
        expect(next.number).toEqual(Option.some("V-002"));
        expect(yield* announced).toEqual([first.id, next.id]);
      }).pipe(asTenant),
    );

    it.effect("leaves nothing behind when a row has changed since it was read", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const vouchers = yield* Vouchers;
        const committer = yield* SqlUnitOfWork.Committer;
        const once = UnitOfWork.make(SqlUnitOfWork.journal, committer.commit, { attempts: 1 });
        const stale = yield* Effect.tap(create({}), vouchers.insert);
        const other = yield* create({});
        const conflict = yield* Effect.flip(
          UnitOfWork.within(
            once,
            Effect.gen(function* () {
              yield* vouchers.insert(other);
              yield* vouchers.update(renamed(stale, "mine"));
              // Another command commits first.
              yield* Effect.provideService(
                vouchers.update(renamed(stale, "theirs")),
                SqlUnitOfWork.journal.current,
                Option.none(),
              );
            }),
          ),
        );
        expect(conflict).toEqual(
          new BizError.ConcurrencyConflict({
            entity: "Voucher",
            id: stale.id,
            expected: 1,
            actual: 2,
          }),
        );
        expect((yield* vouchers.get(stale.id)).memo).toBe("theirs");
        expect(yield* Effect.flip(vouchers.get(other.id))).toBeInstanceOf(BizError.NotFound);
      }).pipe(asTenant),
    );
  });
};
