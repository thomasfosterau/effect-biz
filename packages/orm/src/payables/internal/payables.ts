/** What `Payables` does, over its tables, and how a document's payables are recorded. */

import * as AgeingBands from "@thomasfosterau/effect-biz/AgeingBands";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import type * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
import { Rules } from "@thomasfosterau/effect-biz/payables/ProviderInternal";
import {
  changer,
  type Decided,
  documents,
  expecting,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PayableStore } from "./stores.js";

/** What changes stored payables, for the service and the subscribers alike. */
export const changing = Effect.map(
  Effect.all(
    {
      payables: PayableStore,
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      unitOfWork: UnitOfWork.UnitOfWork,
      ids: Id.IdGenerator,
    },
    { concurrency: 1 },
  ),
  ({ payables, recorder, companies, unitOfWork, ids }) => {
    const store = documents(Payable.ENTITY, payables, recorder);

    /** Stores what was decided of a payable, and the other payable that it makes, if any. */
    const move = Effect.fnUntraced(function* (
      current: Payable.Payable,
      { counter, ...decided }: Rules.Moved,
    ) {
      const stored = yield* store.save(current, decided);
      if (Option.isNone(counter)) return stored;
      const before = yield* payables.ofDocument({
        entityKind: Payable.ENTITY,
        entityId: current.id,
      });
      const id = yield* Effect.provideService(Id.generate(Payable.PayableId), Id.IdGenerator, ids);
      const audit = yield* Audit.created;
      yield* store.insert(
        Rules.countering(current, counter.value, { id, instalment: before.length + 1, audit }),
      );

      return stored;
    });

    /** Records what a document owes, in the unit of work that is open. */
    const record = Effect.fnUntraced(function* (
      fields: Omit<Parameters<typeof Rules.owing>[0], "audit">,
      due: Array.NonEmptyReadonlyArray<Omit<Rules.Due, "id">>,
      base: Money.Money,
    ) {
      const audit = yield* Audit.created;
      const withIds = yield* Effect.forEach(
        due,
        (each) =>
          Effect.map(
            Effect.provideService(Id.generate(Payable.PayableId), Id.IdGenerator, ids),
            (id) => ({ ...each, id }),
          ),
        { concurrency: 1 },
      );
      const made = yield* Effect.fromResult(Rules.owing({ ...fields, audit }, withIds, base));
      return yield* Effect.forEach(made, store.insert, { concurrency: 1 });
    });

    /** Cancels some payables from a day on, in the unit of work that is open. */
    const cancel = Effect.fnUntraced(function* (
      some: ReadonlyArray<Payable.Payable>,
      on: CalendarDate.CalendarDate,
    ) {
      const stamp = yield* Audit.stamp;
      return yield* Effect.forEach(some, (each) => move(each, Rules.cancelled(each, on, stamp)), {
        concurrency: 1,
      });
    });

    return {
      payables,
      companies,
      unitOfWork,
      store,
      move,
      record,
      cancel,
      change: changer(store, companies, unitOfWork),
    };
  },
);

/** What a command decides of a payable in one of the statuses that it may be in. */
const deciding =
  (
    name: string,
    from: (current: Payable.Payable) => ReadonlyArray<Payable.Status>,
    decide: (current: Payable.Payable, stamp: Audit.Stamp) => Decided<Payable.Payable>,
  ) =>
  (current: Payable.Payable) =>
    Effect.andThen(
      expecting(Payable.ENTITY, current, from(current), name),
      Effect.map(Audit.stamp, (stamp) => decide(current, stamp)),
    );

const serviceOf = ({
  payables,
  companies,
  store,
  change,
}: Effect.Success<typeof changing>): Payables.Implementation => {
  return {
    get: payables.get,
    find: payables.find,
    hold: (id, reason, version) =>
      change(
        store.load(id, version),
        deciding(
          "hold",
          // What only a dispute holds may be held by somebody too.
          ({ hold }) => (Option.isSome(hold) ? ["open", "paying"] : ["open", "paying", "held"]),
          (current, stamp) => Rules.held(current, Option.fromUndefinedOr(reason), stamp),
        ),
      ),
    release: (id, version) =>
      change(
        store.load(id, version),
        deciding("release", ({ hold }) => (Option.isSome(hold) ? ["held"] : []), Rules.released),
      ),
    ageing: Effect.fnUntraced(function* ({
      asAt: day,
      bands = AgeingBands.standard,
      payeeId,
    } = {}) {
      const company = yield* companies.get(yield* Tenancy.currentCompany);
      const asAt = day ?? (yield* todayAt(company));
      const parts = yield* payables.parts(
        { companyId: company.id, asAt, bands },
        Option.fromUndefinedOr(payeeId),
      );

      return { companyId: company.id, asAt, bands, rows: Rules.rowsOf(parts, bands) };
    }),
  };
};

/** What `Payables` calls. */
export const payables = Effect.map(changing, serviceOf);
