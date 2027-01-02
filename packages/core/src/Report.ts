/**
 * Reports: what a module's records come to, by the dimensions a caller asks
 * for.
 *
 * A {@link Report} declares its dimensions (a day, a warehouse) and its
 * measures (a sum, a count). A {@link Projection} writes the report's facts,
 * the rows that are added up, from the module's events, and can write them
 * all again from the module's records. Each fact is kept under the record it
 * is of, so writing one twice, in any order, changes nothing: events may
 * arrive late or again, and a report may be rebuilt while they do.
 *
 * A provider keeps the facts behind a {@link Store}, and a module's service
 * answers a {@link Request} over it.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import type * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Actor from "./Actor.js";
import * as BizError from "./BizError.js";
import type * as CalendarDate from "./CalendarDate.js";
import * as Decimal from "./Decimal.js";
import type * as DomainEvent from "./DomainEvent.js";
import * as Page from "./Page.js";
import type * as Query from "./Query.js";
import * as Subscriber from "./Subscriber.js";
import * as Tenancy from "./Tenancy.js";
import * as UnitOfWork from "./UnitOfWork.js";

/** What a report may be grouped and filtered by: schemas that encode to text. */
export type Dimensions = Readonly<Record<string, Schema.Codec<any, string>>>;

/** A month, as a dimension: `"2027-01"`. */
export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/)).annotate({
  identifier: "ReportMonth",
  title: "Month",
  description: "A month, as its year and number",
  examples: ["2027-01"],
});

/** A month, as a dimension: `"2027-01"`. */
export type Month = typeof Month.Type;

/** The month of a day. */
export const monthOf = (day: CalendarDate.CalendarDate): Month => day.slice(0, 7);

/**
 * A dimension that not every fact has a value of, as a line that is only
 * described has no product: `None` is the text `"none"`, which no value of
 * the dimension may be.
 */
export const optional = <A extends string>(
  dimension: Schema.Codec<A, string>,
): Schema.Codec<Option.Option<A>, string> =>
  Schema.Union([Schema.Literal("none"), dimension]).pipe(
    Schema.decodeTo(
      Schema.Option(Schema.toType(dimension)),
      SchemaTransformation.transform<Option.Option<A>, A | "none">({
        decode: Option.liftPredicate((value): value is A => value !== "none"),
        encode: Option.getOrElse(() => "none" as const),
      }),
    ),
  );

/** An exact sum of an amount that each fact has. */
export interface Sum<D extends string = string> {
  readonly _tag: "Sum";
  /**
   * The dimensions whose values can't be added up together, as the quantities
   * of two products can't. A request groups by each, or asks for one value.
   */
  readonly within: ReadonlyArray<D>;
}

/** How many facts there are. */
export interface Count {
  readonly _tag: "Count";
}

/** What a report adds up. */
export type Measure<D extends string = string> = Sum<D> | Count;

/** An exact sum. Name in `within` the dimensions whose values can't be added up together. */
export const sum = <const D extends string = never>(within: ReadonlyArray<D> = []): Sum<D> => ({
  _tag: "Sum",
  within,
});

/** How many facts there are. */
export const count: Count = { _tag: "Count" };

const isCount = (measure: Measure): measure is Count => Predicate.isTagged(measure, "Count");

/** The dimensions that a request which adds up a measure has to keep apart. */
const withinOf = (report: Any, name: string): ReadonlyArray<string> =>
  Array.flatMap(Array.fromOption(Record.get(report.measures, name)), (measure) =>
    isCount(measure) ? [] : measure.within,
  );

/** A report: its name, which never changes, and what it may be asked. */
export interface Report<
  Name extends string = string,
  D extends Dimensions = Dimensions,
  M extends Readonly<Record<string, Measure>> = Readonly<Record<string, Measure>>,
> {
  /** Its name: `"inventory.stock-movements"`. */
  readonly name: Name;
  /** What it is grouped and filtered by. */
  readonly dimensions: D;
  /** What it adds up. */
  readonly measures: M;
}

/** Any report. */
export type Any = Report;

/** The names of a report's dimensions. */
export type DimensionOf<R extends Any> = keyof R["dimensions"] & string;

/** The names of a report's measures. */
export type MeasureOf<R extends Any> = keyof R["measures"] & string;

/** The names of a report's sums. */
export type SumOf<R extends Any> = {
  readonly [K in MeasureOf<R>]: R["measures"][K] extends Count ? never : K;
}[MeasureOf<R>];

/** A row that is added up: a value of each dimension, and an amount for each sum. */
export type Fact<R extends Any> = {
  readonly [K in DimensionOf<R>]: R["dimensions"][K]["Type"];
} & { readonly [K in SumOf<R>]: BigDecimal.BigDecimal };

/** The facts of one record, such as a stock move. */
export interface Source<R extends Any> {
  /** The record's id: its facts replace those that were written under it. */
  readonly id: string;
  /** What the record adds to the report. */
  readonly facts: ReadonlyArray<Fact<R>>;
}

