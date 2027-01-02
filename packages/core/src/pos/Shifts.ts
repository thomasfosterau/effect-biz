/**
 * The shift service, which a provider implements: opening a till with a
 * float, what happens to its drawer, and closing it with a count.
 *
 * See {@link Shifts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import * as CashMovement from "./CashMovement.js";
import * as Shift from "./Shift.js";

const verbs = ["open", "read", "list", "move-cash", "open-drawer", "close"] as const;

/** What a caller may do with shifts. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Shift::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"shift", Verb> = Authorization.catalogue({
  resource: "shift",
  entityType: Shift.ENTITY,
  verbs,
});

/** What a command on a shift fails with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<Shift.Shift, ChangeError, CallContext>;

/**
 * The service's methods. A command given a `version` refuses any other, so
 * give the one that was read: a command that is sent twice then has an effect
 * once, and no sale is made between a count and the close.
 */
export interface Service {
  /**
   * Opens a shift on a register. Where one is open already, it is refused
   * (`pos.shift-open`), and so is an archived register.
   */
  readonly open: (input: Shift.OpenInput) => Changed;
  /** The one with this id. */
  readonly get: (
    id: Shift.ShiftId,
  ) => Effect.Effect<
    Shift.Shift,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Shift.ShiftQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Shift.Shift>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /** One page of what happened to a shift's drawer besides sales and refunds, oldest first. It takes `shift:read`. */
  readonly movements: (
    id: Shift.ShiftId,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<CashMovement.CashMovement>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound | BizError.ValidationError,
    CallContext
  >;
  /** Records cash that goes in or out of the drawer of an open shift. */
  readonly moveCash: (
    id: Shift.ShiftId,
    input: CashMovement.MoveInput,
    version?: number,
  ) => Changed;
  /** Records that the drawer of an open shift was opened for no sale. */
  readonly openDrawer: (
    id: Shift.ShiftId,
    reason?: CashMovement.Reason,
    version?: number,
  ) => Changed;
  /**
   * Closes a shift with what was counted in its drawer. A count that is not
   * what was expected needs a reason (`pos.unexplained-variance`). Nothing
   * changes a shift that is closed.
   */
  readonly close: (id: Shift.ShiftId, input: Shift.CloseInput, version?: number) => Changed;
}

/**
 * The {@link Shifts} service.
 *
 * @example
 * ```ts
 * import * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
 *
 * console.log(Shifts.actions.action("open")); // "shift:open"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Shifts extends Context.Service<Shifts, Service>()("@effect-biz/pos/Shifts/Shifts") {}

/** What a provider writes of {@link Shifts}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      open: Effect.fn("Shifts.open")(function* (raw) {
        const input = yield* validated(Shift.OpenInput, raw);
        yield* authorize("open", "*");
        return yield* provider.open(input);
      }),
      get: Effect.fn("Shifts.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Shifts.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      movements: Effect.fn("Shifts.movements")(function* (id, request) {
        yield* authorize("read", id);
        return yield* provider.movements(id, request);
      }),
      moveCash: Effect.fn("Shifts.moveCash")(function* (id, raw, version) {
        const input = yield* validated(CashMovement.MoveInput, raw);
        yield* authorize("move-cash", id);
        return yield* provider.moveCash(id, input, version);
      }),
      openDrawer: Effect.fn("Shifts.openDrawer")(function* (id, raw, version) {
        const reason = yield* validated(Schema.UndefinedOr(CashMovement.Reason), raw);
        yield* authorize("open-drawer", id);
        return yield* provider.openDrawer(id, reason, version);
      }),
      close: Effect.fn("Shifts.close")(function* (id, raw, version) {
        const input = yield* validated(Shift.CloseInput, raw);
        yield* authorize("close", id);
        return yield* provider.close(id, input, version);
      }),
    };
  });
