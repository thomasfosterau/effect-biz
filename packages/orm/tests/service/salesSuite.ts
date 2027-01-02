/** Returns and replacements that are started from a ticket, and what its customer sees of them. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
import * as TicketRecords from "@thomasfosterau/effect-biz/service/TicketRecords";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import * as LookUp from "../../src/LookUp.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as SalesLink from "../../src/service/SalesLink.ts";
import * as Service from "../../src/service/Service.ts";
import * as SqlAttachments from "../../src/sql/SqlAttachments.ts";
import { inCompanyWith } from "../../../core/tests/company.fixtures.ts";
import type { On } from "../databases.ts";
import * as Sales from "../sales/fixtures.ts";
import * as SalesStorage from "../sales/sql.ts";

const { asLee, at, decimal, lineFor, newCustomer, newOrder, newShop, refusalOf, ship } = Sales;

const { eq, isType } = Auth.Policy;
const can = (user: string) =>
  Auth.Policy.permit({
    id: `${user}-answers-tickets`,
    principal: eq(Auth.Entity.ref("User", user)),
    resource: isType(Ticket.ENTITY),
  });

/** Ana and Lee answer tickets, and do in sales what its own cases let them. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      ...Sales.policiesFor(Sales.catalogues),
      can("ana"),
      can("lee"),
      ...TicketAccess.policies,
      ...LookUp.policies([Service.lookUp, SalesLink.lookUp]),
    ],
    model: Authorization.model({
      principals: ["User", Auth.System.entityType],
      catalogues: [...Sales.catalogues, TicketAccess.actions],
      entities: { User: PartyAccess.declaration },
    }),
  }),
);

const resolvers = Layer.effect(
  Auth.Authorizer.EntityResolver,
  Effect.map(
    Effect.all({ User: PartyDirectory.resolver(), Ticket: Service.resolver }, { concurrency: 1 }),
    Authorization.composeResolvers,
  ),
);

const servicesOver = <E>(database: On<E>["database"]) =>
  SalesLink.layer.pipe(
    Layer.provideMerge(
      Service.layer().pipe(
        Layer.provide(
          TicketRecords.layer(Effect.all([SalesLink.customerRecords], { concurrency: 1 })),
        ),
      ),
    ),
    Layer.provideMerge(
      Attachments.layer().pipe(Layer.provide([BlobStore.layerMemory, SqlAttachments.layer])),
    ),
    Layer.provideMerge(
      Sales.servicesUnder(
        Layer.provideMerge(authorizer, resolvers),
        SalesStorage.storesIn(database, [Service.module]),
      ),
    ),
    Layer.provide(Extension.layer([])),
  );

const inCompany = inCompanyWith([...Sales.numbered, ["T", Ticket.DOCUMENT_TYPE]]);

const asCustomer = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Authorization.withActor(),
    Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "sam")),
  );

const orderOf = (id: string) => ({ type: "SalesOrder", id });
const returnOf = (id: string) => ({ type: "SalesReturn", id });

/** Sam, whose account is `sam`, and a ticket of theirs. */
const askedBySam = Effect.fnUntraced(function* () {
  const parties = yield* Parties.Parties;
  const tickets = yield* Tickets.Tickets;
  const { id: sam } = yield* parties.create({
    details: new Party.Person({
      givenName: "Sam",
      familyName: Option.none(),
      preferredName: Option.none(),
    }),
  });
  yield* parties.linkAccount(sam, { type: "User", id: "sam" });
  const { id: ticketId } = yield* tickets.open({
    subject: "My mug came broken",
    message: "The handle is off.",
    requesterId: sam,
    channel: "email",
  });

  return { sam, ticketId };
});

