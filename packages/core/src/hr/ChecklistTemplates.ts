/**
 * The checklist template service, which a provider implements: what a
 * company has done for those who start and those who leave.
 *
 * See {@link ChecklistTemplates} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ChecklistTemplate from "./ChecklistTemplate.js";

/** What a caller may do with templates. */
export type { Verb };

/** The actions this service authorises, on `ChecklistTemplate::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"checklist-template", Verb> = Authorization.catalogue(
  { resource: "checklist-template", entityType: ChecklistTemplate.ENTITY, verbs },
);

/** The template service's methods. */
export interface Service extends Crud<
  ChecklistTemplate.ChecklistTemplate,
  ChecklistTemplate.ChecklistTemplateId
> {
  /** Creates a template of the current company, for a department and a position of it that are active. */
  readonly create: (
    input: ChecklistTemplate.CreateInput,
  ) => Effect.Effect<
    ChecklistTemplate.ChecklistTemplate,
    CommandError,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a template. Checklists started from it before stay as they are. */
  readonly update: (
    id: ChecklistTemplate.ChecklistTemplateId,
    input: ChecklistTemplate.UpdateInput,
    version?: number,
  ) => Effect.Effect<ChecklistTemplate.ChecklistTemplate, CommandError, CallContext>;
}

/**
 * The {@link ChecklistTemplates} service.
 *
 * @example
 * ```ts
 * import * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
 *
 * console.log(ChecklistTemplates.actions.action("create")); // "checklist-template:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ChecklistTemplates extends Context.Service<ChecklistTemplates, Service>()(
  "@effect-biz/hr/ChecklistTemplates/ChecklistTemplates",
) {}

/** What a provider writes of {@link ChecklistTemplates}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("ChecklistTemplates.create")(function* (raw) {
        const input = yield* validated(ChecklistTemplate.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("ChecklistTemplates.update")(function* (id, raw, version) {
        const input = yield* validated(ChecklistTemplate.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("ChecklistTemplates.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("ChecklistTemplates.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("ChecklistTemplates.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("ChecklistTemplates.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
