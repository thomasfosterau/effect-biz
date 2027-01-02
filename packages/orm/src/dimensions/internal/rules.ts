/** What `DimensionSettings` and `DimensionDefaults` do, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Defaults from "@thomasfosterau/effect-biz/dimensions/Defaults";
import * as DefaultsEvent from "@thomasfosterau/effect-biz/dimensions/DefaultsEvent";
import type * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
import type * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
import * as Settings from "@thomasfosterau/effect-biz/dimensions/Settings";
import * as SettingsEvent from "@thomasfosterau/effect-biz/dimensions/SettingsEvent";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Page from "@thomasfosterau/effect-biz/Page";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  lifecycleTools,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { DimensionStores } from "./stores.js";

/** What `DimensionSettings` and `DimensionDefaults` call. */
export const rules = Effect.fnUntraced(function* () {
  const stores = yield* DimensionStores;
  const { unitOfWork, recorder, ids } = yield* lifecycleTools;
  const settingsStore = documents(Settings.ENTITY, stores.settings, recorder);
  const defaultsStore = documents(Defaults.ENTITY, stores.defaults, recorder);

  const generate = <I extends string>(schema: Id.IdSchema<Id.BrandKey<I>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** Refuses what names dimensions or values that the tenant does not have. */
  const check = Effect.fnUntraced(function* (input: Settings.ConfigureInput) {
    const dimensions = yield* everyPage((page) =>
      stores.dimensions.find({ archived: "include" }, page),
    );
    const values = yield* stores.values.getMany(Settings.valuesIn(input));
    yield* Effect.fromResult(Settings.check(input, dimensions, values));
  });

  const settings: DimensionSettings.Implementation = {
    get: Effect.flatMap(Tenancy.currentCompany, stores.settingsOf),
    configure: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* generate(Settings.SettingsId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* stores.settingsOf(companyId);
          yield* check(input);
          const event = (next: Settings.Settings) => [
            happened(SettingsEvent.Configured, { settingsId: next.id, companyId }),
          ];
          if (Option.isSome(current)) {
            const next = new Settings.Settings({ ...fieldsOf(current.value), ...input });
            return yield* settingsStore.save(current.value, { next, events: event(next) });
          }
          const audit = yield* Audit.created;
          const next = new Settings.Settings({
            ...Settings.unset,
            ...input,
            id,
            companyId,
            audit,
          });
          return yield* settingsStore.insert({ next, events: event(next) });
        }),
      );
    }),
  };

  const defaults: DimensionDefaults.Implementation = {
    of: Effect.fnUntraced(function* (records) {
      const companyId = yield* Tenancy.currentCompany;
      const byKind = Record.toEntries(
        Array.groupBy(records, ({ entityKind }): string => entityKind),
      );
      const pages = Array.flatMap(byKind, ([entityKind, some]) =>
        Array.map(
          Array.chunksOf(Array.dedupe(Array.map(some, ({ entityId }) => entityId)), Page.maxLimit),
          (entityIds) => ({ entityKind, entityIds }),
        ),
      );
      const found = yield* Effect.forEach(
        pages,
        ({ entityKind, entityIds }) => stores.defaultsOf(companyId, entityKind, entityIds),
        { concurrency: 1 },
      );

      return Array.filter(
        Array.flatten(found),
        ({ dimensions }) => !Record.isEmptyReadonlyRecord(dimensions),
      );
    }),
    set: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const { entityKind, entityId, dimensions } = input;
      const id = yield* generate(Defaults.DefaultsId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const [current] = yield* stores.defaultsOf(companyId, entityKind, [entityId]);
          yield* check({ defaults: dimensions });
          const event = (next: Defaults.Defaults) => [
            happened(DefaultsEvent.Changed, {
              defaultsId: next.id,
              companyId,
              entityKind,
              entityId,
            }),
          ];
          if (current !== undefined) {
            const next = new Defaults.Defaults({ ...fieldsOf(current), dimensions });
            return yield* defaultsStore.save(current, { next, events: event(next) });
          }
          const audit = yield* Audit.created;
          const next = new Defaults.Defaults({ ...input, id, companyId, audit });
          return yield* defaultsStore.insert({ next, events: event(next) });
        }),
      );
    }),
  };

  return { settings, defaults };
});
