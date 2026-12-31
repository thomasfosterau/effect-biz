/** The repository contract, and that `find` agrees with `TicketRepository.matches`, whatever stores the tickets. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Ticket from "../../src/service/Ticket.ts";
import * as TicketRepository from "../../src/service/TicketRepository.ts";
import { newTicket, otherTenant, tenant } from "./fixtures.ts";
import type { Storage } from "./ticketsSuite.ts";

const contract = Testing.repositoryContract({
  repository: Effect.service(TicketRepository.TicketRepository),
  make: newTicket(),
  change: (ticket) =>
    new Ticket.Ticket({ ...Struct.omit(ticket, ["subject"]), subject: "Renamed" }),
});

const sam = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");
const kim = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");
const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000c3");

const guestOf = (email: string) =>
  new Ticket.GuestContact({ email, name: Option.some("Pat O'Neil") });
const partyOf = (partyId: Party.PartyId, guest?: Ticket.GuestContact) =>
  new Ticket.PartyRequester({ partyId, guest: Option.fromUndefinedOr(guest) });

/** Tickets that differ in what a query asks of them. */
const variants: ReadonlyArray<Partial<Ticket.Ticket>> = [
  { requester: partyOf(sam), organisationId: Option.some(acme) },
  { requester: partyOf(sam, guestOf("pat@example.com")), status: "resolved" },
  { requester: partyOf(kim), organisationId: Option.some(acme), priority: "urgent" },
  { requester: new Ticket.GuestRequester({ guest: guestOf("Pat@Example.com") }) },
  { requester: partyOf(kim), assignee: Option.some({ type: "User", id: "bo" }) },
  { requester: partyOf(kim), assignee: Option.some({ type: "Bot", id: "bo" }), channel: "phone" },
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

/** Each query, by what it exercises, and how many of the variants meet it. */
const queries: ReadonlyArray<readonly [string, TicketRepository.TicketQuery, number]> = [
  ["requester", { requester: sam }, 2],
  ["organisation", { organisation: acme }, 2],
  ["a party on either side", { parties: [acme, sam] }, 3],
  ["none of no parties", { parties: [] }, 0],
  ["assignee, by type and id", { assignee: { type: "User", id: "bo" } }, 1],
  ["guest email, in any case, once unlinked", { guestEmail: " PAT@example.com " }, 1],
  ["everything visible", { visibleTo: Auth.ReadScope.allowAll }, 6],
  ["nothing visible", { visibleTo: Auth.ReadScope.deny }, 0],
  ["own or managed", { visibleTo: scopeOf({ _tag: "Or", predicates: [own, managed] }) }, 3],
  ["not own, a guest's included", { visibleTo: scopeOf({ _tag: "Not", predicate: own }) }, 4],
  ["a guest's", { visibleTo: scopeOf({ _tag: "IsNull", attribute: "requester" }) }, 1],
  ["an id that is no UUID", { visibleTo: scopeOf(eq("organisation", "acme")) }, 0],
  ["an attribute there is no column for", { visibleTo: scopeOf(eq("assignee", "bo")) }, 0],
  [
    "a scope with core's conditions",
    {
      visibleTo: scopeOf({ _tag: "Or", predicates: [own, managed] }),
      eq: { status: "open" },
      sort: [{ field: "lastMessageAt", direction: "desc" }],
    },
    2,
  ],
];

/** Registers the cases over one storage. */
export const repositorySuite = <E>({
  name,
  stores,
  guard = () => Effect.void,
}: Storage<E>): void => {
  const services = Layer.merge(stores, Id.layerSequential);
  layer(services, { buildPerTest: true })(`the ticket repository ${name}`, (it) => {
    Array.forEach(contract, (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );

    it.effect("finds what TicketRepository.matches does, a page at a time", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const tickets = yield* TicketRepository.TicketRepository;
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

        yield* Effect.forEach(
          queries,
          ([label, query, count]) =>
            Effect.gen(function* () {
              const first = yield* tickets.find(query, { limit: 1 });
              const rest = yield* Option.match(first.nextCursor, {
                onNone: () => Effect.succeed([]),
                onSome: (cursor) =>
                  Effect.map(tickets.find(query, { cursor }), ({ items }) => items),
              });
              const found = [...first.items, ...rest];
              expect(found, label).toHaveLength(count);
              expect(
                Array.every(found, (ticket) => TicketRepository.matches(ticket, query)),
                label,
              ).toBe(true);
            }),
          { concurrency: 1, discard: true },
        );
      }).pipe(Tenancy.withTenant(tenant), Actor.withActor(Actor.system("test"))),
    );
  });
};
