/**
 * The forecast service, which a provider implements: how much of what a
 * company thinks that it will sell, for planning to get in time.
 *
 * See {@link Forecasts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import { type CallContext, type Crud, type Verb, verbs } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Forecast from "./Forecast.js";
import type { ChangeError } from "./Routings.js";

/** What a caller may do with forecasts. */
export type { Verb };

/** The actions this service authorises, on `Forecast::"<id>"` or `Forecast::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"forecast", Verb> = Authorization.catalogue({
  resource: "forecast",
  entityType: Forecast.ENTITY,
  verbs,
});

/** The forecast service's methods. */
export interface Service extends Crud<Forecast.Forecast, Forecast.ForecastId> {
  /**
   * Creates a forecast of the current company. It is refused for a warehouse
   * that is archived or another company's (`manufacturing.warehouse`), for
   * what is not kept in stock (`manufacturing.not-stocked`), and when its last
   * day is before its first (`manufacturing.days`).
   */
  readonly create: (
    input: Forecast.CreateInput,
  ) => Effect.Effect<Forecast.Forecast, ChangeError, CallContext | Tenancy.CompanyContext>;
  /** Changes the period or the quantity of a forecast, for the runs from now on. */
  readonly update: (
    id: Forecast.ForecastId,
    input: Forecast.UpdateInput,
    version?: number,
  ) => Effect.Effect<Forecast.Forecast, ChangeError, CallContext>;
}

/**
 * The {@link Forecasts} service.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
 * import * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 *
 * // Two hundred tables are thought to be sold in July.
 * export const forecastTables = (warehouseId: Location.WarehouseId, table: Product.VariantId) =>
 *   Forecasts.Forecasts.use((forecasts) =>
 *     forecasts.create({
 *       warehouseId,
 *       variantId: table,
 *       from: CalendarDate.CalendarDate.make("2026-07-01"),
 *       until: CalendarDate.CalendarDate.make("2026-07-31"),
 *       quantity: new Quantity.Quantity({
 *         amount: Decimal.make("200"),
 *         unit: Quantity.UnitCode.make("EA"),
 *       }),
 *     }),
 *   );
 *
 * console.log(Forecasts.actions.action("create")); // "forecast:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Forecasts extends Context.Service<Forecasts, Service>()(
  "@effect-biz/manufacturing/Forecasts/Forecasts",
) {}

/** What a provider writes of {@link Forecasts}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Forecasts.create")(function* (raw) {
        const input = yield* validated(Forecast.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Forecasts.update")(function* (id, raw, version) {
        const input = yield* validated(Forecast.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("Forecasts.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Forecasts.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Forecasts.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Forecasts.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
