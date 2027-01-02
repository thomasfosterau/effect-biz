/** What `Shifts` does, over its tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import * as CashMovement from "@thomasfosterau/effect-biz/pos/CashMovement";
import { Tills } from "@thomasfosterau/effect-biz/pos/ProviderInternal";
import * as Register from "@thomasfosterau/effect-biz/pos/Register";
import * as Shift from "@thomasfosterau/effect-biz/pos/Shift";
import type * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
import {
  type Decided,
  documents,
  expecting,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import { fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PosStores } from "./repositories.js";

const dependencies = Effect.all(
  {
    repositories: PosStores,
    recorder: EventRecorder.EventRecorder,
    ids: Id.IdGenerator,
    unitOfWork: UnitOfWork.UnitOfWork,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repositories: { stores, registers, shifts, movements },
  recorder,
  ids,
  unitOfWork,
}: Effect.Success<typeof dependencies>): Shifts.Implementation => {
  const store = documents(Shift.ENTITY, shifts, recorder);
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** Changes an open shift, in one unit of work with whatever else `decide` writes. */
  const change = <E, R>(
    load: ReturnType<typeof store.load>,
    command: string,
    decide: (current: Shift.Shift) => Effect.Effect<Decided<Shift.Shift>, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* load;
        yield* expecting(Shift.ENTITY, current, ["open"], command);
        return yield* store.save(current, yield* decide(current));
      }),
    );

  /** Writes what happened to a shift's drawer. */
  const note = Effect.fnUntraced(function* (
    { id: shiftId, companyId }: Shift.Shift,
    id: CashMovement.CashMovementId,
    what: {
      readonly kind: CashMovement.Kind;
      readonly amount: Option.Option<Money.Money>;
      readonly reason: Option.Option<CashMovement.Reason>;
    },
  ) {
    const audit = yield* Audit.created;
    yield* movements
      .insert(new CashMovement.CashMovement({ id, companyId, shiftId, ...what, audit }))
      .pipe(Effect.catchTag("AlreadyExists", Effect.die));
  });

  return {
    open: Effect.fnUntraced(function* ({ registerId, float }) {
      const id = yield* generate(Shift.ShiftId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const register = yield* registers.get(registerId);
          yield* refuseIf(
            Audit.isArchived(register),
            () =>
              new BizError.InvalidTransition({
                entity: Register.ENTITY,
                id: registerId,
                from: "archived",
                command: "open",
              }),
          );
          yield* refuseIf(Option.isSome(register.shiftId), () =>
            Tills.violation("shift-open", "A shift is open on the register", { registerId }),
          );
          const { currency } = yield* stores.get(register.storeId);
          const decided = yield* Effect.fromResult(
            Tills.opened(register, currency, { float }, { id, audit: yield* Audit.created }),
          );
          // Of two who open one at once, the later finds the register changed, and starts again.
          yield* registers.update(
            new Register.Register({
              ...fieldsOf(register),
              shiftId: Option.some(id),
              shifts: decided.next.number,
            }),
          );
          return yield* store.insert(decided);
        }),
      );
    }),
    get: shifts.get,
    find: shifts.find,
    movements: (id, request) =>
      Effect.andThen(shifts.get(id), movements.find({ eq: { shiftId: id } }, request)),
    moveCash: Effect.fnUntraced(function* (id, input, version) {
      const movementId = yield* generate(CashMovement.CashMovementId);
      return yield* change(store.load(id, version), "move-cash", (current) =>
        Effect.tap(Effect.fromResult(Tills.moved(current, movementId, input)), () =>
          note(current, movementId, {
            kind: input.kind,
            amount: Option.some(input.amount),
            reason: Option.some(input.reason),
          }),
        ),
      );
    }),
    openDrawer: Effect.fnUntraced(function* (id, reason, version) {
      const movementId = yield* generate(CashMovement.CashMovementId);
      return yield* change(store.load(id, version), "open-drawer", (current) =>
        Effect.as(
          note(current, movementId, {
            kind: "no-sale",
            amount: Option.none(),
            reason: Option.fromUndefinedOr(reason),
          }),
          Tills.drawerOpened(current, movementId),
        ),
      );
    }),
    close: (id, input, version) =>
      change(store.load(id, version), "close", (current) =>
        Effect.gen(function* () {
          const decided = yield* Effect.fromResult(
            Tills.closed(current, input, yield* Audit.stamp),
          );
          const register = yield* registers.get(current.registerId);
          yield* registers.update(
            new Register.Register({ ...fieldsOf(register), shiftId: Option.none() }),
          );

          return decided;
        }),
      ),
  };
};

/** What `Shifts` calls. */
export const shifts = Effect.map(dependencies, serviceOf);
