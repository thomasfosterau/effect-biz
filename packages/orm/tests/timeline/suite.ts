/** Integration: what sales and purchasing show on a party's timeline, in the CRM's own, over their tables. */
import { layer } from "@effect/vitest";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Crm from "../../src/crm/Crm.ts";
import * as LookUp from "../../src/LookUp.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as PurchasingTimeline from "../../src/purchasing/PurchasingTimeline.ts";
import * as SalesTimeline from "../../src/sales/SalesTimeline.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import type { On } from "../databases.ts";
import * as Buying from "../purchasing/fixtures.ts";
import { storesIn } from "../purchasing/sql.ts";
import * as Selling from "../sales/fixtures.ts";

const servicesOn = <E>(database: On<E>["database"]) =>
  Layer.merge(
    Crm.layerTimeline(
      Effect.all([SalesTimeline.source, PurchasingTimeline.source], { concurrency: 1 }),
    ),
    // Nothing else of the CRM is asked for.
    Layer.effectDiscard(
      Effect.orDie(Migrator.run([Foundation.module, PartyDirectory.module, Crm.module])),
    ),
  ).pipe(
    Layer.provideMerge(
      Buying.servicesWith(
        storesIn(database),
        [Quotations.actions, SalesReturns.actions, Activities.actions, Timeline.actions],
        LookUp.policies([Crm.lookUp]),
      ),
    ),
  );

const later = TestClock.adjust("1 hour");

/** The whole of a party's timeline, in pages of a size. */
const pagesOf = (
  id: Party.PartyId,
  request: Page.Request,
  filter: Timeline.Filter = {},
): Effect.Effect<
  ReadonlyArray<Timeline.Entry>,
  Effect.Error<ReturnType<Timeline.Service["forParty"]>>,
  Timeline.Timeline | Parties.CallContext
> =>
  Effect.flatMap(
    Timeline.Timeline.use((timeline) => timeline.forParty(id, filter, request)),
    ({ items, nextCursor }) =>
      Option.match(nextCursor, {
        onNone: () => Effect.succeed(items),
        onSome: (cursor) =>
          Effect.map(pagesOf(id, { ...request, cursor }, filter), Array.prependAll(items)),
      }),
  );

const titlesOf = Array.map(({ title }: Timeline.Entry) => title);

/** Somebody who buys from the company and sells to it. */
const newPartner = Effect.fnUntraced(function* (legalName: string) {
  const id = yield* Selling.newCustomer(legalName);
  yield* Parties.Parties.use((parties) => parties.addRole(id, "supplier"));
  yield* Profiles.Profiles.use((profiles) =>
    Effect.flatMap(Tenancy.currentCompany, (company) =>
      profiles.setSupplierProfile(company, id, {}),
    ),
  );

  return id;
});

/** What is never to be read on a timeline. */
const secret = "The margin is thin";

/** A company that buys and sells, and a mug that it sells. */
const newBusiness = Effect.fnUntraced(function* () {
  const { approval } = yield* Selling.Host;
  yield* Ref.set(approval, "approved");
  yield* Buying.boApproves(PurchaseOrder.ENTITY, "1000000");
  return yield* Selling.newShop();
});