/** What is asked of a report, about one company. */
export interface Request<
  R extends Any,
  K extends DimensionOf<R> = DimensionOf<R>,
  L extends MeasureOf<R> = MeasureOf<R>,
>
  extends Page.Request {
  /** The company. */
  readonly companyId: Tenancy.CompanyId;
  /** What to group by, which rows are in the order of: with none there is one row. */
  readonly dimensions: ReadonlyArray<K>;
  /** What to add up. */
  readonly measures: ReadonlyArray<L>;
  /** Only the facts with one of these values of a dimension. */
  readonly in?: {
    readonly [Each in DimensionOf<R>]?: ReadonlyArray<R["dimensions"][Each]["Type"]>;
  };
  /** Only the facts with a value of a dimension within these bounds, by the order of its text. */
  readonly range?: {
    readonly [Each in DimensionOf<R>]?: Query.Range<R["dimensions"][Each]["Type"]>;
  };
}

/** What a measure comes to. */
export type Total<M extends Measure> = M extends Count ? number : BigDecimal.BigDecimal;

/** A row of an answer: the dimensions and the measures that were asked for. */
export type Row<
  R extends Any,
  K extends DimensionOf<R> = DimensionOf<R>,
  L extends MeasureOf<R> = MeasureOf<R>,
> = { readonly [Each in K]: R["dimensions"][Each]["Type"] } & {
  readonly [Each in L]: Total<R["measures"][Each]>;
};

/**
 * Declares a report. Its name and the names of its dimensions and measures
 * are kept by providers, so they never change.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Report from "@thomasfosterau/effect-biz/Report";
 *
 * const Visits = Report.make("example.visits", {
 *   dimensions: { day: CalendarDate.CalendarDate, shop: Schema.String },
 *   measures: { visits: Report.count, spent: Report.sum() },
 * });
 *
 * const isRequest = Schema.is(Report.requestOf(Visits));
 * const companyId = "0190a6e4-1c2d-7abc-8def-0123456789ab";
 * console.log(isRequest({ companyId, dimensions: ["shop"], measures: ["spent"] })); // true
 * console.log(isRequest({ companyId, dimensions: ["till"], measures: ["spent"] })); // false
 * ```
 */
export const make = <
  const Name extends string,
  const D extends Dimensions,
  const M extends Readonly<Record<string, Measure<keyof D & string>>>,
>(
  name: Name,
  options: {
    readonly dimensions: D;
    readonly measures: M & { readonly [K in keyof D]?: never };
  },
): Report<Name, D, M> => ({ name, ...options });

/** The most values that a request may hold dimensions to. */
export const maxValues = 50;

const optionals = <S extends Schema.Top>(fields: Readonly<Record<string, S>>) =>
  Schema.Struct(Record.map(fields, (field) => Schema.optionalKey(field)));

/** The names of a report's dimensions or measures, each at most once. */
const namesOf = (names: ReadonlyArray<string>) => Schema.UniqueArray(Schema.Literals(names));

/** The schema of a report's requests, for its API. */
export const requestOf = <R extends Any>(report: R): Schema.Codec<Request<R>, unknown> => {
  const schema: Schema.Codec<unknown, unknown> = Schema.Struct({
    companyId: Tenancy.CompanyId,
    dimensions: namesOf(Record.keys(report.dimensions)),
    measures: namesOf(Record.keys(report.measures)).check(Schema.isMinLength(1)),
    in: Schema.optionalKey(
      optionals(
        Record.map(report.dimensions, (dimension) =>
          Schema.Array(dimension).check(Schema.isMinLength(1), Schema.isMaxLength(maxValues)),
        ),
      ),
    ),
    range: Schema.optionalKey(
      optionals(
        Record.map(report.dimensions, (dimension) =>
          optionals({ gt: dimension, gte: dimension, lt: dimension, lte: dimension }),
        ),
      ),
    ),
    limit: Schema.optionalKey(Schema.Int),
    cursor: Schema.optionalKey(Page.Cursor),
  });
  // SAFETY: the fields are those of `Request<R>`, by the report's own names and schemas, which a
  // record of them does not tell.
  return schema as Schema.Codec<Request<R>, unknown>;
};

/** The schema of a row of a report, for its API: only what was asked for is there. */
export const rowOf = <R extends Any>(report: R): Schema.Codec<Partial<Row<R>>, unknown> => {
  const schema: Schema.Codec<unknown, unknown> = optionals({
    ...report.dimensions,
    ...Record.map(report.measures, (measure) => (isCount(measure) ? Schema.Int : Decimal.Decimal)),
  });
  // SAFETY: as of `requestOf`.
  return schema as Schema.Codec<Partial<Row<R>>, unknown>;
};

const issue = (path: ReadonlyArray<string>, message: string) =>
  new BizError.Issue({ path, message });

/**
 * Checks a request: that it asks only for what the report has, and adds up
 * only what can be added up together.
 */
