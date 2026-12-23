import * as HashSet from "effect/HashSet";
import { exponentFrom } from "@thomasfosterau/effect-biz/Payments.internal";

/**
 * The fraction digits of Stripe's `amount` values in a currency (either case):
 * 0 for its zero-decimal currencies, 3 for its three-decimal ones, else 2. It
 * differs from ISO 4217: Stripe takes `ISK` and `UGX` with two digits (always
 * `00`), and `MGA` with none. Pass it to `fromMoney` and `toMoney` of
 * `@thomasfosterau/effect-biz/Payments.Money`.
 *
 * @see https://docs.stripe.com/currencies#zero-decimal
 */
export const minorUnits: (currency: string) => 0 | 2 | 3 = /* @__PURE__ */ exponentFrom(
  /* @__PURE__ */ HashSet.make(
    "bif",
    "clp",
    "djf",
    "gnf",
    "jpy",
    "kmf",
    "krw",
    "mga",
    "pyg",
    "rwf",
    "vnd",
    "vuv",
    "xaf",
    "xof",
    "xpf",
  ),
  /* @__PURE__ */ HashSet.make("bhd", "jod", "kwd", "omr", "tnd"),
);
