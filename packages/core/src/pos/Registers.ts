/**
 * The register service, which a provider implements: the tills of its
 * stores.
 *
 * See {@link Registers} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  guarded,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Register from "./Register.js";

/** What a caller may do with registers. */
export type { Verb };

/** The actions this service authorises, on `Register::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"register", Verb> = Authorization.catalogue({
  resource: "register",
  entityType: Register.ENTITY,
  verbs,
});

/** What a command on a register fails with. */
export type ChangeError = CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation;

/** The register service's methods. */
export interface Service extends Omit<Crud<Register.Register, Register.RegisterId>, "archive"> {
  /**
   * Creates a register of a store, which is not archived. A code that another
   * register of the store has is `AlreadyExists`.
   */
  readonly create: (
    input: Register.CreateInput,
  ) => Effect.Effect<Register.Register, ChangeError, CallContext>;
  /** Changes a register. */
  readonly update: (
    id: Register.RegisterId,
    input: Register.UpdateInput,
    version?: number,
  ) => Effect.Effect<Register.Register, ChangeError, CallContext>;
  /** Archives a register with no shift open on it: `pos.shift-open` otherwise. */
  readonly archive: (
    id: Register.RegisterId,
    version?: number,
  ) => Effect.Effect<Register.Register, CommandError | BizError.BusinessRuleViolation, CallContext>;
}

/**
 * The {@link Registers} service.
 *
 * @example
 * ```ts
 * import * as Registers from "@thomasfosterau/effect-biz/pos/Registers";
 *
 * console.log(Registers.actions.action("create")); // "register:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Registers extends Context.Service<Registers, Service>()(
  "@effect-biz/pos/Registers/Registers",
) {}

/** What a provider writes of {@link Registers}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("Registers", authorize, provider),
      create: Effect.fn("Registers.create")(function* (raw) {
        const input = yield* validated(Register.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Registers.update")(function* (id, raw, version) {
        const input = yield* validated(Register.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
