/** Writes returns with their orders: what the service and the subscribers share. */

import * as Effect from "effect/Effect";
import type * as Company from "../../Company.js";
import * as EventRecorder from "../../EventRecorder.js";
import * as Tenancy from "../../Tenancy.js";
import * as UnitOfWork from "../../UnitOfWork.js";
import type * as SalesOrder from "../SalesOrder.js";
import * as SalesReturn from "../SalesReturn.js";
import * as SalesReturnRepository from "../SalesReturnRepository.js";
import * as Writing from "./orderWriting.js";
import type * as Returns from "./returns.js";
import { documents, expecting } from "../../internal/service.js";

/** What changes a return that is stored. */
export const changingReturns = Effect.map(
  Effect.all(
    {
      orders: Writing.changing,
      repository: SalesReturnRepository.SalesReturnRepository,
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
