/**
 * The port through which approvals learn who manages whom. The HR module, or
 * the host's own directory, implements it.
 *
 * {@link layerEmpty} is for a host whose policies name every approver, and
 * {@link layerStatic} for one that knows its chart when it starts.
 *
 * See {@link layerStatic} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import type * as Account from "./Account.js";

/** Who an organisation chart can name; `None` when there is nobody. */
type Found = Effect.Effect<
  Option.Option<Account.Account>,
  BizError.Unavailable,
  Tenancy.TenantContext
>;

/** The shape of {@link OrgChart}. */
export interface Service {
  /** Who this account reports to now. */
  readonly managerOf: (account: Account.Account) => Found;
  /** Who heads this department now. */
  readonly headOf: (department: string) => Found;
}

/** Who manages whom, for the current tenant. */
export class OrgChart extends Context.Service<OrgChart, Service>()(
  "@effect-biz/workflow/OrgChart",
) {}

/** A chart with nobody in it: a step for a manager or a department's head is refused. */
export const layerEmpty: Layer.Layer<OrgChart> = Layer.succeed(OrgChart, {
  managerOf: () => Effect.succeedNone,
  headOf: () => Effect.succeedNone,
});

/**
 * A chart that is the same for every tenant and does not change.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as OrgChart from "@thomasfosterau/effect-biz-workflow/OrgChart";
 *
 * const [sam, kim] = [{ type: "User", id: "sam" }, { type: "User", id: "kim" }];
 * const layer = OrgChart.layerStatic({
 *   managers: [{ account: sam, manager: kim }],
 *   heads: { sales: kim },
 * });
 *
 * const program = Effect.flatMap(OrgChart.OrgChart, (chart) => chart.managerOf(sam));
 * const manager = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * console.log(Option.map(manager, ({ id }) => id)); // Some("kim")
 * ```
 */
export const layerStatic = (chart: {
  /** Who reports to whom. */
  readonly managers: ReadonlyArray<{
    readonly account: Account.Account;
    readonly manager: Account.Account;
  }>;
  /** The head of each department. */
  readonly heads: Readonly<Record<string, Account.Account>>;
}): Layer.Layer<OrgChart> =>
  Layer.succeed(OrgChart, {
    managerOf: (account) =>
      Effect.succeed(
        Option.map(
          Arr.findFirst(chart.managers, (each) => Eq.equals(each.account, account)),
          ({ manager }) => manager,
        ),
      ),
    headOf: (department) => Effect.succeed(R.get(chart.heads, department)),
  });
