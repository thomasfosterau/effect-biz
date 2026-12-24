/**
 * The settings service: how a company keeps its stock.
 *
 * A company that has set nothing refuses to let more leave than there is and
 * to ship expired stock, and cannot post what changes the worth of its stock
 * until it has chosen how to value it.
 *
 * See {@link InventorySettings} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as Company from "../Company.js";
import * as EventRecorder from "../EventRecorder.js";
import * as Id from "../Id.js";
import { fieldsOf } from "../internal/copying.js";
import { authorizing, documents, happened, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import { violation } from "./internal/service.js";
import { rowsOf } from "./internal/books.js";
import * as Settings from "./Settings.js";
import * as SettingsEvent from "./SettingsEvent.js";
import * as SettingsRepository from "./SettingsRepository.js";
import * as StockCostRepository from "./StockCostRepository.js";

const actionVerbs = ["read", "configure"] as const;

/** What a caller may do with settings. */
export type Verb = (typeof actionVerbs)[number];

/** The actions this service authorises, on `InventorySettings::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"inventory-settings", Verb> = Authorization.catalogue(
  { resource: "inventory-settings", entityType: Settings.ENTITY, verbs: actionVerbs },
);

/** The settings service's shape. */
export interface Service {
  /** The current company's settings; `None` for one that has set nothing. */
  readonly get: Effect.Effect<
    Option.Option<Settings.Settings>,
    BizError.Forbidden | BizError.Unavailable,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets how the current company keeps its stock; what is left out stays. How
   * it values stock is chosen once: when there is stock that was valued,
   * another method is `inventory.valuation-in-use`, and `Valuations.revalue`
   * changes it.
   */
  readonly configure: (
    input: Settings.ConfigureInput,
  ) => Effect.Effect<
    Settings.Settings,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link InventorySettings} service.
 *
 * @example
 * ```ts
 * import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
 *
 * console.log(InventorySettings.actions.action("configure")); // "inventory-settings:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class InventorySettings extends Context.Service<InventorySettings, Service>()(
  "@effect-biz/inventory/InventorySettings/InventorySettings",
) {}

const dependencies = Effect.all(
  {
    repository: SettingsRepository.SettingsRepository,
    costs: StockCostRepository.StockCostRepository,
    companies: Company.CompanyRepository,
    recorder: EventRecorder.EventRecorder,
    ids: Id.IdGenerator,
    unitOfWork: UnitOfWork.UnitOfWork,
    authorizer: Auth.Authorizer.Authorizer,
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
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const store = documents(Settings.ENTITY, repository, recorder);
  const read = (companyId: Tenancy.CompanyId) =>
    Effect.map(
      rowsOf((page) => repository.find({ eq: { companyId } }, page)),
      Arr.head,
    );

  return {
    get: Effect.gen(function* () {
      yield* authorize("read", "*");
      return yield* read(yield* Tenancy.currentCompany);
    }).pipe(Effect.withSpan("InventorySettings.get")),
    configure: Effect.fn("InventorySettings.configure")(function* (raw) {
      const { valuation, approveAbove, ...rules } = yield* validated(Settings.ConfigureInput, raw);
      yield* authorize("configure", "*");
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
          if (Option.isSome(before.valuation) && !Eq.equals(chosen, before.valuation)) {
            const { items } = yield* costs
              .find({ eq: { companyId } }, { limit: 1 })
              .pipe(Effect.catchTag("ValidationError", Effect.die));
            if (Arr.isReadonlyArrayNonEmpty(items)) {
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

/** The {@link InventorySettings} service's layer. */
export const layer: Layer.Layer<
  InventorySettings,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(InventorySettings, Effect.map(dependencies, serviceOf));
