/**
 * What the host decides for the whole payables module.
 *
 * See {@link PayablesSettings} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";

/** The host's choices for the payables module. */
export interface Settings {
  /**
   * Whether somebody may verify an account that they entered themselves. Then
   * one person alone can have money sent to an account of their choice, so it
   * is for a business with nobody else to ask.
   */
  readonly allowsOwnVerification: boolean;
}

/**
 * The host's choices: a second person verifies each account, unless it
 * provides others.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as PayablesSettings from "@thomasfosterau/effect-biz/payables/PayablesSettings";
 *
 * const alone = Layer.succeed(PayablesSettings.PayablesSettings, { allowsOwnVerification: true });
 * const allows = PayablesSettings.PayablesSettings.use(({ allowsOwnVerification }) =>
 *   Effect.succeed(allowsOwnVerification),
 * );
 * console.log(Effect.runSync(allows), Effect.runSync(allows.pipe(Effect.provide(alone)))); // false true
 * ```
 */
export const PayablesSettings: Context.Reference<Settings> = Context.Reference<Settings>(
  "@effect-biz/payables/PayablesSettings/PayablesSettings",
  { defaultValue: () => ({ allowsOwnVerification: false }) },
);
