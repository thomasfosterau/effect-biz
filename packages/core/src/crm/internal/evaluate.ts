import * as BizError from "../../BizError.js";
import type * as Extension from "../../Extension.js";
import * as Page from "../../Page.js";
import type * as Tenancy from "../../Tenancy.js";
import type * as LastOrders from "../../party/LastOrders.js";
import * as Party from "../../party/Party.js";
import type * as PartyRepository from "../../party/PartyRepository.js";
import * as Profile from "../../party/Profile.js";
import type * as ProfileRepository from "../../party/ProfileRepository.js";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Consent from "../Consent.js";
import type * as ConsentRepository from "../ConsentRepository.js";
import type * as OpportunityRepository from "../OpportunityRepository.js";
import * as Segment from "../Segment.js";
import { everyPage } from "./pages.js";

/** The most batches of parties one page reads. */
const maxBatches = 10;

/** The fewest parties a batch reads, so that a small page of a rare segment is not many reads. */
const minBatch = 200;

/** What a cursor of a segment's page says it is sorted by. */
const SORT = "segment";

const isPartyId = Schema.is(Party.PartyId);

/** What a read of the stores fails with. */
type ReadError = BizError.Unavailable | BizError.ValidationError;

const cursorOf = (id: Party.PartyId): Page.Cursor =>
  Page.encodeCursor({ sort: SORT, keys: [], id });

/** The party id a request's page starts after. */
const startOf = Effect.fnUntraced(function* ({ cursor }: Page.Request) {
  if (cursor === undefined) return Option.none<Party.PartyId>();
  const { id } = yield* Effect.fromResult(Page.decodeCursor(cursor, SORT));

  return isPartyId(id)
    ? Option.some(id)
    : yield* BizError.invalid(["cursor"], "Not a cursor for this query");
});

/** A stored condition as a repository takes it: it reads the namespace and the fields alone. */
const conditionOf = ({ namespace, fields }: Segment.ExtensionCriterion): Extension.Condition => ({
  extension: { entity: Party.ENTITY, namespace, codec: Schema.Json },
  fields,
});

/** The criteria that need nothing but the party, and that its query may only narrow. */
const isWithin =
  ({ roles, tags, locations }: Segment.Criteria) =>
  (party: Party.Party): boolean =>
    (roles === undefined || Array.some(roles, (role) => party.roles.includes(role))) &&
    (tags === undefined || Array.some(tags, (tag) => party.tags.includes(tag))) &&
    (locations === undefined ||
      Array.some(party.addresses, ({ address }) =>
        Array.some(
          locations,
          ({ country, subdivision }) =>
            address.country === country &&
            (subdivision === undefined || Option.contains(address.subdivision, subdivision)),
        ),
      ));

/** The only value of a criterion, which the query can look for. */
const only = <A>(values: ReadonlyArray<A> = []) =>
  values.length === 1 ? Option.getOrUndefined(Array.head(values)) : undefined;

/** The parties that these records are about. */
const about = (
  parties: ReadonlyArray<Party.Party>,
  records: ReadonlyArray<{ readonly partyId: Party.PartyId }>,
) => {
  const ids = HashSet.fromIterable(Array.map(records, ({ partyId }) => partyId));
  return Array.filter(parties, ({ id }) => HashSet.has(ids, id));
};

/** Some of the parties a segment may hold, and the last id read when there may be more. */
interface Batch {
  readonly parties: ReadonlyArray<Party.Party>;
  readonly next: Option.Option<Party.PartyId>;
}

