/** Calls another module's service as the system principal of the module that asks. */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Effect from "effect/Effect";

/**
 * Runs a call of `service` as the system principal `name`. A host whose
 * policies don't allow it is not set up for the module: that is no fault of
 * whoever ran the command, so it is `Unavailable` to them, and logged.
 */
export const asSystem =
  (name: string, service: string) =>
  <A, E extends BizError.BizError, R>(self: Effect.Effect<A, E | BizError.Forbidden, R>) =>
    self.pipe(
      Effect.catchTag("Forbidden", () =>
        Effect.andThen(
          Effect.logWarning(`No policy lets the system principal ${name} call ${service}`),
          Effect.fail(new BizError.Unavailable({ service })),
        ),
      ),
      Authorization.withActor(),
      Auth.System.provide(name),
    );
