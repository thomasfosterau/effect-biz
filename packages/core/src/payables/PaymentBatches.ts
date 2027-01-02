/**
 * The service of payment batches, which a provider implements: paying what
 * the company owes.
 *
 * A batch takes payables, and the credits to take off them, from when it is
 * begun, so no other batch can pay them. It is approved by the company's
 * policy, its file is written by `./BankFiles`, and then somebody says what
 * the bank did: what was paid is settled, and what was rejected is payable
 * again.
 *
 * See {@link PaymentBatches} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Tenancy from "../Tenancy.js";
import type * as BankFiles from "./BankFiles.js";
import type * as Payable from "./Payable.js";
import * as PaymentBatch from "./PaymentBatch.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "submit",
  "cancel",
  "export",
  "confirm",
  "return",
] as const;

/** What a caller may do with payment batches. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `PaymentBatch::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"payment-batch", Verb> = Authorization.catalogue({
  resource: "payment-batch",
  entityType: PaymentBatch.ENTITY,
  verbs,
});

/** What a command on a batch fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<PaymentBatch.PaymentBatch, ChangeError, Parties.CallContext>;

/** The service's methods. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Begins a batch of the current company that pays some payables. Each has to
   * be `open`, all of one currency, and what a payee is owed has to be more
   * than the credits taken off it (`payables.nothing-to-pay`). A payee needs
   * one verified account in the currency, or one of theirs among `accounts`
   * (`payables.no-account`).
   */
  readonly create: (
    input: PaymentBatch.CreateInput,
  ) => Effect.Effect<
    PaymentBatch.PaymentBatch,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id. */
  readonly get: (
    id: Payable.PaymentBatchId,
  ) => Effect.Effect<
    PaymentBatch.PaymentBatch,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: PaymentBatch.PaymentBatchQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PaymentBatch.PaymentBatch>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Changes a draft. Payables that it no longer pays are `open` again. */
  readonly update: (
    id: Payable.PaymentBatchId,
    input: PaymentBatch.UpdateInput,
    version?: number,
  ) => Changed;
  /** Asks for a draft to be approved. It is at once, where the policy asks nobody. */
  readonly submit: (id: Payable.PaymentBatchId, comment?: string, version?: number) => Changed;
  /**
   * Makes one that is submitted or approved a draft again, and takes back the
   * approval. It takes `payment-batch:update`.
   */
  readonly revise: (id: Payable.PaymentBatchId, version?: number) => Changed;
  /** Drops one that was not exported. Its payables are `open` again. */
  readonly cancel: (id: Payable.PaymentBatchId, version?: number) => Changed;
  /**
   * The file of an approved batch, for the bank. From then on the bank may
   * have it, so it is never cancelled: confirm it, with what was rejected. It
   * may be asked for again until then, and is the same: only one of them is to
   * be given to the bank. One with a payable that was held, cancelled or
   * merged away since, or an account that was retired, is refused
   * (`payables.batch-not-payable`).
   */
  readonly export: (
    id: Payable.PaymentBatchId,
    version?: number,
  ) => Effect.Effect<BankFiles.BankFile, ChangeError, Parties.CallContext>;
  /** Says what the bank did with one that was exported: it made every payment but those rejected. */
  readonly confirm: (
    id: Payable.PaymentBatchId,
    input?: PaymentBatch.ConfirmInput,
    version?: number,
  ) => Changed;
  /** Says that the money of a payment came back after it was made, so that what it paid is owed again. */
  readonly returnPayment: (
    id: Payable.PaymentBatchId,
    input: PaymentBatch.ReturnInput,
    version?: number,
  ) => Changed;
}

/**
 * The {@link PaymentBatches} service.
 *
 * @example
 * ```ts
 * import * as PaymentBatches from "@thomasfosterau/effect-biz/payables/PaymentBatches";
 *
 * console.log(PaymentBatches.actions.action("export")); // "payment-batch:export"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PaymentBatches extends Context.Service<PaymentBatches, Service>()(
  "@effect-biz/payables/PaymentBatches/PaymentBatches",
) {}

/**
 * What a provider writes of {@link PaymentBatches}. It keeps the caller's
 * permission in its signature, as it asks for approval in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("PaymentBatches.create")(function* (raw) {
        const input = yield* validated(PaymentBatch.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      get: Effect.fn("PaymentBatches.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("PaymentBatches.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("PaymentBatches.update")(function* (id, raw, version) {
        const input = yield* validated(PaymentBatch.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      submit: Effect.fn("PaymentBatches.submit")(function* (id, comment, version) {
        yield* authorize("submit", id);
        return yield* provider.submit(id, comment, version);
      }),
      revise: Effect.fn("PaymentBatches.revise")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.revise(id, version);
      }),
      cancel: Effect.fn("PaymentBatches.cancel")(function* (id, version) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, version);
      }),
      export: Effect.fn("PaymentBatches.export")(function* (id, version) {
        yield* authorize("export", id);
        return yield* provider.export(id, version);
      }),
      confirm: Effect.fn("PaymentBatches.confirm")(function* (id, raw = {}, version) {
        const input = yield* validated(PaymentBatch.ConfirmInput, raw);
        yield* authorize("confirm", id);
        return yield* provider.confirm(id, input, version);
      }),
      returnPayment: Effect.fn("PaymentBatches.returnPayment")(function* (id, raw, version) {
        const input = yield* validated(PaymentBatch.ReturnInput, raw);
        yield* authorize("return", id);
        return yield* provider.returnPayment(id, input, version);
      }),
    };
  });
