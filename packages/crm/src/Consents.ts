/**
 * The consent service: recording who has agreed to marketing on which
 * channel, stopping it when they ask, and saying who may be sent it.
 *
 * No record means no consent. Each command validates its input, asks
 * effect-auth's `Authorizer` (one of {@link actions}, on the party), and
 * commits its change and its event (`./ConsentEvent`) in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Consent from "./Consent.js";
import * as ConsentEvent from "./ConsentEvent.js";
import * as ConsentRepository from "./ConsentRepository.js";
import * as Commands from "./internal/consents.js";
import { authorizing, validated } from "./internal/service.js";

/** The verbs of {@link actions}. */
export type Verb = "read" | "list" | "grant" | "unsubscribe";

/**
 * The actions this service authorises, for the host's `AuthorizationModel`.
 * All are on the party (`Party::"<id>"`), so that a policy may let a person
 * change their own, but `consent:list`, which is on `Party::"*"`.
 */
export const actions: Authorization.Catalogue<"consent", Verb> = Authorization.catalogue({
  resource: "consent",
  entityType: Party.ENTITY,
  verbs: ["read", "list", "grant", "unsubscribe"],
});

/** The consent service's shape. A party merged into another is its survivor throughout. */
export interface Service {
  /** The party's consent on each channel there is a record of. */
  readonly forParty: (
    partyId: Party.PartyId,
  ) => Effect.Effect<
    ReadonlyArray<Consent.Consent>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /**
   * Those of the parties who may be sent marketing on the channel now, in the
   * order given: what to ask just before sending. The ids are compared as
   * they are given.
   */
  readonly granted: (
    partyIds: ReadonlyArray<Party.PartyId>,
    channel: Consent.Channel,
  ) => Effect.Effect<
    ReadonlyArray<Party.PartyId>,
    BizError.Forbidden | BizError.Unavailable,
    Parties.CallContext
  >;
  /**
   * Records that the party agreed. The same again changes nothing, nor does
   * inferred consent where there is express. Once they have withdrawn,
   * only express consent is taken (`crm.consent-withdrawn`).
   */
  readonly grant: (
    partyId: Party.PartyId,
    input: Consent.GrantInput,
  ) => Effect.Effect<
    Consent.Consent,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /**
   * Records that the party wants no more marketing, on the channels given or
   * on all of them, whether or not they had agreed to it.
   */
  readonly unsubscribe: (
    partyId: Party.PartyId,
    input: Consent.UnsubscribeInput,
  ) => Effect.Effect<ReadonlyArray<Consent.Consent>, Parties.CommandError, Parties.CallContext>;
}

/**
 * The consent service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Consents extends Context.Service<Consents, Service>()(
  "@effect-biz-crm/Consents/Consents",
) {}

const dependencies = Effect.all(
  {
    consents: Effect.service(ConsentRepository.ConsentRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const serviceOf = ({
  consents,
  parties,
  unitOfWork,
  recorder,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  /** The party to record against. */
  const survivor = (id: Party.PartyId) =>
    Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id);

  /** Applies a change to the party's consent on a channel, creating it when there is none; the caller opens the transaction. */
  const apply = Effect.fnUntraced(function* (
    partyId: Party.PartyId,
    channel: Consent.Channel,
    given: Pick<Consent.Change, "status" | "basis" | "source" | "wordingVersion">,
  ) {
    const id = Consent.consentIdOf(partyId, channel);
    const { id: by } = yield* Actor.current;
    const change = new Consent.Change({ ...given, at: yield* DateTime.now, by });
    const stored = yield* consents.getMany([id]);
    if (Arr.isReadonlyArrayNonEmpty(stored)) {
      return yield* consents.execute(Commands.aggregate, id, new Commands.Apply({ change }));
    }
    const consent = new Consent.Consent({
      id,
      partyId,
      channel,
      ...Commands.stateOf([change]),
      audit: yield* Audit.created,
    });
    yield* consents.insert(consent);
    const { status, basis, source } = change;
    yield* recorder.record(
      ConsentEvent.Changed.of({
        aggregate: { kind: Consent.ENTITY, id, version: consent.audit.version },
        payload: { partyId, channel, status, basis, source },
      }),
    );
    return consent;
  });

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect).pipe(
      Effect.provideService(EventRecorder.EventRecorder, recorder),
    );

  return {
    forParty: Effect.fn("Consents.forParty")(function* (id) {
      yield* authorize("read", id);
      const partyId = yield* survivor(id);
      return yield* consents.getMany(
        Arr.map(Consent.Channel.literals, (channel) => Consent.consentIdOf(partyId, channel)),
      );
    }),
    granted: Effect.fn("Consents.granted")(function* (partyIds, channel) {
      yield* authorize("list", "*");
      const found = yield* consents.getMany(
        Arr.map(partyIds, (partyId) => Consent.consentIdOf(partyId, channel)),
      );
      return Arr.map(
        Arr.filter(found, ({ status }) => status === "granted"),
        ({ partyId }) => partyId,
      );
    }),
    grant: Effect.fn("Consents.grant")(function* (id, raw) {
      const { channel, basis, source, wordingVersion } = yield* validated(Consent.GrantInput, raw);
      yield* authorize("grant", id);
      return yield* transact(
        Effect.flatMap(survivor(id), (partyId) =>
          apply(partyId, channel, {
            status: "granted",
            basis: Option.some(basis),
            source,
            wordingVersion: Option.fromUndefinedOr(wordingVersion),
          }),
        ),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    }),
    unsubscribe: Effect.fn("Consents.unsubscribe")(function* (id, raw) {
      const input = yield* validated(Consent.UnsubscribeInput, raw);
      yield* authorize("unsubscribe", id);
      const channels = Arr.dedupe(input.channels ?? Consent.Channel.literals);
      return yield* transact(
        Effect.flatMap(survivor(id), (partyId) =>
          Effect.forEach(
            channels,
            (channel) =>
              apply(partyId, channel, {
                status: "withdrawn",
                basis: Option.none(),
                source: input.source,
                wordingVersion: Option.none(),
              }),
            { concurrency: 1 },
          ),
        ),
      ).pipe(Effect.catchTags({ AlreadyExists: Effect.die, BusinessRuleViolation: Effect.die }));
    }),
  };
};

/**
 * The {@link Consents} service.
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
 * import * as Parties from "@thomasfosterau/effect-biz-party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz-party/ProfileRepository";
 * import * as ConsentRepository from "@thomasfosterau/effect-biz-crm/ConsentRepository";
 * import * as Consents from "@thomasfosterau/effect-biz-crm/Consents";
 *
 * const program = Effect.gen(function* () {
 *   const parties = yield* Parties.Parties;
 *   const consents = yield* Consents.Consents;
 *   const details = new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] });
 *   const { id } = yield* parties.create({ details });
 *   yield* consents.grant(id, {
 *     channel: "email",
 *     basis: "express",
 *     source: "checkout",
 *     wordingVersion: "2026-01",
 *   });
 *   const before = yield* consents.granted([id], "email");
 *   yield* consents.unsubscribe(id, { source: "unsubscribe-link" });
 *   return [before.length, (yield* consents.granted([id], "email")).length];
 * });
 *
 * const layer = Layer.merge(Consents.layer, Parties.layer).pipe(
 *   Layer.provide([
 *     ConsentRepository.layerMemory,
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
  Consents,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Consents, Effect.map(dependencies, serviceOf));
