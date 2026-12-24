/**
 * What the host decides for the whole sales module.
 *
 * See {@link SalesSettings} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Option from "effect/Option";
import type * as Percentage from "../Percentage.js";

/** The host's choices for the sales module. */
export interface Settings {
  /** How many days a quotation holds for, unless it says otherwise. */
  readonly quotationDays: number;
  /**
   * How far below the listed price staff may go without approval. A quotation
   * below it waits for the `ApprovalGate` when sent, and an order is held.
   * `None` for as far as they like.
   */
  readonly largestDiscount: Option.Option<Percentage.Percentage>;
  /** What is kept of a restocked return's credit, unless the return says otherwise. */
  readonly restockingFee: Option.Option<Percentage.Percentage>;
}

/**
 * The host's choices: 30 days, any price and no restocking fee unless it
 * provides others.
 *
 * @example
 * ```ts
 * import { Context, Effect, Layer } from "effect";
 * import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";
 *
 * const fortnight = Layer.effect(
 *   SalesSettings.SalesSettings,
 *   Effect.map(SalesSettings.SalesSettings, (settings) => ({ ...settings, quotationDays: 14 })),
 * );
 * const days = Effect.map(SalesSettings.SalesSettings, ({ quotationDays }) => quotationDays);
 * console.log(Effect.runSync(days), Effect.runSync(days.pipe(Effect.provide(fortnight)))); // 30 14
 * ```
 */
export const SalesSettings: Context.Reference<Settings> = Context.Reference<Settings>(
  "@effect-biz/sales/SalesSettings/SalesSettings",
  {
    defaultValue: () => ({
      quotationDays: 30,
      largestDiscount: Option.none(),
      restockingFee: Option.none(),
    }),
  },
);
