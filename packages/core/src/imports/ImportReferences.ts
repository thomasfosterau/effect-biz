/**
 * Reads the cross-references that imports leave, which a provider
 * implements: for what links its own records to imported ones.
 *
 * See {@link ImportReferences} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type { CallContext, Crud } from "../internal/crud.js";
import { authorizing } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ImportReference from "./ImportReference.js";

/** The actions this service authorises, on `ImportReference::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"import-reference", "list"> = Authorization.catalogue(
  {
    resource: "import-reference",
    entityType: ImportReference.ENTITY,
    verbs: ["list"],
  },
);

/** The cross-reference service's methods. */
export interface Service {
  /** One page of the tenant's that match: by `importer`, `source` and `key`, or by `entityId`. */
  readonly find: Crud<ImportReference.ImportReference, ImportReference.ImportReferenceId>["find"];
}

/** What every call runs under. */
export type { CallContext };

/**
 * The {@link ImportReferences} service.
 *
 * @example
 * ```ts
 * import * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
 *
 * console.log(ImportReferences.actions.action("list")); // "import-reference:list"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ImportReferences extends Context.Service<ImportReferences, Service>()(
  "@effect-biz/imports/ImportReferences/ImportReferences",
) {}

/** What a provider writes of {@link ImportReferences}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      find: Effect.fn("ImportReferences.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