/** Every rule of the timelines of documents, on one database. */
export const timelineSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`documents on a timeline, ${name}`, (it) => {
    it.effect("has what a party bought and what it sold, in order, whatever the page", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { mug } = yield* newBusiness();
        const quotations = yield* Quotations.Quotations;
        const sales = yield* SalesOrders.SalesOrders;
        const returns = yield* SalesReturns.SalesReturns;
        const requests = yield* RequestsForQuotation.RequestsForQuotation;
        const purchases = yield* PurchaseOrders.PurchaseOrders;
        const receiving = yield* Receiving.Receiving;
        const party = yield* newPartner("Clay Pty Ltd");
        const old = yield* newPartner("Clay Trading");

        // The oldest changes last, so it is read first and its first entry is shown last.
        const purchase = yield* Buying.sentOrder(old, [Buying.hoursOf("4")], { note: secret });
        yield* later;
        const quotation = yield* quotations.create({
          customerId: old,
          lines: [{ ...Selling.lineFor(mug, "2"), note: secret }],
        });
        yield* quotations.send(quotation.id);
        yield* later;
        yield* quotations.decline(quotation.id, secret);
        yield* later;
        yield* quotations.revise(quotation.id);
        yield* quotations.send(quotation.id);
        yield* later;
        yield* quotations.accept(quotation.id);
        yield* later;
        const order = yield* sales.createFromQuotation(quotation.id);
        yield* sales.confirm(order.id);
        yield* later;
        const request = yield* requests.create({
          supplierIds: [party],
          note: secret,
          lines: [{ description: "Glaze", quantity: Selling.quantity("1") }],
        });
        yield* requests.send(request.id);
        yield* later;
        yield* sales.recordFulfilment(order.id, [Selling.ship(Selling.at(order, 0), "2")]);
        yield* later;
        yield* requests.close(request.id, secret);
        yield* later;
        const back = yield* returns.request({
          orderId: order.id,
          lines: [
            {
              lineId: Selling.at(order, 0).id,
              quantity: Selling.decimal("1"),
              reason: "damaged",
              disposition: "scrap",
              note: secret,
            },
          ],
        });
        yield* later;
        yield* returns.reject(back.id, secret);
        yield* later;
        const { id: lineId, quantity } = Buying.at(purchase, 0);
        yield* receiving.receive(purchase.id, { reference: "GR-1", lines: [{ lineId, quantity }] });
        yield* later;
        yield* purchases.close(purchase.id);
        yield* later;
        // Nobody heard of these.
        yield* sales.create({ customerId: party, lines: [Selling.hoursOf("1")] });
        const dropped = yield* purchases.create({
          supplierId: party,
          deliverTo: Buying.sydney,
          lines: [Buying.hoursOf("1")],
        });
        yield* purchases.cancel(dropped.id);
        // The documents still name the party that was merged.
        yield* Parties.Parties.use((parties) => parties.merge(party, [old]));

        const all = [
          "Purchase order PO-0001 closed",
          "Purchase order PO-0001 delivered",
          "Return R-0001 rejected",
          "Return R-0001 requested",
          "Request for quotation RFQ-0001 closed",
          "Order SO-0001 fulfilled",
          "Request for quotation RFQ-0001 sent",
          "Order SO-0001 confirmed",
          "Quotation Q-0001 accepted",
          "Quotation Q-0001 sent",
          "Quotation Q-0001 declined",
          "Quotation Q-0001 sent",
          "Purchase order PO-0001 sent",
        ];
        const read = yield* Effect.forEach([1, 2, 3, 50], (limit) => pagesOf(party, { limit }), {
          concurrency: 1,
        });
        expect(Array.map(read, titlesOf)).toEqual(Array.map(read, () => all));
        expect(read[0]?.[5]).toMatchObject({
          type: "sales.order-fulfilled",
          source: "sales",
          detail: Option.none(),
          record: Option.some({ type: "SalesOrder", id: order.id }),
        });
        const types = ["sales.quotation-sent", "purchasing.order-sent"];
        expect(titlesOf(yield* pagesOf(party, { limit: 2 }, { types }))).toEqual([
          "Quotation Q-0001 sent",
          "Quotation Q-0001 sent",
          "Purchase order PO-0001 sent",
        ]);
        const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(read);
        expect(text).not.toContain(secret);
      }).pipe(Buying.inCompany),
    );

    it.effect("goes on past documents that show nothing", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { customerId } = yield* newBusiness();
        const lines = [Selling.hoursOf("1")];
        yield* Selling.newOrder(lines, customerId);
        yield* later;
        // More drafts than are read at once, all changed since and some at the same time.
        yield* Effect.forEach(
          Array.range(1, 55),
          () => SalesOrders.SalesOrders.use((orders) => orders.create({ customerId, lines })),
          { concurrency: 1, discard: true },
        );
        expect(titlesOf(yield* pagesOf(customerId, { limit: 1 }))).toEqual([
          "Order SO-0001 confirmed",
        ]);
      }).pipe(Buying.inCompany),
    );
  });
