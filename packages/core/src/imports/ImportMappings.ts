/**
 * The service of kept mappings, which a provider implements.
 *
 * See {@link ImportMappings} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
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
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ImportMapping from "./ImportMapping.js";

/** What a caller may do with mappings. */
export type { Verb };

/** The actions this service authorises, on `ImportMapping::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"import-mapping", Verb> = Authorization.catalogue({
  resource: "import-mapping",
  entityType: ImportMapping.ENTITY,
  verbs,
});

/** The mapping service's methods. */
export interface Service extends Crud<ImportMapping.ImportMapping, ImportMapping.ImportMappingId> {
  /**
   * Keeps a mapping of a known importer (`imports.unknown-importer`). A
   * field that the importer does not have is a `ValidationError`.
   */
  readonly create: (
    input: ImportMapping.CreateInput,
  ) => Effect.Effect<
    ImportMapping.ImportMapping,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** Changes a mapping. What was started with it goes on as it was. */
  readonly update: (
    id: ImportMapping.ImportMappingId,
    input: ImportMapping.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    ImportMapping.ImportMapping,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
}

/**
 * The {@link ImportMappings} service.
 *
 * @example
 * ```ts
 * import * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
 *
 * console.log(ImportMappings.actions.action("create")); // "import-mapping:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ImportMappings extends Context.Service<ImportMappings, Service>()(
  "@effect-biz/imports/ImportMappings/ImportMappings",
) {}

/** What a provider writes of {@link ImportMappings}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("ImportMappings", authorize, provider),
      create: Effect.fn("ImportMappings.create")(function* (raw) {
        const input = yield* validated(ImportMapping.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("ImportMappings.update")(function* (id, raw, version) {
        const input = yield* validated(ImportMapping.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
