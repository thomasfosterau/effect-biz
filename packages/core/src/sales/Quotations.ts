/**
 * The quotation service: writes quotations, prices them from the catalogue,
 * and takes them from a draft to an answer.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and has the provider make its change and record its event
 * (`./QuotationEvent`) as one. `SalesOrders.createFromQuotation` turns an accepted one
 * into an order.
 *
 * See {@link Quotations} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Tenancy from "../Tenancy.js";
import * as Documents from "./internal/documents.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "override-price",
  "send",
  "answer",
  "expire",
  "archive",
  "restore",
] as const;

/** What a caller may do with quotations. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `Quotation::"<id>"` or
 * `Quotation::"*"`, for the host's `AuthorizationModel`. Setting a price or a
 * discount by hand asks for `override-price` too, and accepting and declining
 * both ask for `answer`.
 */
export const actions: Authorization.Catalogue<"quotation", Verb> = Authorization.catalogue({
  resource: "quotation",
  entityType: Quotation.ENTITY,
  verbs,
});

/** What reading one fails with. */
export type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** What a command fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<Quotation.Quotation, ChangeError, Parties.CallContext>;

/** The quotation service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** Drafts a quotation for the current company, priced as of today. */
  readonly create: (
    input: Quotation.CreateInput,
  ) => Effect.Effect<
    Quotation.Quotation,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id, archived or not. */
  readonly get: (
    id: Quotation.QuotationId,
  ) => Effect.Effect<Quotation.Quotation, ReadError, Parties.CallContext>;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Quotation.QuotationQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Quotation.Quotation>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Changes a draft. What its prices depend on prices it again, as of the day it was priced on. */
  readonly update: (
    id: Quotation.QuotationId,
    input: Quotation.UpdateInput,
    version?: number,
  ) => Changed;
  /** Adds a line to a draft, at the end. */
  readonly addLine: (id: Quotation.QuotationId, input: Line.LineInput, version?: number) => Changed;
  /** Changes a line of a draft. */
  readonly updateLine: (
    id: Quotation.QuotationId,
    lineId: Line.LineId,
    input: Line.LineUpdate,
    version?: number,
  ) => Changed;
  /** Removes a line of a draft. */
  readonly removeLine: (
    id: Quotation.QuotationId,
    lineId: Line.LineId,
    version?: number,
  ) => Changed;
  /** Prices a draft as of today. Prices set by hand stay. */
  readonly reprice: (id: Quotation.QuotationId, version?: number) => Changed;
  /**
   * Sends a draft, with the customer's details as they are now. One with a
   * price below what staff may give waits for the `ApprovalGate`
   * (`sales.approval-pending`); one with no lines (`sales.no-lines`) or whose
   * last day has passed (`sales.quotation-expired`) is refused.
   */
  readonly send: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Accepts a sent quotation, until the end of its last day (`sales.quotation-expired`). */
  readonly accept: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Declines a sent quotation, with the customer's reason if they gave one. */
  readonly decline: (id: Quotation.QuotationId, reason?: string, version?: number) => Changed;
  /**
   * Expires the current company's sent quotations whose last day has passed,
   * and gives their ids. For a scheduled job: running it again, or twice at
   * once, expires each only once.
   */
  readonly expireDue: Effect.Effect<
    ReadonlyArray<Quotation.QuotationId>,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Makes a sent, declined or expired quotation a draft again, as its next
   * revision. It keeps its lines and prices; a last day that has passed is
   * set anew.
   */
  readonly revise: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Archives it: it changes no more until it is restored. */
  readonly archive: (id: Quotation.QuotationId, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Quotation.QuotationId, version?: number) => Changed;
}

/**
 * The {@link Quotations} service.
 *
 * @example
 * ```ts
 * import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
 *
 * console.log(Quotations.actions.action("send")); // "quotation:send"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Quotations extends Context.Service<Quotations, Service>()(
  "@effect-biz/sales/Quotations/Quotations",
) {}

/**
 * What a provider writes of {@link Quotations}. It keeps the caller's permission in
 * its signature, as it reads parties and prices in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Quotations.create")(function* (raw) {
        const input = yield* validated(Quotation.CreateInput, raw);
        yield* authorize("create", "*");
        if (input.discount !== undefined || Documents.setsPrice(input.lines ?? [])) {
          yield* authorize("override-price", "*");
        }
        return yield* provider.create(input);
      }),
      get: Effect.fn("Quotations.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Quotations.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("Quotations.update")(function* (id, raw, version) {
        const input = yield* validated(Quotation.UpdateInput, raw);
        yield* authorize("update", id);
        if (input.discount !== undefined) yield* authorize("override-price", id);
        return yield* provider.update(id, input, version);
      }),
      addLine: Effect.fn("Quotations.addLine")(function* (id, raw, version) {
        const input = yield* validated(Line.LineInput, raw);
        yield* authorize("update", id);
        if (Documents.setsPrice([input])) yield* authorize("override-price", id);
        return yield* provider.addLine(id, input, version);
      }),
      updateLine: Effect.fn("Quotations.updateLine")(function* (id, lineId, raw, version) {
        const input = yield* validated(Line.LineUpdate, raw);
        yield* authorize("update", id);
        if (input.unitPrice !== undefined) yield* authorize("override-price", id);
        return yield* provider.updateLine(id, lineId, input, version);
      }),
      removeLine: Effect.fn("Quotations.removeLine")(function* (id, lineId, version) {
        yield* authorize("update", id);
        return yield* provider.removeLine(id, lineId, version);
      }),
      reprice: Effect.fn("Quotations.reprice")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.reprice(id, version);
      }),
      send: Effect.fn("Quotations.send")(function* (id, version) {
        yield* authorize("send", id);
        return yield* provider.send(id, version);
      }),
      accept: Effect.fn("Quotations.accept")(function* (id, version) {
        yield* authorize("answer", id);
        return yield* provider.accept(id, version);
      }),
      decline: Effect.fn("Quotations.decline")(function* (id, raw, version) {
        const reason = yield* Effect.transposeOption(
          Option.map(Option.fromUndefinedOr(raw), (text) => validated(Line.Text, text)),
        );
        yield* authorize("answer", id);
        return yield* provider.decline(id, Option.getOrUndefined(reason), version);
      }),
      expireDue: authorize("expire", "*").pipe(
        Effect.andThen(provider.expireDue),
        Effect.withSpan("Quotations.expireDue"),
      ),
      revise: Effect.fn("Quotations.revise")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.revise(id, version);
      }),
      archive: Effect.fn("Quotations.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Quotations.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
