/**
 * The segment service: keeping named sets of parties, and finding who is in
 * one now.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./SegmentEvent`)
 * in one unit of work. Evaluating a segment also takes the party module's
 * `party:list`, since it returns parties.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import * as Parties from "../party/Parties.js";
import type * as Party from "../party/Party.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Consent from "./Consent.js";
import { authorizing, validated } from "../internal/service.js";
import * as Segment from "./Segment.js";

/** The verbs of {@link actions}. */
export type Verb = "create" | "read" | "list" | "update" | "evaluate" | "archive" | "restore";

/** The actions this service authorises, on `Segment::"<id>"` or `Segment::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"segment", Verb> = Authorization.catalogue({
  resource: "segment",
  entityType: Segment.ENTITY,
  verbs: ["create", "read", "list", "update", "evaluate", "archive", "restore"],
});

/** What evaluating a segment takes. */
export interface EvaluateOptions {
  /** Only parties who have agreed to marketing on this channel, besides any the segment requires. */
  readonly consent?: Consent.Channel;
}

/** A page of the parties in a segment. */
type Evaluated = Effect.Effect<
  Page.Page<Party.Party>,
  BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
  Parties.CallContext
>;

/** The segment service's shape. */
export interface Service {
  /** Creates a dynamic segment from criteria, or a static one with no members. */
  readonly create: (
    input: Segment.CreateInput,
  ) => Effect.Effect<
    Segment.Segment,
    Exclude<Parties.CommandError, BizError.NotFound | BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /** The segment with this id, archived or not. */
  readonly get: (
    id: Segment.SegmentId,
  ) => Effect.Effect<
    Segment.Segment,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's segments. */
  readonly find: (
    query: Query.Query<Segment.Segment>,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Segment.Segment>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Changes the segment. Criteria for a static segment are refused (`crm.segment-static`). */
  readonly update: (
    id: Segment.SegmentId,
    input: Segment.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Segment.Segment,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /**
   * Adds parties to a static segment; one merged into another adds the
   * survivor. A dynamic segment takes none (`crm.segment-dynamic`), and a
   * static one at most `Segment.maxMembers` (`crm.segment-full`).
   */
  readonly addMembers: (
    id: Segment.SegmentId,
    partyIds: Segment.Members,
    version?: number,
  ) => Effect.Effect<
    Segment.Segment,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Removes parties from a static segment. */
  readonly removeMembers: (
    id: Segment.SegmentId,
    partyIds: Segment.Members,
    version?: number,
  ) => Effect.Effect<
    Segment.Segment,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Archives the segment. While it is, a member merged into another party is not replaced by it. */
  readonly archive: (
    id: Segment.SegmentId,
    version?: number,
  ) => Effect.Effect<Segment.Segment, Parties.CommandError, Parties.CallContext>;
  /** Restores an archived segment. */
  readonly restore: (
    id: Segment.SegmentId,
    version?: number,
  ) => Effect.Effect<Segment.Segment, Parties.CommandError, Parties.CallContext>;
  /**
   * One page of the parties in the segment now, in id order: none archived,
   * merged into another, or without the consent it requires.
   *
   * Most criteria are checked as the parties are read, and a page reads only
   * so many: it may hold fewer than asked for, or none, and still have a next
   * one. Only a page with no `nextCursor` is the last.
   *
   * The `lastOrdered` criterion asks `LastOrders`, and fails with
   * `Unavailable` when the host has nothing to answer it.
   */
  readonly evaluate: (
    id: Segment.SegmentId,
    options?: EvaluateOptions,
    request?: Page.Request,
  ) => Effect.Effect<
    Effect.Success<Evaluated>,
    Effect.Error<Evaluated> | BizError.NotFound,
    Parties.CallContext
  >;
  /** As {@link Service.evaluate}, for criteria not saved yet. It takes `segment:evaluate` on `Segment::"*"`. */
  readonly preview: (
    criteria: Segment.Criteria,
    options?: EvaluateOptions,
    request?: Page.Request,
  ) => Evaluated;
}

/**
 * The segment service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Segments extends Context.Service<Segments, Service>()(
  "@effect-biz/crm/Segments/Segments",
) {}

const Channel = Schema.UndefinedOr(Consent.Channel);

/**
 * What a provider writes of the service: its methods, called only by those who may, with input that was checked.
 */
export type Implementation = Provider.Methods<Service>;

/**
 * The service over a provider, which validates each input and asks the
 * `Authorizer` before it calls it.
 */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeParties = authorizing(authorizer, Parties.actions);
    return {
      create: Effect.fn("Segments.create")(function* (raw) {
        const input = yield* validated(Segment.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      get: Effect.fn("Segments.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Segments.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("Segments.update")(function* (id, raw, version) {
        const input = yield* validated(Segment.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      addMembers: Effect.fn("Segments.addMembers")(function* (id, raw, version) {
        const partyIds = yield* validated(Segment.Members, raw);
        yield* authorize("update", id);
        return yield* provider.addMembers(id, partyIds, version);
      }),
      removeMembers: Effect.fn("Segments.removeMembers")(function* (id, raw, version) {
        const partyIds = yield* validated(Segment.Members, raw);
        yield* authorize("update", id);
        return yield* provider.removeMembers(id, partyIds, version);
      }),
      archive: Effect.fn("Segments.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Segments.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      evaluate: Effect.fn("Segments.evaluate")(function* (id, options, request) {
        yield* validated(Channel, options?.consent);
        yield* authorize("evaluate", id);
        yield* authorizeParties("list", "*");
        return yield* provider.evaluate(id, options, request);
      }),
      preview: Effect.fn("Segments.preview")(function* (raw, options, request) {
        const criteria = yield* validated(Segment.Criteria, raw);
        yield* validated(Channel, options?.consent);
        yield* authorize("evaluate", "*");
        yield* authorizeParties("list", "*");
        return yield* provider.preview(criteria, options, request);
      }),
    };
  });
