/**
 * Everything that has happened with a party, in one list: the activities of
 * this package that are done, and what every other module contributes
 * through a `TimelineSource` of the party package.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as ActivityRepository from "./ActivityRepository.js";
import { activitySource, NAME } from "./internal/activitySource.js";
import { everyPage } from "./internal/pages.js";
import { authorizing, validated } from "./internal/service.js";

/** The most entries on a page, whatever a request asks for. */
export const maxEntries = 100;

/** The verbs of {@link actions}. */
export type Verb = "read";

/** The action this service authorises, on the party (`Party::"<id>"`), for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"timeline", Verb> = Authorization.catalogue({
  resource: "timeline",
  entityType: Party.ENTITY,
  verbs: ["read"],
});

const { fields: entryFields } = TimelineSource.TimelineEntry;

/** An entry, and the name of the source it is from. */
export class Entry extends Schema.Class<Entry, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Timeline/Entry",
)({
  ...entryFields,
  /** The source's name: `"crm"` for an activity. */
  source: Schema.String,
}) {}

/** Which entries to read. */
export const Filter = Schema.Struct({
  /** Only entries of these types: `"crm.call"`, `"sales.order-confirmed"`. */
  types: Schema.optionalKey(Schema.Array(TimelineSource.EntryType)),
});

/** Which entries to read. */
export type Filter = typeof Filter.Type;

