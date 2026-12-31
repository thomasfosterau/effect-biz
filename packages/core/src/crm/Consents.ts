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

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as UnitOfWork from "../UnitOfWork.js";
import type * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as PartyRepository from "../party/PartyRepository.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Consent from "./Consent.js";
import * as ConsentRepository from "./ConsentRepository.js";
import * as Writes from "./internal/consentWrites.js";
import { authorizing, validated } from "./internal/service.js";

/** The verbs of {@link actions}. */
export type Verb = "read" | "list" | "grant" | "import" | "unsubscribe";

/**
 * The actions this service authorises, for the host's `AuthorizationModel`.
 * All are on the party (`Party::"<id>"`), so that a policy may let a person
 * change their own, but `consent:list`, which is on `Party::"*"`.
 */
export const actions: Authorization.Catalogue<"consent", Verb> = Authorization.catalogue({
  resource: "consent",
  entityType: Party.ENTITY,
  verbs: ["read", "list", "grant", "import", "unsubscribe"],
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
   * Records changes made before, such as those the last system kept, with
   * the times given: none in the future. The party's consent is then what all
   * of its changes come to, in the order they were made, so an old grant
   * leaves a later withdrawal standing. One already recorded is not added
   * again, so an import may be run again.
   */
  readonly importChanges: (
    partyId: Party.PartyId,
    input: Consent.ImportInput,
  ) => Effect.Effect<Consent.Consent, Parties.CommandError, Parties.CallContext>;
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
  "@effect-biz/crm/Consents/Consents",
) {}

const withdrawn = (source: Consent.Source, at: DateTime.Utc): Writes.Given => ({
  status: "withdrawn",
  basis: Option.none(),
  source,
  wordingVersion: Option.none(),
  at,
});

/** A change made before, as the consent keeps it. */
const pastChange = (change: Consent.PastChange): Writes.Given =>
  change.status === "withdrawn"
    ? withdrawn(change.source, change.at)
    : {
        status: "granted",
        basis: Option.some(change.basis),
        source: change.source,
        wordingVersion: Option.fromUndefinedOr(change.wordingVersion),
        at: change.at,
      };

const dependencies = Effect.all(
  {
    consents: Effect.service(ConsentRepository.ConsentRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    writes: Writes.writes,
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const serviceOf = ({
  consents,
  parties,
  unitOfWork,
  writes,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  /** The party to record against. */
  const survivor = (id: Party.PartyId) =>
    Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id);

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  return {
    forParty: Effect.fn("Consents.forParty")(function* (id) {
      yield* authorize("read", id);
      const partyId = yield* survivor(id);
      return yield* consents.getMany(
        Array.map(Consent.Channel.literals, (channel) => Consent.consentIdOf(partyId, channel)),
      );
    }),
    granted: Effect.fn("Consents.granted")(function* (partyIds, channel) {
      yield* authorize("list", "*");
      const found = yield* consents.getMany(
        Array.map(partyIds, (partyId) => Consent.consentIdOf(partyId, channel)),
      );

      return Array.map(
        Array.filter(found, ({ status }) => status === "granted"),
        ({ partyId }) => partyId,
      );
    }),
    grant: Effect.fn("Consents.grant")(function* (id, raw) {
      const { channel, basis, source, wordingVersion } = yield* validated(Consent.GrantInput, raw);
      yield* authorize("grant", id);
      return yield* transact(
        Effect.flatMap(survivor(id), (partyId) =>
          Effect.flatMap(DateTime.now, (at) =>
            writes.apply(partyId, channel, {
              status: "granted",
              basis: Option.some(basis),
              source,
              wordingVersion: Option.fromUndefinedOr(wordingVersion),
              at,
            }),
          ),
        ),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    }),
    importChanges: Effect.fn("Consents.importChanges")(function* (id, raw) {
      const { channel, changes } = yield* validated(Consent.ImportInput, raw);
      yield* authorize("import", id);
      const now = yield* DateTime.now;
      const future = Array.findFirstIndex(changes, ({ at }) => DateTime.isGreaterThan(at, now));
      if (Option.isSome(future)) {
        return yield* BizError.invalid(
          ["changes", future.value, "at"],
          "Expected a time that has passed",
        );
      }
      return yield* transact(
        Effect.flatMap(survivor(id), (partyId) =>
          writes.record(partyId, channel, Array.map(changes, pastChange)),
        ),
      ).pipe(Effect.catchTags({ AlreadyExists: Effect.die, BusinessRuleViolation: Effect.die }));
    }),
    unsubscribe: Effect.fn("Consents.unsubscribe")(function* (id, raw) {
      const input = yield* validated(Consent.UnsubscribeInput, raw);
      yield* authorize("unsubscribe", id);
      const channels = Array.dedupe(input.channels ?? Consent.Channel.literals);
      return yield* transact(
        Effect.flatMap(survivor(id), (partyId) =>
          Effect.forEach(
            channels,
            (channel) =>
              Effect.flatMap(DateTime.now, (at) =>
                writes.apply(partyId, channel, withdrawn(input.source, at)),
              ),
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
 * import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
 * import * as ConsentRepository from "@thomasfosterau/effect-biz/crm/ConsentRepository";
 * import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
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