/** Reads a page of the parties a definition holds who have consented on every channel given. */
export const evaluator = ({
  consents,
  opportunities,
  lastOrders,
  parties,
  profiles,
}: {
  readonly consents: ConsentRepository.Port;
  readonly opportunities: OpportunityRepository.Port;
  readonly lastOrders: LastOrders.Port;
  readonly parties: PartyRepository.Port;
  readonly profiles: ProfileRepository.ProfileRepository["Service"];
}) => {
  /** Those of the parties in one of a company's customer groups. */
  const inGroups = Effect.fnUntraced(function* (
    found: ReadonlyArray<Party.Party>,
    { companyId, groups }: Segment.CustomerGroups,
  ) {
    const held = yield* profiles.customers.getMany(
      Array.map(found, ({ id }) => Profile.profileIdOf(companyId, id)),
    );

    return about(
      found,
      Array.filter(
        held,
        ({ group, audit }) =>
          Option.isNone(audit.archivedAt) && Option.exists(group, (each) => groups.includes(each)),
      ),
    );
  });

  /** Those of the parties with an open opportunity in one of a pipeline's stages. */
  const inStages = Effect.fnUntraced(function* (
    found: ReadonlyArray<Party.Party>,
    { pipelineId, stageIds }: Segment.OpportunityStages,
  ) {
    const partyIds = Array.map(found, ({ id }) => id);
    const held = yield* everyPage((request) =>
      opportunities.find(
        { partyIds, eq: { status: "open", pipelineId }, in: { stageId: stageIds } },
        request,
      ),
    );

    return about(
      found,
      Array.flatMap(held, ({ partyId, contactId }) =>
        Array.map([partyId, ...Option.toArray(contactId)], (id) => ({ partyId: id })),
      ),
    );
  });

  /** Those of the parties whose last order was so many days ago. */
  const lastOrderedWithin = Effect.fnUntraced(function* (
    found: ReadonlyArray<Party.Party>,
    { atLeastDaysAgo, atMostDaysAgo }: Segment.LastOrdered,
  ) {
    const now = yield* DateTime.now;
    const last = yield* lastOrders.lastOrderedAt(Array.map(found, ({ id }) => id));

    return Array.filter(found, ({ id }) =>
      Option.exists(
        HashMap.get(last, id),
        (at) =>
          (atLeastDaysAgo === undefined ||
            DateTime.isLessThanOrEqualTo(at, DateTime.subtract(now, { days: atLeastDaysAgo }))) &&
          (atMostDaysAgo === undefined ||
            DateTime.isGreaterThanOrEqualTo(at, DateTime.subtract(now, { days: atMostDaysAgo }))),
      ),
    );
  });

  /** Those of the parties who have consented on a channel. */
  const consenting = Effect.fnUntraced(function* (
    found: ReadonlyArray<Party.Party>,
    channel: Consent.Channel,
  ) {
    const held = yield* consents.getMany(
      Array.map(found, ({ id }) => Consent.consentIdOf(id, channel)),
    );

    return about(
      found,
      Array.filter(held, ({ status }) => status === "granted"),
    );
  });

  /** How the next parties of a definition after an id are read. */
  const readerOf = Match.type<Segment.Definition>().pipe(
    Match.tag("Dynamic", ({ criteria }) => {
      const {
        kind,
        roles,
        tags,
        extensions = [],
        customerGroups,
        opportunityStages,
        lastOrdered,
      } = criteria;
      const role = only(roles);
      const tag = only(tags);
      const query: PartyRepository.PartyQuery = {
        ...(kind !== undefined && { kind }),
        ...(role !== undefined && { role }),
        ...(tag !== undefined && { tag }),
        extensions: Array.map(extensions, conditionOf),
      };
      return Effect.fnUntraced(function* (after: Option.Option<Party.PartyId>, limit: number) {
        const { items, nextCursor } = yield* parties.find(
          Option.match(after, {
            onNone: () => query,
            onSome: (gt) => ({ ...query, range: { id: { gt } } }),
          }),
          { limit },
        );
        const within = Array.filter(items, isWithin(criteria));
        const grouped =
          customerGroups === undefined ? within : yield* inGroups(within, customerGroups);
        const staged =
          opportunityStages === undefined ? grouped : yield* inStages(grouped, opportunityStages);
        const batch: Batch = {
          parties:
            lastOrdered === undefined ? staged : yield* lastOrderedWithin(staged, lastOrdered),
          next: Option.andThen(nextCursor, () => Option.map(Array.last(items), ({ id }) => id)),
        };

        return batch;
      });
    }),
    Match.tag("Static", ({ partyIds }) =>
      Effect.fnUntraced(function* (after: Option.Option<Party.PartyId>, limit: number) {
        const rest = Array.filter(partyIds, (id) => !Option.exists(after, (last) => id <= last));
        const ids = Array.take(rest, limit);
        const found = yield* parties.getMany(ids);

        const batch: Batch = {
          parties: Array.filter(
            found,
            ({ mergedInto, audit }) => Option.isNone(mergedInto) && Option.isNone(audit.archivedAt),
          ),
          next: rest.length > ids.length ? Array.last(ids) : Option.none(),
        };
        return batch;
      }),
    ),
    Match.exhaustive,
  );

  return Effect.fnUntraced(function* (
    definition: Segment.Definition,
    channels: ReadonlyArray<Consent.Channel>,
    request: Page.Request = {},
  ) {
    const limit = yield* Effect.fromResult(Page.limitOf(request));
    const start = yield* startOf(request);
    const read = readerOf(definition);
    const size = Math.max(limit, minBatch);

    const collect = Effect.fnUntraced(function* (
      after: Option.Option<Party.PartyId>,
      taken: ReadonlyArray<Party.Party>,
      batches: number,
    ): Effect.fn.Return<Page.Page<Party.Party>, ReadError, Tenancy.TenantContext> {
      const batch = yield* read(after, size);
      const consented = yield* Effect.reduce(channels, () => batch.parties, consenting);

      const items = Array.appendAll(taken, consented);
      if (items.length > limit) {
        const kept = Array.take(items, limit);
        return { items: kept, nextCursor: Option.map(Array.last(kept), ({ id }) => cursorOf(id)) };
      }
      return Option.isSome(batch.next) && items.length < limit && batches > 1
        ? yield* collect(batch.next, items, batches - 1)
        : { items, nextCursor: Option.map(batch.next, cursorOf) };
    });
    return yield* collect(start, [], maxBatches);
  });
};
