/**
 * The checklist service, which a provider implements: what is to be done for
 * those who start and those who leave, and who has done it.
 *
 * Checklists start by themselves when somebody is hired or is to leave, for
 * a host that gives the provider's subscriber to its `Dispatcher`.
 *
 * See {@link Checklists} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Checklist from "./Checklist.js";

/** What a caller may do with checklists. */
export type Verb = "start" | "read" | "list" | "complete" | "waive" | "cancel";

/** The actions this service authorises, on `Checklist::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"checklist", Verb> = Authorization.catalogue({
  resource: "checklist",
  entityType: Checklist.ENTITY,
  verbs: ["start", "read", "list", "complete", "waive", "cancel"],
});

/** What a command gives. */
type Changed = Effect.Effect<
  Checklist.Checklist,
  CommandError | BizError.BusinessRuleViolation,
  CallContext
>;

/** The checklist service's methods. */
export interface Service extends Pick<
  Crud<Checklist.Checklist, Checklist.ChecklistId, Checklist.ChecklistQuery>,
  "get" | "find"
> {
  /**
   * Starts a checklist for an employee by hand, whether or not the template
   * is for where they are. One who leaves must have a last day
   * (`hr.not-terminated`), and nobody has two from one template open at once
   * (`hr.checklist-open`).
   */
  readonly start: (input: Checklist.StartInput) => Changed;
  /**
   * Says that a task was done. The documents that it asks for must all be
   * named (`hr.documents-missing`); the files are the host's to keep, such as
   * with core's `Attachments`.
   */
  readonly complete: (
    id: Checklist.ChecklistId,
    taskId: Checklist.ChecklistTaskId,
    input?: Checklist.CompleteInput,
    version?: number,
  ) => Changed;
  /** Says that a task need not be done. */
  readonly waive: (
    id: Checklist.ChecklistId,
    taskId: Checklist.ChecklistTaskId,
    version?: number,
  ) => Changed;
  /** Puts a task back to be done, whatever came of it. It takes `checklist:complete`. */
  readonly reopen: (
    id: Checklist.ChecklistId,
    taskId: Checklist.ChecklistTaskId,
    version?: number,
  ) => Changed;
  /** Cancels a checklist that is still open, and what is left in it. */
  readonly cancel: (id: Checklist.ChecklistId, version?: number) => Changed;
}

/**
 * The {@link Checklists} service.
 *
 * @example
 * ```ts
 * import * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
 *
 * console.log(Checklists.actions.action("complete")); // "checklist:complete"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Checklists extends Context.Service<Checklists, Service>()(
  "@effect-biz/hr/Checklists/Checklists",
) {}

/** What a provider writes of {@link Checklists}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      start: Effect.fn("Checklists.start")(function* (raw) {
        const input = yield* validated(Checklist.StartInput, raw);
        yield* authorize("start", "*");
        return yield* provider.start(input);
      }),
      complete: Effect.fn("Checklists.complete")(function* (id, taskId, raw = {}, version) {
        const input = yield* validated(Checklist.CompleteInput, raw);
        yield* authorize("complete", id);
        return yield* provider.complete(id, taskId, input, version);
      }),
      waive: Effect.fn("Checklists.waive")(function* (id, taskId, version) {
        yield* authorize("waive", id);
        return yield* provider.waive(id, taskId, version);
      }),
      reopen: Effect.fn("Checklists.reopen")(function* (id, taskId, version) {
        yield* authorize("complete", id);
        return yield* provider.reopen(id, taskId, version);
      }),
      cancel: Effect.fn("Checklists.cancel")(function* (id, version) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, version);
      }),
      get: Effect.fn("Checklists.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Checklists.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
