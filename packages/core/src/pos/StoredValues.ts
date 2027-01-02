/**
 * The service of gift cards and store credit, which a provider implements:
 * putting money on them, holding and spending it, and paying it out.
 *
 * See {@link StoredValues} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as EntityRef from "../EntityRef.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as CardCode from "./CardCode.js";
import * as StoredValue from "./StoredValue.js";
import type * as StoredValueEntry from "./StoredValueEntry.js";

const verbs = [
  "issue",
  "give",
  "add",
  "read",
  "list",
  "look-up",
  "hold",
  "spend",
  "refund",
  "block",
  "expire",
] as const;

/** What a caller may do with gift cards and store credit. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StoredValue::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stored-value", Verb> = Authorization.catalogue({
  resource: "stored-value",
  entityType: StoredValue.ENTITY,
  verbs,
});

/** What a command on a card or credit fails with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<StoredValue.StoredValue, ChangeError, CallContext>;

/**
 * The service's methods. A sale holds what it is to spend, and then spends or
 * releases it; each of the three has an effect once however often it is sent.
 * A command given a `version` refuses any other, so give the one that was read.
 */
export interface Service {
  /**
   * Issues a gift card in the current company. Its code is in the answer and
   * nowhere else. One whose answer was lost is found by its entry, blocked,
   * and issued again.
   */
  readonly issueCard: (
    input: StoredValue.IssueInput,
  ) => Effect.Effect<StoredValue.IssuedCard, ChangeError, CallContext | Tenancy.CompanyContext>;
  /** Gives a customer store credit in the current company, apart from any they have. */
  readonly giveCredit: (
    input: StoredValue.GiveInput,
  ) => Effect.Effect<StoredValue.StoredValue, ChangeError, CallContext | Tenancy.CompanyContext>;
  /**
   * Puts more money on one, such as for goods that it paid for and that came
   * back. It then lasts as long as new money does.
   */
  readonly add: (
    id: StoredValue.StoredValueId,
    input: StoredValue.IssueInput,
    version?: number,
  ) => Changed;
  /** The one with this id. */
  readonly get: (
    id: StoredValue.StoredValueId,
  ) => Effect.Effect<
    StoredValue.StoredValue,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: StoredValue.StoredValueQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<StoredValue.StoredValue>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * One page of the entries that match, such as those of one card, or of one
   * sale. It takes `stored-value:list`.
   */
  readonly entries: (
    query: StoredValueEntry.StoredValueEntryQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<StoredValueEntry.StoredValueEntry>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * The gift card with this code, all of it, however it was typed. Where the
   * tenant has none, it is refused (`pos.unknown-code`).
   */
  readonly lookUp: (
    code: CardCode.Given,
  ) => Effect.Effect<
    StoredValue.StoredValue,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.BusinessRuleViolation,
    CallContext
  >;
  /**
   * Sets an amount aside for a sale, for 15 minutes. Holding for the same
   * sale again puts the new amount in place of the old. It refuses what there
   * is not enough for (`pos.insufficient-balance`), one that is blocked
   * (`pos.blocked`) or expired (`pos.expired`), a gift card without its code
   * (`pos.unknown-code`), and a sale that it has paid (`pos.already-spent`).
   */
  readonly hold: (id: StoredValue.StoredValueId, input: StoredValue.HoldInput) => Changed;
  /**
   * Gives back what was set aside for a sale that was not made. It takes
   * `stored-value:hold`.
   */
  readonly release: (id: StoredValue.StoredValueId, about: EntityRef.EntityRef) => Changed;
  /** Pays a sale with what was set aside for it (`pos.not-held` where nothing is). */
  readonly spend: (id: StoredValue.StoredValueId, about: EntityRef.EntityRef) => Changed;
  /** Takes off what was paid out as money. One that is blocked may be paid out. */
  readonly refund: (
    id: StoredValue.StoredValueId,
    input: StoredValue.IssueInput,
    version?: number,
  ) => Changed;
  /** Lets nobody hold any of it, such as for a card that was lost. */
  readonly block: (id: StoredValue.StoredValueId, version?: number) => Changed;
  /** Lets it be spent again. It takes `stored-value:block`. */
  readonly unblock: (id: StoredValue.StoredValueId, version?: number) => Changed;
  /**
   * Takes off what is left on the current company's whose last day has
   * passed, and gives their ids. Run it once a day. What a sale is holding
   * waits for the next run.
   */
  readonly expireDue: Effect.Effect<
    ReadonlyArray<StoredValue.StoredValueId>,
    ChangeError,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link StoredValues} service.
 *
 * @example
 * ```ts
 * import * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";
 *
 * console.log(StoredValues.actions.action("look-up")); // "stored-value:look-up"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class StoredValues extends Context.Service<StoredValues, Service>()(
  "@effect-biz/pos/StoredValues/StoredValues",
) {}

/** What a provider writes of {@link StoredValues}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      issueCard: Effect.fn("StoredValues.issueCard")(function* (raw) {
        const input = yield* validated(StoredValue.IssueInput, raw);
        yield* authorize("issue", "*");
        return yield* provider.issueCard(input);
      }),
      giveCredit: Effect.fn("StoredValues.giveCredit")(function* (raw) {
        const input = yield* validated(StoredValue.GiveInput, raw);
        yield* authorize("give", "*");
        return yield* provider.giveCredit(input);
      }),
      add: Effect.fn("StoredValues.add")(function* (id, raw, version) {
        const input = yield* validated(StoredValue.IssueInput, raw);
        yield* authorize("add", id);
        return yield* provider.add(id, input, version);
      }),
      get: Effect.fn("StoredValues.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("StoredValues.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      entries: Effect.fn("StoredValues.entries")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.entries(query, request);
      }),
      lookUp: Effect.fn("StoredValues.lookUp")(function* (raw) {
        const code = yield* validated(CardCode.Given, raw);
        yield* authorize("look-up", "*");
        return yield* provider.lookUp(code);
      }),
      hold: Effect.fn("StoredValues.hold")(function* (id, raw) {
        const input = yield* validated(StoredValue.HoldInput, raw);
        yield* authorize("hold", id);
        return yield* provider.hold(id, input);
      }),
      release: Effect.fn("StoredValues.release")(function* (id, raw) {
        const about = yield* validated(EntityRef.EntityRef, raw);
        yield* authorize("hold", id);
        return yield* provider.release(id, about);
      }),
      spend: Effect.fn("StoredValues.spend")(function* (id, raw) {
        const about = yield* validated(EntityRef.EntityRef, raw);
        yield* authorize("spend", id);
        return yield* provider.spend(id, about);
      }),
      refund: Effect.fn("StoredValues.refund")(function* (id, raw, version) {
        const input = yield* validated(StoredValue.IssueInput, raw);
        yield* authorize("refund", id);
        return yield* provider.refund(id, input, version);
      }),
      block: Effect.fn("StoredValues.block")(function* (id, version) {
        yield* authorize("block", id);
        return yield* provider.block(id, version);
      }),
      unblock: Effect.fn("StoredValues.unblock")(function* (id, version) {
        yield* authorize("block", id);
        return yield* provider.unblock(id, version);
      }),
      expireDue: authorize("expire", "*").pipe(
        Effect.andThen(provider.expireDue),
        Effect.withSpan("StoredValues.expireDue"),
      ),
    };
  });
