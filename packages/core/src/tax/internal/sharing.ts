/** Sharing out what rounding leaves. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import type * as Rounding from "../../Rounding.js";

/** Splits what rounding left over between lines by their size, or evenly when they come to nothing. */
export const share = (
  left: Money.Money,
  nets: ReadonlyArray<Money.Money>,
  policy: Rounding.RoundingPolicy,
): Result.Result<ReadonlyArray<Money.Money>, BizError.BusinessRuleViolation> => {
  const sizes = Array.map(nets, ({ amount }) => BigDecimal.abs(amount));
  const weights = Array.every(sizes, BigDecimal.isZero)
    ? Array.map(sizes, () => Decimal.one)
    : sizes;
  return Array.isReadonlyArrayNonEmpty(weights)
    ? Money.allocate(left, weights, policy)
    : Result.succeed([]);
};
