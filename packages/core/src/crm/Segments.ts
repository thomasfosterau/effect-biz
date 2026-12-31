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

import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as EventRecorder from "../EventRecorder.js";
import * as Id from "../Id.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as LastOrders from "../party/LastOrders.js";
import * as Parties from "../party/Parties.js";
import type * as Party from "../party/Party.js";
import * as PartyRepository from "../party/PartyRepository.js";
import * as ProfileRepository from "../party/ProfileRepository.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Consent from "./Consent.js";
import * as ConsentRepository from "./ConsentRepository.js";
import { evaluator } from "./internal/evaluate.js";
import * as Commands from "./internal/segments.js";
import { authorizing, validated } from "./internal/service.js";
import * as OpportunityRepository from "./OpportunityRepository.js";
import * as Segment from "./Segment.js";
import * as SegmentEvent from "./SegmentEvent.js";
import * as SegmentRepository from "./SegmentRepository.js";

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

const dependencies = Effect.all(
  {
    segments: Effect.service(SegmentRepository.SegmentRepository),
    consents: Effect.service(ConsentRepository.ConsentRepository),
    opportunities: Effect.service(OpportunityRepository.OpportunityRepository),
    lastOrders: Effect.service(LastOrders.LastOrders),
    parties: Effect.service(PartyRepository.PartyRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const Channel = Schema.UndefinedOr(Consent.Channel);

const serviceOf = ({
  segments,
  consents,
  opportunities,
  lastOrders,
  parties,
  profiles,
  unitOfWork,
  recorder,
  ids,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const authorizeParties = authorizing(authorizer, Parties.actions);
  const evaluate = evaluator({ consents, opportunities, lastOrders, parties, profiles });

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** Runs a segment's own command; the caller has authorised it and opens the transaction. */
  const execute = (id: Segment.SegmentId, command: Commands.Command, version?: number) =>
    segments
      .execute(Commands.aggregate, id, command, version)
      .pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );

  const record = (
    event:
      | typeof SegmentEvent.Created
      | typeof SegmentEvent.Archived
      | typeof SegmentEvent.Restored,
    { id, audit }: Segment.Segment,
  ) =>
    recorder.record(
      event.of({
        aggregate: { kind: Segment.ENTITY, id, version: audit.version },
        payload: { segmentId: id },
      }),
    );

  const setArchived = Effect.fnUntraced(function* (
    verb: "archive" | "restore",
    id: Segment.SegmentId,
    version?: number,
  ) {
    yield* authorize(verb, id);
    return yield* transact(
      Effect.gen(function* () {
        const current = version ?? (yield* segments.get(id)).audit.version;
        const segment = yield* segments[verb](id, current);
        yield* record(verb === "archive" ? SegmentEvent.Archived : SegmentEvent.Restored, segment);

        return segment;
      }),
    );
  });

  return {
    create: Effect.fn("Segments.create")(function* (raw) {
      const { name, description, criteria, requiresConsent } = yield* validated(
        Segment.CreateInput,
        raw,
      );
      yield* authorize("create", "*");
      const segment = new Segment.Segment({
        id: yield* Effect.provideService(Id.generate(Segment.SegmentId), Id.IdGenerator, ids),
        name,
        description: Option.fromUndefinedOr(description),
        definition:
          criteria === undefined
            ? new Segment.Static({ partyIds: [] })
            : new Segment.Dynamic({ criteria }),
        requiresConsent: Option.fromUndefinedOr(requiresConsent),
        audit: yield* Audit.created,
      });
      yield* transact(
        Effect.andThen(segments.insert(segment), record(SegmentEvent.Created, segment)),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));

      return segment;
    }),
    get: Effect.fn("Segments.get")(function* (id) {
      yield* authorize("read", id);
      return yield* segments.get(id);
    }),
    find: Effect.fn("Segments.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* segments.find(query, request);
    }),
    update: Effect.fn("Segments.update")(function* (id, raw, version) {
      const input = yield* validated(Segment.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* transact(execute(id, new Commands.Update({ input }), version));
    }),
    addMembers: Effect.fn("Segments.addMembers")(function* (id, raw, version) {
      const partyIds = yield* validated(Segment.Members, raw);
      yield* authorize("update", id);
      return yield* transact(
        Effect.gen(function* () {
          const found = yield* Effect.forEach(
            Array.dedupe(partyIds),
            (each) => PartyRepository.survivorOf(parties, each),
            { concurrency: 1 },
          );
          const add = Array.map(found, (party) => party.id);
          return yield* execute(id, new Commands.ChangeMembers({ add, remove: [] }), version);
        }),
      );
    }),
    removeMembers: Effect.fn("Segments.removeMembers")(function* (id, raw, version) {
      const remove = yield* validated(Segment.Members, raw);
      yield* authorize("update", id);
      return yield* transact(execute(id, new Commands.ChangeMembers({ add: [], remove }), version));
    }),
    archive: Effect.fn("Segments.archive")(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fn("Segments.restore")(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
    evaluate: Effect.fn("Segments.evaluate")(function* (id, options, request) {
      const consent = yield* validated(Channel, options?.consent);
      yield* authorize("evaluate", id);
      yield* authorizeParties("list", "*");
      const { definition, requiresConsent } = yield* segments.get(id);
      const channels = [...Option.toArray(requiresConsent), ...Array.fromNullishOr(consent)];
      return yield* evaluate(definition, channels, request);
    }),
    preview: Effect.fn("Segments.preview")(function* (raw, options, request) {
      const criteria = yield* validated(Segment.Criteria, raw);
      const consent = yield* validated(Channel, options?.consent);
      yield* authorize("evaluate", "*");
      yield* authorizeParties("list", "*");
      return yield* evaluate(
        new Segment.Dynamic({ criteria }),
        Array.fromNullishOr(consent),
        request,
      );
    }),
  };
};

/**
 * The {@link Segments} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
 * import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
 * import * as ConsentRepository from "@thomasfosterau/effect-biz/crm/ConsentRepository";
 * import * as OpportunityRepository from "@thomasfosterau/effect-biz/crm/OpportunityRepository";
 * import * as SegmentRepository from "@thomasfosterau/effect-biz/crm/SegmentRepository";
 * import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
 *
 * const program = Effect.gen(function* () {
 *   const parties = yield* Parties.Parties;
 *   const segments = yield* Segments.Segments;
 *   const details = new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] });
 *   yield* parties.create({ details, roles: ["customer"] });
 *   const { id } = yield* segments.create({
 *     name: "Customers",
 *     criteria: { roles: ["customer"] },
 *   });
 *   const everyone = yield* segments.evaluate(id);
 *   const mailable = yield* segments.evaluate(id, { consent: "email" });
 *   return [everyone.items.length, mailable.items.length];
 * });
 *
 * const layer = Layer.merge(Segments.layer, Parties.layer).pipe(
 *   Layer.provide([
 *     SegmentRepository.layerMemory,
 *     ConsentRepository.layerMemory,
 *     OpportunityRepository.layerMemory,
 *     LastOrders.layerNone, // or the sales module's `CustomerOrders.layerLastOrders`
 *     PartyRepository.layerMemory,
 *     ProfileRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Localisation.layerDefault,
 *     Extension.layerEmpty,
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // [1, 0]
 * ```
 */
export const layer: Layer.Layer<
  Segments,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Segments, Effect.map(dependencies, serviceOf));
