/**
 * The tax code service, which a provider implements: keeps the codes that each
 * company taxes its sales and purchases by.
 *
 * See {@link TaxCodes} for an example.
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
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as TaxCode from "./TaxCode.js";

/** What a caller may do with tax codes. */
export type { Verb };

/** The actions this service authorises, on `TaxCode::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"tax-code", Verb> = Authorization.catalogue({
  resource: "tax-code",
  entityType: TaxCode.ENTITY,
  verbs,
});

/** What a command on a tax code fails with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

/** The tax code service's methods. */
export interface Service extends Omit<Crud<TaxCode.TaxCode, TaxCode.TaxCodeId>, "archive"> {
  /**
   * Creates a tax code of the current company. A code that another of the
   * company's has, archived or not, is `AlreadyExists`.
   */
  readonly create: (
    input: TaxCode.CreateInput,
  ) => Effect.Effect<
    TaxCode.TaxCode,
    ChangeError | BizError.AlreadyExists,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a tax code. Documents that were taxed already keep their tax. */
  readonly update: (
    id: TaxCode.TaxCodeId,
    input: TaxCode.UpdateInput,
    version?: number,
  ) => Effect.Effect<TaxCode.TaxCode, ChangeError, CallContext>;
  /** Archives a tax code that none of the company's `TaxSettings` rules give (`tax.code-in-use`). */
  readonly archive: (
    id: TaxCode.TaxCodeId,
    version?: number,
  ) => Effect.Effect<TaxCode.TaxCode, ChangeError, CallContext>;
}

/**
 * The {@link TaxCodes} service.
 *
 * @example
 * ```ts
 * import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
 *
 * console.log(TaxCodes.actions.action("create")); // "tax-code:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class TaxCodes extends Context.Service<TaxCodes, Service>()(
  "@effect-biz/tax/TaxCodes/TaxCodes",
) {}

/** What a provider writes of {@link TaxCodes}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("TaxCodes.create")(function* (raw) {
        const input = yield* validated(TaxCode.CreateInput, raw);
        yield* authorize("create", "*");
        yield* Effect.fromResult(TaxCode.checkRates({ rates: [], ...input }));
        return yield* provider.create(input);
      }),
      update: Effect.fn("TaxCodes.update")(function* (id, raw, version) {
        const input = yield* validated(TaxCode.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("TaxCodes.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("TaxCodes.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("TaxCodes.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("TaxCodes.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
