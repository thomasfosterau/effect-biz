/** What `Receiving` does, over the stores. */

import * as Writing from "./writing.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import { expecting } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as MatchData from "@thomasfosterau/effect-biz/purchasing/MatchData";
import { Orders } from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

const dependencies = Effect.all({ changing: Writing.changing }, { concurrency: 1 });

const billable = [...Orders.active, "closed"] as const;

const serviceOf = ({
  changing: { orders, orderStore: store, companies, changeOrder: change },
}: Effect.Success<typeof dependencies>): Receiving.Implementation => {
  const record = (
    verb: "receive" | "confirm-shipment" | "inspect",
    kind: PurchaseOrder.ReceiptKind,
  ) =>
    Effect.fnUntraced(function* (
      id: PurchaseOrder.PurchaseOrderId,
      { reference, lines }: PurchaseOrder.ReceiveInput,
      version?: number,
    ) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* expecting(PurchaseOrder.ENTITY, current, Orders.active, verb);
          const receipt = { kind, reference, lines: Array.map(lines, Orders.receivedLine) };
          return yield* Effect.fromResult(
            Orders.received(current, receipt, yield* Audit.stamp, true),
          );
        }),
      );
    });

  return {
    receive: record("receive", "arrived"),
    confirmShipment: record("confirm-shipment", "shipped"),
    inspect: record("inspect", "inspected"),
    recordBill: Effect.fnUntraced(function* (id, { kind = "bill", ...input }, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* expecting(PurchaseOrder.ENTITY, current, billable, "bill");
          const at = yield* DateTime.now;
          return yield* Effect.fromResult(Orders.billed(current, { ...input, kind, at }));
        }),
      );
    }),
    matchData: Effect.fnUntraced(function* (id) {
      return MatchData.of(yield* orders.get(id));
    }),
    receivedNotBilled: Effect.fnUntraced(function* (wanted = {}, request) {
      const { items, nextCursor } = yield* orders.find(
        { eq: { ...wanted, hasUnbilled: true } },
        request,
      );

      return {
        items: yield* Effect.forEach(
          items,
          (each) =>
            Effect.map(companies.get(each.companyId), ({ rounding }) =>
              MatchData.unbilledOf(each, rounding.mode),
            ),
          { concurrency: 1 },
        ),
        nextCursor,
      };
    }),
  };
};

/** What `Receiving` calls. */
export const receiving = Effect.map(dependencies, serviceOf);
