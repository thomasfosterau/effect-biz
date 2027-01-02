import * as Effect from "effect/Effect";
import type * as BizError from "../../src/BizError.ts";

/** What a refused command was refused with. */
export const refusalOf = <A, E extends BizError.BizError, R>(call: Effect.Effect<A, E, R>) =>
  Effect.match(call, {
    onSuccess: () => "Accepted",
    onFailure: (error: BizError.BizError) => ("code" in error ? error.code : error._tag),
  });
