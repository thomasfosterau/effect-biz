/** What `Consents` does, over the stores. */

import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import { CrmStores } from "./stores.js";
import type * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Consent from "@thomasfosterau/effect-biz/crm/Consent";
import * as Writes from "./consentWrites.js";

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
    consents: CrmStores.from("consents"),
    parties: Effect.service(PartyRepository.PartyRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    writes: Writes.writes,
  },
  { concurrency: 1 },
);

const providerOf = ({
  consents,
  parties,
  unitOfWork,
  writes,
}: Effect.Success<typeof dependencies>): Consents.Implementation => {
  /** The party to record against. */
  const survivor = (id: Party.PartyId) =>
    Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id);

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  return {
    forParty: Effect.fnUntraced(function* (id) {
      const partyId = yield* survivor(id);
      return yield* consents.getMany(
        Array.map(Consent.Channel.literals, (channel) => Consent.consentIdOf(partyId, channel)),
      );
    }),
    granted: Effect.fnUntraced(function* (partyIds, channel) {
      const found = yield* consents.getMany(
        Array.map(partyIds, (partyId) => Consent.consentIdOf(partyId, channel)),
      );

      return Array.map(
        Array.filter(found, ({ status }) => status === "granted"),
        ({ partyId }) => partyId,
      );
    }),
    grant: Effect.fnUntraced(function* (id, { channel, basis, source, wordingVersion }) {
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
    importChanges: Effect.fnUntraced(function* (id, { channel, changes }) {
      return yield* transact(
        Effect.flatMap(survivor(id), (partyId) =>
          writes.record(partyId, channel, Array.map(changes, pastChange)),
        ),
      ).pipe(Effect.catchTags({ AlreadyExists: Effect.die, BusinessRuleViolation: Effect.die }));
    }),
    unsubscribe: Effect.fnUntraced(function* (id, input) {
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

/** The provider of `Consents`. */
export const consents = Effect.map(dependencies, providerOf);
