/** Writes returns with their orders: what the service and the subscribers share. */

import * as Effect from "effect/Effect";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import type { Returns } from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import { SalesStores } from "./stores.js";
import * as Writing from "./orderWriting.js";
import { documents, expecting } from "@thomasfosterau/effect-biz/ProviderInternal";

/** What changes a return that is stored. */
export const changingReturns = Effect.map(
  Effect.all(
    {
      orders: Writing.changingOrders,
      repository: SalesStores.from("returns"),
      recorder: EventRecorder.EventRecorder,
    },
    { concurrency: 1 },
  ),
  ({ orders, repository, recorder }) => {
    const store = documents(SalesReturn.ENTITY, repository, recorder);
    const { store: orderStore, companies, unitOfWork } = orders;
    return {
      orders,
      repository,
      store,
      /** Changes a return that `load` reads, and its order with it. */
      change: <E, R>(
        load: ReturnType<typeof store.load>,
        allowed: ReadonlyArray<SalesReturn.Status>,
        command: string,
        decide: (
          current: SalesReturn.SalesReturn,
          order: SalesOrder.SalesOrder,
          company: Company.Company,
        ) => Effect.Effect<Returns.Settled, E, R>,
      ) =>
        UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const current = yield* load;
            yield* expecting(SalesReturn.ENTITY, current, allowed, command);
            const order = yield* orderStore.load(current.orderId);
            const company = yield* companies.get(current.companyId);
            return yield* Effect.gen(function* () {
              const settled = yield* decide(current, order, company);
              yield* orderStore.save(order, settled.order);
              return yield* store.save(current, settled.returned);
            }).pipe(Tenancy.withCompany(current.companyId));
          }),
        ),
    };
  },
);
