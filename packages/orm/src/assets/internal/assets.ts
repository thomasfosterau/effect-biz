/** What `Assets` does, over the stores. */

import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import type * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
import { happened, patched, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import { dividing } from "./dividing.js";
import {
  changedFrom,
  checkAmount,
  given,
  keeping,
  stillHad,
  violation,
  withFields,
} from "./keeping.js";

/** Whether an asset's cost left stock or another asset for it, so that it can't be lost or changed. */
const isDerived = ({ postingId, splitFromId }: Asset.Asset) =>
  Option.isSome(postingId) || Option.isSome(splitFromId);

/** What `Assets` calls. */
export const assets = Effect.map(keeping(), (tools): Assets.Implementation => {
  const {
    repository,
    placements,
    store,
    companies,
    unitOfWork,
    hold,
    generate,
    dayOf,
    checkOwn,
    checkParent,
    checkPlacing,
    partsOf,
    within,
    command,
    holding,
    move,
    disposeOf,
    add,
    enter,
    changeTo,
  } = tools;

  return {
    get: repository.get,
    find: repository.find,
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Asset.AssetId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          if (input.parentId !== undefined) yield* hold(companyId);
          const company = yield* companies.get(companyId);
          return yield* add(yield* enter(id, company, input));
        }),
      );
    }),
    update: (id, input, version) =>
      (input.parentId === undefined ? command : holding)(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "update");
          const next = new Asset.Asset(patched(current, input));
          yield* refuseIf(isDerived(current) && !Equal.equals(current.cost, next.cost), () =>
            violation("cost-derived", "Its cost is what it left stock or an asset at"),
          );
          yield* checkOwn(company, next);
          if (input.parentId !== undefined) yield* checkParent(current, input.parentId);
          const changed = changedFrom(current, next);
          const event = happened(AssetEvent.Updated, { ...AssetEvent.payloadOf(next), changed });
          return yield* changeTo(current, next, event);
        }),
      ),
    setStatus: (id, status, version) =>
      command(id, given(version), (current) =>
        Effect.andThen(
          stillHad(current, "set-status"),
          changeTo(
            current,
            withFields(current, { status }),
            happened(AssetEvent.StatusChanged, AssetEvent.payloadOf(current)),
          ),
        ),
      ),
    transfer: (id, input, version) =>
      holding(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "transfer");
          const on = yield* dayOf(company, "on", input.on);
          yield* checkPlacing(input, company.id, on);
          const moved = yield* move(current, input, on);
          const parts = yield* within([current]);
          yield* Effect.forEach(parts, (part) => move(part, input, on), {
            concurrency: 1,
            discard: true,
          });

          return moved;
        }),
      ),
    dispose: (id, input, version) =>
      holding(id, given(version), (current, company) =>
        Effect.gen(function* () {
          yield* stillHad(current, "dispose");
          const proceeds = given(input.proceeds);
          yield* checkAmount(company, "proceeds", proceeds);
          const disposal: Asset.Disposal = {
            on: yield* dayOf(company, "on", input.on),
            method: input.method,
            reason: given(input.reason),
            proceeds,
            withId: Option.none(),
          };
          const parts = yield* within([current]);
          const withWhole = { ...disposal, proceeds: Option.none(), withId: Option.some(id) };
          yield* Effect.forEach(parts, (part) => disposeOf(part, withWhole), {
            concurrency: 1,
            discard: true,
          });
          return yield* disposeOf(current, disposal);
        }),
      ),
    ...dividing(tools),
    placements: (id, request) =>
      Effect.andThen(repository.get(id), placements.of({ assetId: id, order: "asc" }, request)),
    placementOn: (id, day) =>
      Effect.gen(function* () {
        const { disposal, merged } = yield* repository.get(id);
        const ended = Option.orElse(disposal, () => merged);
        if (Option.exists(ended, ({ on }) => on < day)) return Option.none();
        const { items } = yield* placements.of(
          { assetId: id, startedBy: day, order: "desc" },
          { limit: 1 },
        );

        return Array.head(items);
      }),
    archive: (id, version) =>
      holding(id, given(version), (current) =>
        Effect.gen(function* () {
          yield* stillHad(current, "archive");
          yield* refuseIf(isDerived(current), () =>
            violation("cost-derived", "It has a cost that left stock or an asset: dispose of it"),
          );
          const parts = yield* partsOf([id]);
          yield* refuseIf(Array.isReadonlyArrayNonEmpty(parts), () =>
            violation("has-parts", "Something is part of the asset"),
          );
          const stored = yield* repository.archive(id, current.audit.version);
          yield* store.record(stored, [
            happened(AssetEvent.Archived, AssetEvent.payloadOf(stored)),
          ]);

          return stored;
        }),
      ),
    restore: (id, version) =>
      holding(id, given(version), (current) =>
        Effect.gen(function* () {
          yield* checkParent(current, current.parentId);
          const stored = yield* repository.restore(id, current.audit.version);
          yield* store.record(stored, [
            happened(AssetEvent.Restored, AssetEvent.payloadOf(stored)),
          ]);

          return stored;
        }),
      ),
  };
});