/** A ticket about an order of five mugs, all shipped. */
const brokenMugs = Effect.fnUntraced(function* () {
  const { customerId, mug } = yield* newShop();
  const tickets = yield* Tickets.Tickets;
  const order = yield* newOrder([lineFor(mug, "5")], customerId);
  yield* (yield* SalesOrders.SalesOrders).recordFulfilment(order.id, [ship(at(order, 0), "5")]);
  const asked = yield* askedBySam();
  yield* tickets.linkRecord(asked.ticketId, { record: orderOf(order.id) });

  return { ...asked, customerId, mug, order };
});

const sendBack = ({ id, lines }: SalesOrder.SalesOrder, amount: string) => ({
  orderId: id,
  lines: Array.map(lines, (line) => ({
    lineId: line.id,
    quantity: decimal(amount),
    reason: "damaged",
    disposition: "restock" as const,
  })),
});

const sendAgain = ({ id, lines }: SalesOrder.SalesOrder, amount: string) => ({
  orderId: id,
  lines: Array.map(lines, (line) => ({ lineId: line.id, quantity: decimal(amount) })),
  reason: "It came broken",
});

const recordsOn = (id: Ticket.TicketId) =>
  Effect.map(
    Tickets.Tickets.use((tickets) => tickets.get(id)),
    (ticket) => Array.map(Ticket.recordsOf(ticket), ({ record }) => record),
  );

