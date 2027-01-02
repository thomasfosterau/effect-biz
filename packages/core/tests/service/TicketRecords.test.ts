import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";
import * as Actor from "../../src/Actor.ts";
import * as TicketRecords from "../../src/service/TicketRecords.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { tenant, user } from "./Api.fixtures.ts";

const order = { type: "SalesOrder", id: "1" };
const elsewhere = { ...order, system: "shopify" };
const product = { type: "ProductVariant", id: "1" };
const unknown = { type: "Shipment", id: "1" };
const records = [product, unknown, elsewhere, order] as const;

const shown = Effect.flatMap(TicketRecords.Visible, (visible) => visible(records)).pipe(
  Tenancy.withTenant(tenant),
  Auth.Authorizer.CurrentPrincipal.provide(user("pat")),
  Actor.withActor(Actor.system("test")),
);

const orders: TicketRecords.Check = () => Effect.succeed([order]);
// It answers with what was not asked about as well, which is not shown.
const products: TicketRecords.Check = (each) =>
  Effect.succeed([
    ...Array.filter(each, ({ type }) => type === "ProductVariant"),
    { type: "ProductVariant", id: "not-on-the-ticket" },
  ]);

layer(Layer.empty)("the records on a ticket, with no check of the host's", (it) => {
  it.effect("are hidden from the customer", () =>
    Effect.gen(function* () {
      expect(yield* shown).toEqual([]);
    }),
  );
});

layer(TicketRecords.layer(Effect.succeed([orders, products])))(
  "the records on a ticket, with the host's checks",
  (it) => {
    it.effect("are shown if any check lets them through, in the ticket's order", () =>
      Effect.gen(function* () {
        expect(yield* shown).toEqual([product, order]);
      }),
    );
  },
);
