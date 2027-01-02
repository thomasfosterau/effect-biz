/**
 * The asset service, which a provider implements: keeps the register of what
 * a company owns, moves assets, and takes off those it parts with.
 *
 * See {@link Assets} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type { CallContext, CommandError, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Asset from "./Asset.js";
import type * as Placement from "./Placement.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "set-status",
  "transfer",
  "dispose",
  "split",
  "merge",
  "capitalise",
  "archive",
  "restore",
] as const;

/** What a caller may do with assets. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `Asset::"<id>"`, for the host's
 * `AuthorizationModel`. `asset:read` shows who had an asset, and where,
 * and `asset:capitalise` is of `Acquisitions`.
 */
export const actions: Authorization.Catalogue<"asset", Verb> = Authorization.catalogue({
  resource: "asset",
  entityType: Asset.ENTITY,
  verbs,
});

/** What a command on a stored asset gives. */
type Changed = Effect.Effect<
  Asset.Asset,
  CommandError | BizError.BusinessRuleViolation,
  CallContext
>;

/** What reading an asset's history is refused with. */
type HistoryError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.NotFound
  | BizError.ValidationError;

/** The asset service's methods. */
export interface Service extends Omit<
  Crud<Asset.Asset, Asset.AssetId, Asset.AssetQuery>,
  "archive" | "restore"
> {
  /**
   * Adds an asset of the current company to the register. A number that
   * another has, archived or not, is `AlreadyExists`. Where it is, who has it
   * and its department are checked as `transfer` checks them.
   */
  readonly create: (
    input: Asset.CreateInput,
  ) => Effect.Effect<
    Asset.Asset,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Changes an asset's own fields. A cost that came from stock or a split is
   * not changed so (`assets.cost-derived`). It may become part of another of the
   * company's that it still has, but not of itself through any other
   * (`assets.parent-cycle`).
   */
  readonly update: (id: Asset.AssetId, input: Asset.UpdateInput, version?: number) => Changed;
  /** Says what state an asset is in. `dispose` takes one off. */
  readonly setStatus: (id: Asset.AssetId, status: Asset.WorkingStatus, version?: number) => Changed;
  /**
   * Moves an asset, gives it to somebody, or puts it under a department, and
   * with it everything that is part of it. The warehouse, its location and
   * the department are the company's own, and active. The employee has not
   * left, and may work for another of the tenant's companies. A day to come,
   * or before the last move of any of them, is a `ValidationError`.
   */
  readonly transfer: (id: Asset.AssetId, input: Asset.TransferInput, version?: number) => Changed;
  /**
   * Takes an asset that the company parts with off its register, and with it
   * everything that is part of it. It stays to be read, and changes no more.
   * The day is not to come, nor before any of them was last moved or acquired.
   */
  readonly dispose: (id: Asset.AssetId, input: Asset.DisposeInput, version?: number) => Changed;
  /**
   * Takes some of an asset, and of its cost, out of it as an asset of its
   * own, which this gives. What is left of the cost stays with the asset, so
   * that the two come to what it was. The new one was acquired when the asset
   * was, and is where it is.
   */
  readonly split: (
    id: Asset.AssetId,
    input: Asset.SplitInput,
    version?: number,
  ) => Effect.Effect<
    Asset.Asset,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext
  >;
  /**
   * Makes other assets of the company one with an asset, which takes their
   * costs and their parts. They stay to be read, `merged` and at no cost. All
   * of the costs are known, or none is.
   */
  readonly merge: (id: Asset.AssetId, input: Asset.MergeInput, version?: number) => Changed;
  /** Every placement of an asset, the first first. */
  readonly placements: (
    id: Asset.AssetId,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Placement.Placement>, HistoryError, CallContext>;
  /**
   * Where an asset was at the end of a day, and who had it. `None` before its
   * history starts, and after its disposal.
   */
  readonly placementOn: (
    id: Asset.AssetId,
    day: CalendarDate.CalendarDate,
  ) => Effect.Effect<Option.Option<Placement.Placement>, HistoryError, CallContext>;
  /**
   * Archives an asset that was entered by mistake: `dispose` of one that the
   * company had. One with parts that are not archived is refused
   * (`assets.has-parts`), and so is one that was disposed of, or whose cost
   * came from stock or a split (`assets.cost-derived`).
   */
  readonly archive: (id: Asset.AssetId, version?: number) => Changed;
  /** Restores an archived asset, unless what it is part of is archived or disposed of. */
  readonly restore: (id: Asset.AssetId, version?: number) => Changed;
}

/**
 * The {@link Assets} service.
 *
 * @example
 * ```ts
 * import * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
 *
 * console.log(Assets.actions.action("transfer")); // "asset:transfer"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Assets extends Context.Service<Assets, Service>()(
  "@effect-biz/assets/Assets/Assets",
) {}

/** What a provider writes of {@link Assets}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Assets.create")(function* (raw) {
        const input = yield* validated(Asset.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Assets.update")(function* (id, raw, version) {
        const input = yield* validated(Asset.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      setStatus: Effect.fn("Assets.setStatus")(function* (id, raw, version) {
        const status = yield* validated(Asset.WorkingStatus, raw);
        yield* authorize("set-status", id);
        return yield* provider.setStatus(id, status, version);
      }),
      transfer: Effect.fn("Assets.transfer")(function* (id, raw, version) {
        const input = yield* validated(Asset.TransferInput, raw);
        yield* authorize("transfer", id);
        return yield* provider.transfer(id, input, version);
      }),
      dispose: Effect.fn("Assets.dispose")(function* (id, raw, version) {
        const input = yield* validated(Asset.DisposeInput, raw);
        yield* authorize("dispose", id);
        return yield* provider.dispose(id, input, version);
      }),
      split: Effect.fn("Assets.split")(function* (id, raw, version) {
        const input = yield* validated(Asset.SplitInput, raw);
        yield* authorize("split", id);
        return yield* provider.split(id, input, version);
      }),
      merge: Effect.fn("Assets.merge")(function* (id, raw, version) {
        const input = yield* validated(Asset.MergeInput, raw);
        yield* Effect.forEach([id, ...input.from], (each) => authorize("merge", each), {
          concurrency: 1,
          discard: true,
        });
        return yield* provider.merge(id, input, version);
      }),
      placements: Effect.fn("Assets.placements")(function* (id, request) {
        yield* authorize("read", id);
        return yield* provider.placements(id, request);
      }),
      placementOn: Effect.fn("Assets.placementOn")(function* (id, raw) {
        const day = yield* validated(CalendarDate.CalendarDate, raw);
        yield* authorize("read", id);
        return yield* provider.placementOn(id, day);
      }),
      archive: Effect.fn("Assets.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Assets.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Assets.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Assets.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