/** Registers the cases on one database, each with a company of its own. */
export const salesSuite = <Failure>({ name, database, guard }: On<Failure>): void => {
  const services = servicesOver(database);
  layer(services, { buildPerTest: true })(`tickets and sales, ${name}`, (it) => {
    const test = <E>(
      label: string,
      run: () => Effect.Effect<
        void,
        E,
        Layer.Success<typeof services> | Parties.CallContext | Tenancy.CompanyContext
      >,
    ) => it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run))));

    test("a return started from a ticket is linked both ways, and twice at once makes one", () =>
      Effect.gen(function* () {
        const links = yield* SalesLink.TicketOrders;
        const tickets = yield* Tickets.Tickets;
        const returns = yield* SalesReturns.SalesReturns;
        const { ticketId, order } = yield* brokenMugs();
        const start = links.requestReturn(ticketId, sendBack(order, "1"));
        const started = yield* Effect.all([start, start, start], {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        const ids = Array.dedupe(Array.map(started, ({ id }) => id));
        expect(ids).toHaveLength(1);
        const { items } = yield* returns.find({});
        expect(Array.map(items, ({ id }) => id)).toEqual(ids);
        const { id } = yield* links.requestReturn(ticketId, sendBack(order, "2"));
        expect([id]).toEqual(ids);
        expect(yield* recordsOn(ticketId)).toEqual([orderOf(order.id), returnOf(id)]);
        const found = yield* tickets.find({ record: returnOf(id) });
        expect(Array.map(found.items, (ticket) => ticket.id)).toEqual([ticketId]);
        // Once it is over, more may come back.
        yield* returns.reject(id);
        const next = yield* links.requestReturn(ticketId, sendBack(order, "2"));
        expect(yield* recordsOn(ticketId)).toEqual([
          orderOf(order.id),
          returnOf(id),
          returnOf(next.id),
        ]);
      }));

    test("a replacement costs nothing, goes where the order went, and is drafted once", () =>
      Effect.gen(function* () {
        const links = yield* SalesLink.TicketOrders;
        const orders = yield* SalesOrders.SalesOrders;
        const { ticketId, order, customerId, mug } = yield* brokenMugs();
        const made = yield* links.draftReplacement(ticketId, sendAgain(order, "2"));
        expect(made).toMatchObject({ customerId, status: "draft", shipTo: order.shipTo });
        expect(at(made, 0).variantId).toEqual(Option.some(mug.variantId));
        expect(BigDecimal.format(at(made, 0).quantity.amount)).toBe("2");
        expect(Sales.amountOf(made.totals.total)).toBe("0");
        const again = yield* links.draftReplacement(ticketId, sendAgain(order, "2"));
        expect(again.id).toBe(made.id);
        expect(yield* recordsOn(ticketId)).toEqual([orderOf(order.id), orderOf(made.id)]);
        yield* orders.archive(made.id);
        const next = yield* links.draftReplacement(ticketId, sendAgain(order, "1"));
        expect(next.id).not.toBe(made.id);
      }));

    test("neither is started without what the caller needs, and nothing is left of it", () =>
      Effect.gen(function* () {
        const links = yield* SalesLink.TicketOrders;
        const orders = yield* SalesOrders.SalesOrders;
        const { ticketId, order, customerId, mug } = yield* brokenMugs();
        const other = yield* newOrder([lineFor(mug, "1")], customerId);
        expect(
          yield* Effect.all(
            [
              refusalOf(links.requestReturn(ticketId, sendBack(other, "1"))),
              refusalOf(links.draftReplacement(ticketId, sendAgain(other, "1"))),
              refusalOf(links.requestReturn(ticketId, sendBack(order, "6"))),
              refusalOf(links.draftReplacement(ticketId, sendAgain(order, "6"))),
              refusalOf(
                links.draftReplacement(ticketId, { ...sendAgain(other, "1"), orderId: order.id }),
              ),
              // Lee may not set a price.
              refusalOf(asLee(links.draftReplacement(ticketId, sendAgain(order, "1")))),
              refusalOf(asCustomer(links.requestReturn(ticketId, sendBack(order, "1")))),
            ],
            { concurrency: 1 },
          ),
        ).toEqual([
          "service.order-not-linked",
          "service.order-not-linked",
          "sales.not-returnable",
          "service.not-replaceable",
          "service.not-replaceable",
          "Forbidden",
          "Forbidden",
        ]);
        expect(yield* recordsOn(ticketId)).toEqual([orderOf(order.id)]);
        expect((yield* orders.find({})).items).toHaveLength(2);
      }));

    test("a customer sees their own orders and returns, and never another customer's", () =>
      Effect.gen(function* () {
        const links = yield* SalesLink.TicketOrders;
        const tickets = yield* Tickets.Tickets;
        const parties = yield* Parties.Parties;
        const customers = yield* CustomerTickets.CustomerTickets;
        const { ticketId, sam, order, customerId, mug } = yield* brokenMugs();
        const started = yield* links.requestReturn(ticketId, sendBack(order, "1"));
        // A draft is the staff's business.
        yield* links.draftReplacement(ticketId, sendAgain(order, "1"));
        const others = yield* newOrder([lineFor(mug, "1")], yield* newCustomer("Other Pty Ltd"));
        const own = yield* newOrder([lineFor(mug, "1")], sam);
        yield* Effect.forEach(
          [
            orderOf(others.id),
            orderOf(own.id),
            { ...orderOf(own.id), system: "shopify" },
            orderOf("so-1"),
            { type: "Shipment", id: own.id },
          ],
          (record) => tickets.linkRecord(ticketId, { record }),
          { concurrency: 1, discard: true },
        );
        const shown = Effect.all(
          [
            Effect.map(customers.get(ticketId), ({ records }) => records),
            Effect.map(customers.find({}), ({ items }) =>
              Array.flatMap(items, ({ records }) => records),
            ),
          ],
          { concurrency: 1 },
        ).pipe(asCustomer);
        expect(yield* shown).toEqual([[orderOf(own.id)], [orderOf(own.id)]]);
        yield* parties.relate(sam, { kind: "contact-of", partyId: customerId });
        expect(yield* shown).toEqual([[orderOf(own.id)], [orderOf(own.id)]]);
        yield* parties.relate(sam, {
          kind: "contact-of",
          partyId: customerId,
          role: PartyAccess.MANAGER,
        });
        const all = [orderOf(order.id), returnOf(started.id), orderOf(own.id)];
        expect(yield* shown).toEqual([all, all]);
      }));
  });
};
