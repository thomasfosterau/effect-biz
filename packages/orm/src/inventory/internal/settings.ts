/** What `InventorySettings` does, over the stores. */

import { rowsOf } from "./books.js";
import { InventoryStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import { violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Settings from "@thomasfosterau/effect-biz/inventory/Settings";
import * as SettingsEvent from "@thomasfosterau/effect-biz/inventory/SettingsEvent";
import { documents, fieldsOf, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    repository: InventoryStores.from("settings"),
    costs: InventoryStores.from("costs"),
    companies: Company.CompanyRepository,
    recorder: EventRecorder.EventRecorder,
    ids: Id.IdGenerator,
    unitOfWork: UnitOfWork.UnitOfWork,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  costs,
  companies,
  recorder,
  ids,
  unitOfWork,
}: Effect.Success<typeof dependencies>): InventorySettings.Implementation => {
  const store = documents(Settings.ENTITY, repository, recorder);
  const read = (companyId: Tenancy.CompanyId) =>
    Effect.map(
      rowsOf((page) => repository.find({ eq: { companyId } }, page)),
      Array.head,
    );

  return {
    get: Effect.gen(function* () {
      return yield* read(yield* Tenancy.currentCompany);
    }),
    configure: Effect.fnUntraced(function* ({ valuation, approveAbove, ...rules }) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* Effect.provideService(
        Id.generate(Settings.SettingsId),
        Id.IdGenerator,
        ids,
      );
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const { baseCurrency } = yield* companies.get(companyId);
          const current = yield* read(companyId);
          const before: Settings.Rules = Option.getOrElse(current, () => Settings.unset);
          const chosen =
            valuation === undefined
              ? before.valuation
              : Option.some({ method: valuation.method, categories: valuation.categories ?? {} });
          if (Option.isSome(before.valuation) && !Equal.equals(chosen, before.valuation)) {
            const { items } = yield* costs
              .find({ eq: { companyId } }, { limit: 1 })
              .pipe(Effect.catchTag("ValidationError", Effect.die));
            if (Array.isReadonlyArrayNonEmpty(items)) {
              return yield* violation(
                "valuation-in-use",
                "Stock is valued already: a revaluation changes how",
                { companyId },
              );
            }
          }
          const limit = approveAbove ?? before.approveAbove;
          if (Option.exists(limit, ({ currency }) => currency !== baseCurrency)) {
            return yield* violation(
              "not-base-currency",
              "What needs approval is said in the company's base currency",
              { baseCurrency },
            );
          }
          const next = { ...rules, valuation: chosen, approveAbove: limit };
          const event = (settings: Settings.Settings) => [
            happened(SettingsEvent.Configured, { settingsId: settings.id, companyId }),
          ];
          if (Option.isSome(current)) {
            const settings = new Settings.Settings({ ...fieldsOf(current.value), ...next });
            return yield* store.save(current.value, { next: settings, events: event(settings) });
          }
          const settings = new Settings.Settings({
            ...Settings.unset,
            ...next,
            id,
            companyId,
            revaluations: [],
            audit: yield* Audit.created,
          });
          return yield* store.insert({ next: settings, events: event(settings) });
        }),
      );
    }),
  };
};

/** What `InventorySettings` calls. */
export const settings = Effect.map(dependencies, serviceOf);
