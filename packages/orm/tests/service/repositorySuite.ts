/** The repository contract, and each condition of a `TicketQuery`, on every database. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Struct from "effect/Struct";
import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import { TicketStores } from "../../src/service/internal/stores.ts";
import { newTicket, otherTenant, tenant } from "./fixtures.ts";
import type { Storage } from "./ticketsSuite.ts";

const contract = Testing.repositoryContract({
  repository: TicketStores.from("tickets"),
  make: newTicket(),
  change: (ticket) =>
    new Ticket.Ticket({ ...Struct.omit(ticket, ["subject"]), subject: "Renamed" }),
});

const sam = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");
const kim = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");
const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000c3");
const billing = Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000c4");

const guestOf = (email: string) =>
  new Ticket.GuestContact({ email, name: Option.some("Pat O'Neil") });
const partyOf = (partyId: Party.PartyId, guest?: Ticket.GuestContact) =>
  new Ticket.PartyRequester({ partyId, guest: Option.fromUndefinedOr(guest) });

const dueOn = (day: number) => Option.some(DateTime.makeUnsafe(`2026-07-0${day}T00:00:00Z`));

const rated = Option.some(
  new Ticket.Rating({
    score: 4,
    comment: Option.some("Quick"),
    ratedAt: DateTime.makeUnsafe("2026-07-04T00:00:00Z"),
  }),
);

const linked = (record: TimelineSource.RecordRef) =>
  new Ticket.RecordLink({ record, startedFrom: Option.none() });

/** Tickets that differ in what a query asks of them. */
const variants: ReadonlyArray<Partial<Ticket.Ticket>> = [
  { requester: partyOf(sam), organisationId: Option.some(acme) },
  { requester: partyOf(sam, guestOf("pat@example.com")), status: "resolved", rating: rated },
  { requester: partyOf(kim), organisationId: Option.some(acme), priority: "urgent" },
  { requester: new Ticket.GuestRequester({ guest: guestOf("Pat@Example.com") }) },
  {
    requester: partyOf(kim),
    assignee: Option.some({ type: "User", id: "bo" }),
    queueId: Option.some(billing),
  },
  { requester: partyOf(kim), assignee: Option.some({ type: "Bot", id: "bo" }), channel: "phone" },
  {
    requester: partyOf(kim),
    dueAt: dueOn(3),
    alertAt: dueOn(2),
    records: Option.some([
      linked({ type: "SalesReturn", id: "1" }),
      linked({ type: "SalesOrder", id: "1", system: "shopify" }),
    ]),
  },
  {
    requester: partyOf(kim),
    dueAt: dueOn(1),
    alertAt: dueOn(1),
    channel: "phone",
    records: Option.some([linked({ type: "SalesOrder", id: "1" })]),
  },
];

const { text } = Auth.ReadScope;
const scopeOf = (
  predicate: Auth.ReadScope.Predicate,
  sets: ReadonlyArray<string> = [],
): Auth.ReadScope.ReadScope => ({ _tag: "Filter", predicate, sets });
const eq = (attribute: string, value: string): Auth.ReadScope.Predicate => ({
  _tag: "Eq",
  attribute,
  value: text(value),
});
const own = eq("requester", sam);
const managed = eq("organisation", acme);

/** Each query, by what it exercises, and which of the variants meet it. */
const queries: ReadonlyArray<readonly [string, Ticket.TicketQuery, ReadonlyArray<number>]> = [
  ["requester", { requester: sam }, [0, 1]],
  ["organisation", { organisation: acme }, [0, 2]],
  ["a party on either side", { parties: [acme, sam] }, [0, 1, 2]],
  ["none of no parties", { parties: [] }, []],
  ["assignee, by type and id", { assignee: { type: "User", id: "bo" } }, [4]],
  ["queue", { queue: billing }, [4]],
  ["guest email, in any case, once unlinked", { guestEmail: " PAT@example.com " }, [3]],
  ["a record", { record: { type: "SalesOrder", id: "1" } }, [7]],
  [
    "a record of another system",
    { record: { type: "SalesOrder", id: "1", system: "shopify" } },
    [6],
  ],
  ["a due time, without those that have none", { sort: [{ field: "dueAt" }] }, [6, 7]],
  ["due by a time", { range: { dueAt: { lt: DateTime.makeUnsafe("2026-07-02T00:00:00Z") } } }, [7]],
  ["everything visible", { visibleTo: Auth.ReadScope.allowAll }, [0, 1, 2, 3, 4, 5, 6, 7]],
  ["nothing visible", { visibleTo: Auth.ReadScope.deny }, []],
  ["own or managed", { visibleTo: scopeOf({ _tag: "Or", predicates: [own, managed] }) }, [0, 1, 2]],
  [
    "not own, a guest's included",
    { visibleTo: scopeOf({ _tag: "Not", predicate: own }) },
    [2, 3, 4, 5, 6, 7],
  ],
  ["a guest's", { visibleTo: scopeOf({ _tag: "IsNull", attribute: "requester" }) }, [3]],
  ["an id that is no UUID", { visibleTo: scopeOf(eq("organisation", "acme")) }, []],
  ["an attribute there is no column for", { visibleTo: scopeOf(eq("assignee", "bo")) }, []],
  [
    "a scope with core's conditions",
    {
      visibleTo: scopeOf({ _tag: "Or", predicates: [own, managed] }),
      eq: { status: "open" },
      sort: [{ field: "lastMessageAt", direction: "desc" }],
    },
    [0, 2],
  ],
];

/** Registers the cases over one storage. */
export const repositorySuite = <E>({
  name,
  stores,
  guard = () => Effect.void,
}: Storage<E>): void => {
  const services = TicketStores.layer.pipe(
    Layer.provideMerge(stores),
    Layer.merge(Id.layerSequential),
  );
  layer(services, { buildPerTest: true })(`the ticket repository ${name}`, (it) => {
    Array.forEach(contract, (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );

    it.effect("finds what each condition admits, a page at a time", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const tickets = yield* TicketStores.from("tickets");
        const seed = Effect.forEach(
          variants,
          (variant) =>
            Effect.tap(
              Effect.map(
                newTicket(),
                (ticket) => new Ticket.Ticket({ ...Struct.omit(ticket, []), ...variant }),
              ),
              (ticket) => tickets.insert(ticket),
            ),
          { concurrency: 1 },
        );
        yield* Tenancy.withTenant(seed, otherTenant);
        const stored = yield* seed;
        // The database gives back every field as it was written.
        expect(yield* tickets.getMany(Array.map(stored, ({ id }) => id))).toEqual(stored);

        const positions = Array.map(stored, ({ id }) => id);
        yield* Effect.forEach(
          queries,
          ([label, query, expected]) =>
            Effect.gen(function* () {
              const first = yield* tickets.find(query, { limit: 1 });
              const rest = yield* Option.match(first.nextCursor, {
                onNone: () => Effect.succeed([]),
                onSome: (cursor) =>
                  Effect.map(tickets.find(query, { cursor }), ({ items }) => items),
              });
              const found = [...first.items, ...rest];
              const which = Array.map(found, ({ id }) => positions.indexOf(id));
              expect(Array.sort(which, Order.Number), label).toEqual(expected);
            }),
          { concurrency: 1, discard: true },
        );
      }).pipe(Tenancy.withTenant(tenant), Actor.withActor(Actor.system("test"))),
    );
  });
};