/** The timeline service's shape. */
export interface Service {
  /**
   * One page of what has happened with the party and with those merged into
   * it, the latest first. Entries at the same time are in order of their
   * source's name and then their id, so that a page starts exactly where the
   * last one ended, whatever has happened since. A page holds at most
   * {@link maxEntries}.
   *
   * `timeline:read` shows every source's entries: no source asks for more.
   */
  readonly forParty: (
    partyId: Party.PartyId,
    filter?: Filter,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Entry>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError | BizError.NotFound,
    Parties.CallContext
  >;
}

/**
 * The timeline service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Timeline extends Context.Service<Timeline, Service>()(
  "@effect-biz-crm/Timeline/Timeline",
) {}

const dependencies = Effect.all(
  {
    activities: Effect.service(ActivityRepository.ActivityRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

/** What a cursor of a timeline's page says it is sorted by. */
const SORT = "timeline";

/** The order of the whole timeline: its sources' own, but for entries at the same time by source first. */
const Order: O.Order<Entry> = O.combineAll([
  O.mapInput(O.flip(DateTime.Order), ({ at }: Entry) => at),
  O.mapInput(O.String, ({ source }: Entry) => source),
  O.mapInput(O.String, ({ id }: Entry) => id),
]);

/** The entry a page ended with. */
type Position = Pick<Entry, "at" | "source" | "id">;

const Keys = Schema.Tuple([Schema.Option(Schema.DateTimeUtc), Schema.Option(Schema.String)]);

const cursorOf = ({ at, source, id }: Position): Page.Cursor =>
  Page.encodeCursor({ sort: SORT, keys: [Option.some(at), Option.some(source)], id });

const invalidCursor = BizError.invalid(["cursor"], "Not a cursor for this query");

/** The entry a request's page starts after. */
const startOf = Effect.fnUntraced(function* ({ cursor }: Page.Request) {
  if (cursor === undefined) return Option.none<Position>();
  const { keys, id } = yield* Effect.fromResult(Page.decodeCursor(cursor, SORT));
  const [at, source] = yield* Effect.mapError(
    Schema.decodeUnknownEffect(Schema.toType(Keys))(keys),
    () => invalidCursor,
  );
  return Option.some(
    yield* Effect.mapError(
      Effect.fromOption(Option.all({ at, source, id: Option.some(id) })),
      () => invalidCursor,
    ),
  );
});

const serviceOf = (
  { activities, parties, authorizer }: Effect.Success<typeof dependencies>,
  given: ReadonlyArray<TimelineSource.TimelineSource>,
): Service => {
  const authorize = authorizing(authorizer, actions);
  const sources = Arr.prepend(given, activitySource(activities));

  /** The parties merged into this one, however many merges ago. */
  const mergedInto = (
    id: Party.PartyId,
  ): Effect.Effect<
    ReadonlyArray<Party.PartyId>,
    BizError.Unavailable | BizError.ValidationError,
    Tenancy.TenantContext
  > =>
    Effect.gen(function* () {
      const found = yield* everyPage((request) =>
        parties.find({ mergedInto: id, archived: "include" }, request),
      );
      const ids = Arr.map(found, (party) => party.id);
      const earlier = yield* Effect.forEach(ids, mergedInto, { concurrency: 1 });
      return Arr.appendAll(ids, Arr.flatten(earlier));
    });

  /** A source's next entries after a position, in its own order. */
  const readAfter = Effect.fnUntraced(function* (
    { name, read }: TimelineSource.TimelineSource,
    after: Option.Option<Position>,
    request: TimelineSource.Request,
  ) {
    const found = yield* Option.match(after, {
      onNone: () => read(request),
      onSome: ({ at, source, id }) =>
        Effect.gen(function* () {
          // Those at the time the last page ended: none of a source sorted before the one it ended with, for they have been shown.
          const tied =
            name < source
              ? []
              : yield* read({
                  ...request,
                  at: { gte: at, lte: at },
                  ...(name === source && { afterId: id }),
                });
          const limit = request.limit - tied.length;
          const earlier = limit > 0 ? yield* read({ ...request, at: { lt: at }, limit }) : [];
          return Arr.appendAll(tied, earlier);
        }),
    });
    return Arr.map(
      found,
      (entry) => new Entry({ ...Struct.pick(entry, Struct.keys(entryFields)), source: name }),
    );
  });

  return {
    forParty: Effect.fn("Timeline.forParty")(function* (id, raw = {}, request = {}) {
      const { types } = yield* validated(Filter, raw);
      const limit = Math.min(yield* Effect.fromResult(Page.limitOf(request)), maxEntries);
      const after = yield* startOf(request);
      yield* authorize("read", id);
      const party = yield* PartyRepository.survivorOf(parties, id);
      const wanted: TimelineSource.Request = {
        partyIds: Arr.prepend(yield* mergedInto(party.id), party.id),
        ...(types !== undefined && { types }),
        // One more than the page, to tell whether there is another.
        limit: limit + 1,
      };
      const found = yield* Effect.forEach(sources, (source) => readAfter(source, after, wanted), {
        concurrency: 1,
      });
      const entries = Arr.sort(Arr.flatten(found), Order);
      const items = Arr.take(entries, limit);
      return {
        items,
        nextCursor: entries.length > limit ? Option.map(Arr.last(items), cursorOf) : Option.none(),
      };
    }),
  };
};

/**
 * The {@link Timeline} service, over the sources of the host's modules and
 * this package's activities. Two sources of one name, or one called `"crm"`,
 * are a defect when the layer is built.
 *
 * @example
 * ```ts
 * import { DateTime, Effect, Layer, Option } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Parties from "@thomasfosterau/effect-biz-party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz-party/ProfileRepository";
 * import * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
 * import * as Activities from "@thomasfosterau/effect-biz-crm/Activities";
 * import * as ActivityRepository from "@thomasfosterau/effect-biz-crm/ActivityRepository";
 * import * as Timeline from "@thomasfosterau/effect-biz-crm/Timeline";
 *
 * // A module of the host's own: a real one reads its store.
 * const orders = TimelineSource.fromEntries("sales", () =>
 *   Effect.succeed([
 *     new TimelineSource.TimelineEntry({
 *       id: "SO-1042",
 *       type: "sales.order-confirmed",
 *       at: DateTime.makeUnsafe("2026-03-02T01:00:00Z"),
 *       title: "Order SO-1042 confirmed",
 *       detail: Option.none(),
 *       record: Option.some({ type: "Order", id: "SO-1042" }),
 *     }),
 *   ]),
 * );
 *
 * const program = Effect.gen(function* () {
 *   const parties = yield* Parties.Parties;
 *   const activities = yield* Activities.Activities;
 *   const timeline = yield* Timeline.Timeline;
 *   const details = new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] });
 *   const { id } = yield* parties.create({ details });
 *   yield* activities.log({
 *     type: "call",
 *     subject: "Asked about delivery",
 *     occurredAt: DateTime.makeUnsafe("2026-03-01T01:00:00Z"),
 *     partyIds: [id],
 *   });
 *   const { items } = yield* timeline.forParty(id);
 *   return items.map(({ type, title }) => `${type}: ${title}`);
 * });
 *
 * const layer = Layer.mergeAll(
 *   Timeline.layer(Effect.succeed([orders])),
 *   Activities.layer,
 *   Parties.layer,
 * ).pipe(
 *   Layer.provide([
 *     ActivityRepository.layerMemory,
 *     PartyRepository.layerMemory,
 *     ProfileRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Localisation.layerDefault,
 *     Extension.layerEmpty,
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log);
 * // ["sales.order-confirmed: Order SO-1042 confirmed", "crm.call: Asked about delivery"]
 * ```
 */
export const layer = <E, R>(
  sources: Effect.Effect<ReadonlyArray<TimelineSource.TimelineSource>, E, R>,
): Layer.Layer<Timeline, E, R | Effect.Services<typeof dependencies>> =>
  Layer.effect(
    Timeline,
    Effect.gen(function* () {
      const given = yield* sources;
      const names = Arr.append(
        Arr.map(given, ({ name }) => name),
        NAME,
      );
      if (Arr.dedupe(names).length < names.length) {
        return yield* Effect.die(`Two timeline sources share a name: ${names.join(", ")}`);
      }
      return serviceOf(yield* dependencies, given);
    }),
  );