export const check = Effect.fnUntraced(function* <
  R extends Any,
  K extends DimensionOf<R>,
  L extends MeasureOf<R>,
>(report: R, request: Request<R, K, L>) {
  yield* BizError.decodeUnknown(Schema.toType(requestOf(report)))(request);
  const asked: Request<Any> = request;
  const values = Record.filter(asked.in ?? {}, Predicate.isNotUndefined);
  const isApart = (dimension: string) =>
    Array.contains(asked.dimensions, dimension) ||
    Option.exists(Record.get(values, dimension), ({ length }) => length === 1);
  const issues = [
    ...Array.flatMap(asked.measures, (name) =>
      Array.map(
        Array.filter(withinOf(report, name), (dimension) => !isApart(dimension)),
        (dimension) =>
          issue(["measures", name], `Group by ${dimension}, or ask for one value of it`),
      ),
    ),
    ...(Array.flatten(Record.values(values)).length > maxValues
      ? [issue(["in"], `Expected at most ${maxValues} values`)]
      : []),
  ];

  return Array.isReadonlyArrayNonEmpty(issues)
    ? yield* new BizError.ValidationError({ issues })
    : request;
});

/** What keeps a report's facts: a provider implements it, and it authorises nobody. */
export interface Store<R extends Any> {
  /**
   * Writes the facts of some records of a company, in place of those written
   * under their ids before.
   */
  readonly write: (
    companyId: Tenancy.CompanyId,
    sources: ReadonlyArray<Source<R>>,
  ) => Effect.Effect<
    void,
    UnitOfWork.CommitFailure | BizError.BusinessRuleViolation,
    Tenancy.TenantContext
  >;
  /** One page of what the facts come to, for a request that was checked. */
  readonly rows: <K extends DimensionOf<R>, L extends MeasureOf<R>>(
    request: Request<R, K, L>,
  ) => Effect.Effect<
    Page.Page<Row<R, K, L>>,
    BizError.ValidationError | BizError.Unavailable,
    Tenancy.TenantContext
  >;
}

/** How a report's facts are written, from a module's events and from its records. */
export interface Projection<R extends Any, Ds extends ReadonlyArray<DomainEvent.Any>, E, Needs> {
  /** The name of its subscriber, which never changes. */
  readonly name: string;
  /** The events that say that there are records to write the facts of. */
  readonly events: Ds;
  /** Where the facts are kept. */
  readonly store: Effect.Effect<Store<R>, never, Needs>;
  /** The records an event is about. */
  readonly changed: (
    event: DomainEvent.EventOf<Ds[number]>,
  ) => Effect.Effect<
    { readonly companyId: Tenancy.CompanyId; readonly sources: ReadonlyArray<Source<R>> },
    E,
    Needs | Subscriber.PerEvent
  >;
  /**
   * One page of all the records of a company, each with the same facts as
   * `changed` gives it.
   */
  readonly replay: (
    companyId: Tenancy.CompanyId,
    page: Page.Request,
  ) => Effect.Effect<Page.Page<Source<R>>, E, Needs | Subscriber.PerEvent>;
}

/**
 * The subscriber of a projection, for the host's dispatcher. The inbox keeps
 * which events it has handled.
 */
export const subscriber = <
  R extends Any,
  const Ds extends ReadonlyArray<DomainEvent.Any>,
  E,
  Needs,
>({
  name,
  events,
  store,
  changed,
}: Projection<R, Ds, E, Needs>): Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Needs>
> =>
  Subscriber.make(name, events, (event) =>
    Effect.flatMap(changed(event), ({ companyId, sources }) =>
      Effect.flatMap(store, ({ write }) => write(companyId, sources)),
    ),
  );

/** How many records {@link rebuild} writes the facts of in one unit of work. */
const pageSize = 100;

/**
 * Writes the facts of every record of a company again, a page at a time: for
 * a report that is new to a host with records, or whose facts are made
 * otherwise than they were. It gives how many records there were. Events may
 * be handled meanwhile, and a run that was interrupted is run again.
 */
export const rebuild = <R extends Any, Ds extends ReadonlyArray<DomainEvent.Any>, E, Needs>(
  { name, store, replay }: Projection<R, Ds, E, Needs>,
  companyId: Tenancy.CompanyId,
): Effect.Effect<
  number,
  E | UnitOfWork.CommitFailure | BizError.BusinessRuleViolation,
  Exclude<Needs, Actor.CurrentActor> | Tenancy.TenantContext | UnitOfWork.UnitOfWork
> =>
  Effect.flatMap(store, ({ write }) => {
    const from = (
      page: Page.Request,
      before: number,
    ): Effect.Effect<
      number,
      E | UnitOfWork.CommitFailure | BizError.BusinessRuleViolation,
      Needs | Subscriber.PerEvent | UnitOfWork.UnitOfWork
    > =>
      Effect.gen(function* () {
        const { items, nextCursor } = yield* replay(companyId, page);
        yield* UnitOfWork.transaction(write(companyId, items));
        const written = before + items.length;

        return yield* Option.match(nextCursor, {
          onNone: () => Effect.succeed(written),
          onSome: (cursor) => from({ ...page, cursor }, written),
        });
      });
    return from({ limit: pageSize }, 0);
  }).pipe(Actor.withActor(Actor.system(name)));
