/** What `PurchaseReturns` does, over the stores. */

import { PurchasingStores } from "./stores.js";
import * as Writing from "./writing.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import {
  documents,
  expecting,
  fieldsOf,
  happened,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import { Orders, Returns, violation } from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as PurchaseReturnEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseReturnEvent";
import type * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import * as ReturnedGoods from "@thomasfosterau/effect-biz/purchasing/ReturnedGoods";
import type * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    changing: Writing.changing,
    repository: PurchasingStores.from("returns"),
    numbers: NumberSequence.NumberSequences,
    ids: Id.IdGenerator,
    goods: ReturnedGoods.ReturnedGoods,
  },
  { concurrency: 1 },
);

/** The statuses of an order that something may go back of. */
const returnable = [...Orders.active, "closed"] as const;

/** The warehouse that an order went to. */
const warehouseOf = ({ deliverTo }: PurchaseOrder.PurchaseOrder) =>
  Option.flatMap(deliverTo, (to) =>
    Match.value(to).pipe(
      Match.tag("Warehouse", ({ warehouseId }) => Option.some(warehouseId)),
      Match.orElse(() => Option.none()),
    ),
  );

const serviceOf = ({
  changing: { orderStore, companies, recorder, unitOfWork },
  repository,
  numbers,
  ids,
  goods,
}: Effect.Success<typeof dependencies>): PurchaseReturns.Implementation => {
  const store = documents(PurchaseReturn.ENTITY, repository, recorder);
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** The order, if something may go back of it. */
  const orderOf = Effect.fnUntraced(function* (id: PurchaseOrder.PurchaseOrderId) {
    const order = yield* orderStore.load(id);
    yield* refuseIf(Audit.isArchived(order), () =>
      violation("order-archived", "The order is archived", { orderId: id }),
    );
    yield* expecting(PurchaseOrder.ENTITY, order, returnable, "return");

    return order;
  });

  /** The lines of a return, of no more than was accepted and is still here. */
  const linesOf = Effect.fnUntraced(function* (
    order: PurchaseOrder.PurchaseOrder,
    id: PurchaseReturn.PurchaseReturnId,
    wanted: PurchaseReturn.CreateInput["lines"],
    resolution: PurchaseReturn.Resolution,
    mode: Rounding.RoundingMode,
  ) {
    const named = yield* Effect.forEach(
      wanted,
      (line) =>
        Effect.map(generate(PurchaseReturn.ReturnLineId), (lineId) => ({ ...line, id: lineId })),
      { concurrency: 1 },
    );
    const drafted = yield* Effect.fromResult(Returns.linesOf(order, named, resolution, mode));
    yield* Effect.fromResult(
      Returns.without(order, { id, resolution, lines: drafted.lines }, yield* Audit.stamp),
    );

    return drafted;
  });

  return {
    create: Effect.fnUntraced(function* ({
      orderId,
      lines: wanted,
      resolution = "credit",
      ...input
    }) {
      const id = yield* generate(PurchaseReturn.PurchaseReturnId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const order = yield* orderOf(orderId);
          const { companyId, supplierId } = order;
          const { rounding } = yield* companies.get(companyId);
          const drafted = yield* linesOf(order, id, wanted, resolution, rounding.mode);
          return yield* Effect.gen(function* () {
            const next = new PurchaseReturn.PurchaseReturn({
              ...drafted,
              id,
              companyId,
              number: yield* numbers.next(companyId, PurchaseReturn.documentType),
              orderId,
              supplierId,
              supplierReference: Option.fromUndefinedOr(input.supplierReference),
              warehouseId: Option.orElse(Option.fromUndefinedOr(input.warehouseId), () =>
                warehouseOf(order),
              ),
              status: "draft",
              resolution,
              credits: Option.none(),
              sent: Option.none(),
              cancelled: Option.none(),
              audit: yield* Audit.created,
            });
            return yield* store.insert({
              next,
              events: [happened(PurchaseReturnEvent.Created, PurchaseReturnEvent.payloadOf(next))],
            });
          }).pipe(Tenancy.withCompany(companyId));
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { lines, resolution, ...input }, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* expecting(PurchaseReturn.ENTITY, current, ["draft"], "update");
          const wanted = lines ?? Array.map(current.lines, inputOf);
          const order = yield* orderOf(current.orderId);
          const { rounding } = yield* companies.get(current.companyId);
          const settled = resolution ?? current.resolution;
          const next = new PurchaseReturn.PurchaseReturn({
            ...fieldsOf(current),
            ...input,
            ...(yield* linesOf(order, id, wanted, settled, rounding.mode)),
            resolution: settled,
          });
          return yield* store
            .save(current, {
              next,
              events: [happened(PurchaseReturnEvent.Updated, PurchaseReturnEvent.payloadOf(next))],
            })
            .pipe(Tenancy.withCompany(current.companyId));
        }),
      );
    }),
    send: Effect.fnUntraced(function* (id, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* expecting(PurchaseReturn.ENTITY, current, ["draft"], "send");
          const order = yield* orderOf(current.orderId);
          return yield* Effect.gen(function* () {
            const stamp = yield* Audit.stamp;
            const next = yield* Effect.fromResult(Returns.without(order, current, stamp));
            const leaving = Returns.leavingOf(order, current);
            if (Array.isReadonlyArrayNonEmpty(leaving.lines)) yield* goods.take(leaving);
            // The return's event says it, in the trail of both.
            yield* orderStore.save(order, { next, events: [] });
            return yield* store.save(current, Returns.sent(current, order, stamp));
          }).pipe(Tenancy.withCompany(current.companyId));
        }),
      );
    }),
    cancel: Effect.fnUntraced(function* (id, reason, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* expecting(PurchaseReturn.ENTITY, current, ["draft"], "cancel");
          return yield* store
            .save(
              current,
              Returns.givenUp(current, Option.fromUndefinedOr(reason), yield* Audit.stamp),
            )
            .pipe(Tenancy.withCompany(current.companyId));
        }),
      );
    }),
  };
};

/** What a line was drafted with. */
const inputOf = ({
  lineId,
  quantity,
  reason,
  locationId,
  lot,
  note,
}: PurchaseReturn.ReturnLine): PurchaseReturn.LineInput => ({
  lineId,
  quantity,
  reason,
  ...(Option.isSome(locationId) && { locationId: locationId.value }),
  ...(Option.isSome(lot) && { lot: lot.value }),
  ...(Option.isSome(note) && { note: note.value }),
});

/** What `PurchaseReturns` calls. */
export const purchaseReturns = Effect.map(dependencies, serviceOf);
