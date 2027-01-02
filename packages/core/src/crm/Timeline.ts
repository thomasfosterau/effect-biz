/**
 * Everything that has happened with a party, in one list: the activities of
 * this module that are done, and what every other module contributes
 * through a `TimelineSource` of the party module.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Page from "../Page.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as TimelineSource from "../party/TimelineSource.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { authorizing, validated } from "../internal/service.js";

/** The name of the source that a provider of the CRM gives of its activities, and the prefix of its entries' types. */
export const NAME = "crm";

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
  "@effect-biz/crm/Timeline/Entry",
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
  "@effect-biz/crm/Timeline/Timeline",
) {}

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

/**
 * The parties whose entries are one party's: the survivor of this one's
 * merges, and every party merged into it, however many merges ago.
 */
export type MergedWith = (
  id: Party.PartyId,
) => Effect.Effect<
  Array.NonEmptyReadonlyArray<Party.PartyId>,
  BizError.NotFound | BizError.Unavailable | BizError.ValidationError,
  Tenancy.TenantContext
>;

const serviceOf = (
  {
    mergedWith,
    authorizer,
  }: {
    readonly mergedWith: MergedWith;
    readonly authorizer: Auth.Authorizer.Authorizer["Service"];
  },
  sources: ReadonlyArray<TimelineSource.TimelineSource>,
): Service => {
  const authorize = authorizing(authorizer, actions);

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

          return Array.appendAll(tied, earlier);
        }),
    });

    return Array.map(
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
      const wanted: TimelineSource.Request = {
        partyIds: yield* mergedWith(id),
        ...(types !== undefined && { types }),
        // One more than the page, to tell whether there is another.
        limit: limit + 1,
      };
      const found = yield* Effect.forEach(sources, (source) => readAfter(source, after, wanted), {
        concurrency: 1,
      });

      const entries = Array.sort(Array.flatten(found), Order);
      const items = Array.take(entries, limit);
      return {
        items,
        nextCursor:
          entries.length > limit ? Option.map(Array.last(items), cursorOf) : Option.none(),
      };
    }),
  };
};

/**
 * The service over the sources of a host's modules, which it puts in one
 * order. The CRM's own provider gives its activities as the source
 * {@link NAME}. Two sources of one name are a defect.
 */
export const make = (
  sources: ReadonlyArray<TimelineSource.TimelineSource>,
  mergedWith: MergedWith,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.gen(function* () {
    const names = Array.map(sources, ({ name }) => name);
    if (Array.dedupe(names).length < names.length) {
      return yield* Effect.die(`Two timeline sources share a name: ${names.join(", ")}`);
    }

    return serviceOf(
      {
        mergedWith,
        authorizer: yield* Effect.service(Auth.Authorizer.Authorizer),
      },
      sources,
    );
  });
