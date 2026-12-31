/** What the services and subscribers of every domain module do alike. */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type * as Company from "../Company.js";
import type * as DomainEvent from "../DomainEvent.js";
import type * as Entity from "../Entity.js";
import type * as EventRecorder from "../EventRecorder.js";
import * as Memory from "../Memory.js";
import * as Page from "../Page.js";
import * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";

/** The repository port of an entity, without the commands `execute` runs. */
export type PortOf<E> =
  E extends Entity.Entity<infer A, infer K, infer _T, infer _Event> ? Repository.Port<A, K> : never;

/** A command's input, checked at run time too. */
export const validated = <A>(schema: Schema.Codec<A, unknown>, input: A) =>
  BizError.decodeUnknown(Schema.toType(schema))(input);

/** Asks for permission to use a verb of a catalogue on one entity, or on any (`"*"`). */
export const authorizing =
  <Resource extends string, Verb extends string>(
    authorizer: Auth.Authorizer.Authorizer["Service"],
    { action, entityType }: Authorization.Catalogue<Resource, Verb>,
  ) =>
  (verb: Verb, id: string) =>
    Effect.provideService(
      Authorization.authorize(action(verb), Auth.Entity.ref(entityType, id)),
      Auth.Authorizer.Authorizer,
      authorizer,
    );

/** Whether a condition that may not be given holds. */
export const holds = <A>(condition: Option.Option<A>, test: (value: A) => boolean): boolean =>
  Option.isNone(condition) || test(condition.value);

/** Whether something that may be missing is among some values. */
export const isAmong =
  (value: Option.Option<string>) =>
  (values: ReadonlyArray<string>): boolean =>
    Option.exists(value, (each) => Array.contains(values, each));

/** The `find` of a repository in memory, with conditions of its own. */
export const findIn =
  <I extends string, A extends Audit.Audited, Q extends Query.Query<A>>(
    store: Memory.Store<I, A>,
    matches: (row: A, query: Q) => boolean,
    options: Query.Options<A>,
  ) =>
  (query: Q, request?: Page.Request) =>
    Effect.flatMap(Memory.rows(store), (rows) =>
      Effect.fromResult(
        Query.run<A>(
          Array.filter(HashMap.toValues(rows), (row) => matches(row, query)),
          query,
          request,
          options,
        ),
      ),
    );

/** Every item of a paged read. */
export const everyPage = <A, E, R>(
  read: (request: Page.Request) => Effect.Effect<Page.Page<A>, E, R>,
  request: Page.Request = { limit: Page.maxLimit },
): Effect.Effect<ReadonlyArray<A>, E, R> =>
  Effect.flatMap(read(request), ({ items, nextCursor }) =>
    Option.match(nextCursor, {
      onNone: () => Effect.succeed(items),
      onSome: (cursor) =>
        Effect.map(everyPage(read, { ...request, cursor }), Array.prependAll(items)),
    }),
  );

/** The company's time zone. */
export const zoneOf = ({
  timeZone,
}: Pick<Company.Company, "timeZone">): Effect.Effect<
  DateTime.TimeZone,
  BizError.BusinessRuleViolation
> =>
  Effect.fromOption(
    DateTime.zoneMakeNamed(timeZone),
    () =>
      new BizError.BusinessRuleViolation({
        code: "core.unknown-time-zone",
        reason: `There is no time zone ${timeZone}`,
        details: Option.some({ timeZone }),
      }),
  );

/** The date that a moment falls on in the company's time zone. */
export const dateAt = (company: Pick<Company.Company, "timeZone">, moment: DateTime.DateTime) =>
  Effect.map(zoneOf(company), (zone) => CalendarDate.fromDateTime(DateTime.setZone(moment, zone)));

/** The date it is in the company's time zone. */
export const todayAt = (company: Pick<Company.Company, "timeZone">) =>
  Effect.flatMap(DateTime.now, (now) => dateAt(company, now));

/** An event that waits for the version its document is stored at. */
export type Happened = (aggregate: DomainEvent.Input<unknown>["aggregate"]) => DomainEvent.Pending;

/** An event with its payload. */
export const happened =
  <P>(event: DomainEvent.DomainEvent<string, P, unknown>, payload: P): Happened =>
  (aggregate) =>
    event.of({ aggregate, payload });

/** What a decision comes to: the document as it is next, and what happened to it. */
export interface Decided<A> {
  readonly next: A;
  readonly events: ReadonlyArray<Happened>;
}

/** Reads and writes documents of one kind, each write with its events. */
export const documents = <A extends Audit.Audited, K extends A["id"] & string>(
  entity: string,
  repository: Pick<Repository.Port<A, K>, "get" | "insert" | "update">,
  recorder: EventRecorder.EventRecorder["Service"],
) => {
  const record = ({ id, audit }: A, events: ReadonlyArray<Happened>) =>
    Effect.forEach(
      events,
      (event) => recorder.record(event({ kind: entity, id, version: audit.version })),
      { concurrency: 1, discard: true },
    );
  return {
    record,
    /** The document, which must be at the version given, if any. */
    load: Effect.fnUntraced(function* (id: K, version?: number) {
      const stored = yield* repository.get(id);

      const { version: actual } = stored.audit;
      return version === undefined || version === actual
        ? stored
        : yield* new BizError.ConcurrencyConflict({ entity, id, expected: version, actual });
    }),
    /** Stores a new document. */
    insert: Effect.fnUntraced(function* ({ next, events }: Decided<A>) {
      yield* repository.insert(next).pipe(Effect.catchTag("AlreadyExists", Effect.die));
      yield* record(next, events);

      return next;
    }),
    /** Stores what was decided of a document, unless nothing changed. */
    save: Effect.fnUntraced(function* (current: A, { next, events }: Decided<A>) {
      if (Equal.equals(next, current)) return current;
      const stored = yield* repository.update(next);
      yield* record(stored, events);

      return stored;
    }),
  };
};

/** Changes a stored document of a company, in one unit of work. */
export const changer =
  <A extends Audit.Audited & { readonly companyId: Tenancy.CompanyId }, K extends A["id"] & string>(
    store: ReturnType<typeof documents<A, K>>,
    companies: Company.CompanyRepository["Service"],
    unitOfWork: UnitOfWork.UnitOfWork["Service"],
  ) =>
  <E, R>(
    load: Effect.Effect<A, Effect.Error<ReturnType<typeof store.load>>, Tenancy.TenantContext>,
    decide: (current: A, company: Company.Company) => Effect.Effect<Decided<A>, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* load;
        const company = yield* companies.get(current.companyId);
        return yield* Effect.flatMap(decide(current, company), (decided) =>
          store.save(current, decided),
        ).pipe(Tenancy.withCompany(current.companyId));
      }),
    );

/** Refuses a command that a document's state does not allow. */
export const expecting = <S extends string>(
  entity: string,
  { id, status }: { readonly id: string; readonly status: S },
  allowed: ReadonlyArray<S>,
  command: string,
): Effect.Effect<void, BizError.InvalidTransition> =>
  Array.contains(allowed, status)
    ? Effect.void
    : Effect.fail(new BizError.InvalidTransition({ entity, id, from: status, command }));

/** Fails when a condition holds. */
export const refuseIf = <E>(isRefused: boolean, error: () => E): Effect.Effect<void, E> =>
  isRefused ? Effect.fail(error()) : Effect.void;
