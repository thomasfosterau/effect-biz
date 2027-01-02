/**
 * The attribute service: what variants differ in, and the values allowed.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./AttributeEvent`) in
 * one unit of work.
 *
 * See {@link Attributes} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Parties from "../party/Parties.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Attribute from "./Attribute.js";
import { authorizing, validated } from "../internal/service.js";
import { type Crud, guarded, type Verb, verbs } from "../internal/crud.js";

/** The actions this service authorises, on `Attribute::"<id>"` or `Attribute::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"attribute", Verb> = Authorization.catalogue({
  resource: "attribute",
  entityType: Attribute.ENTITY,
  verbs,
});

/** The attribute service's shape. */
export interface Service extends Crud<Attribute.Attribute, Attribute.AttributeId> {
  /** Creates an attribute with its values. */
  readonly create: (
    input: Attribute.CreateInput,
  ) => Effect.Effect<
    Attribute.Attribute,
    Exclude<Parties.CommandError, BizError.NotFound | BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /** Renames the attribute or its values, adds values or reorders them. One left out is refused (`catalogue.value-removed`): variants name it. */
  readonly update: (
    id: Attribute.AttributeId,
    input: Attribute.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Attribute.Attribute,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
}

/**
 * The attribute service.
 *
 * @example
 * ```ts
 * import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
 *
 * console.log(Attributes.actions.action("create")); // "attribute:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Attributes extends Context.Service<Attributes, Service>()(
  "@effect-biz/catalogue/Attributes/Attributes",
) {}

/** What a provider writes of {@link Attributes}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("Attributes", authorize, provider),
      create: Effect.fn("Attributes.create")(function* (raw) {
        const input = yield* validated(Attribute.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Attributes.update")(function* (id, raw, version) {
        const input = yield* validated(Attribute.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
