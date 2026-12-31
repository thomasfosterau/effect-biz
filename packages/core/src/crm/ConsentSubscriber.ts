/**
 * What consents do about other modules' events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link absorbMerged} for an example.
 *
 * @module
 */

import * as Actor from "../Actor.js";
import * as Audit from "../Audit.js";
import * as EventRecorder from "../EventRecorder.js";
import * as Subscriber from "../Subscriber.js";
import * as PartyEvent from "../party/PartyEvent.js";
import * as PartyRepository from "../party/PartyRepository.js";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Consent from "./Consent.js";
import * as ConsentEvent from "./ConsentEvent.js";
import * as ConsentRepository from "./ConsentRepository.js";
import * as Commands from "./internal/consents.js";

/**
 * Adds the consents of parties that were merged (`party.merged`) to those of
 * the party that has replaced them. A withdrawal by any of them stands, even
 * if another agreed later: only the survivor's own express consent, given
 * after the merge, ends it. The merged parties' records stay, as evidence.
 *
 * Until it has run, a withdrawal the merged party made is not yet the
 * survivor's, so run the dispatcher before a mailing that follows a merge.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
 * import * as ConsentRepository from "@thomasfosterau/effect-biz/crm/ConsentRepository";
 * import * as ConsentSubscriber from "@thomasfosterau/effect-biz/crm/ConsentSubscriber";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       ConsentRepository.layerMemory,
 *       PartyRepository.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 *
 * const subscriber = Effect.runSync(ConsentSubscriber.absorbMerged.pipe(Effect.provide(layer)));
 * console.log(subscriber.name, subscriber.types); // "crm.absorb-merged-consents" ["party.merged"]
 * ```
 */
export const absorbMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | ConsentRepository.ConsentRepository
    | PartyRepository.PartyRepository
    | EventRecorder.EventRecorder
  >
> = Subscriber.make("crm.absorb-merged-consents", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const consents = yield* ConsentRepository.ConsentRepository;
    const parties = yield* PartyRepository.PartyRepository;
    const recorder = yield* EventRecorder.EventRecorder;
    const { id: partyId } = yield* PartyRepository.survivorOf(parties, payload.partyId);

    /** Settles one channel of every party in the merge. */
    const settle = Effect.fnUntraced(function* (channel: Consent.Channel) {
      const merged = yield* consents.getMany(
        Array.map(payload.mergedIds, (each) => Consent.consentIdOf(each, channel)),
      );
      if (!Array.isReadonlyArrayNonEmpty(merged)) return;
      const state = Array.reduce(
        Array.tailNonEmpty(merged),
        Commands.stateOfConsent(Array.headNonEmpty(merged)),
        Commands.combined,
      );
      const { status, basis } = state;
      const at = yield* DateTime.now;
      const { id: by } = yield* Actor.current;
      const id = Consent.consentIdOf(partyId, channel);
      const stored = yield* consents.getMany([id]);
      if (Array.isReadonlyArrayNonEmpty(stored)) {
        yield* consents.execute(Commands.aggregate, id, new Commands.Absorb({ ...state, at, by }));
        return;
      }
      const audit = yield* Audit.created;
      const changes = Commands.withMerge(state, { at, by });
      yield* consents.insert(
        new Consent.Consent({ id, partyId, channel, status, basis, changes, audit }),
      );
      yield* recorder.record(
        ConsentEvent.Changed.of({
          aggregate: { kind: Consent.ENTITY, id, version: audit.version },
          payload: { partyId, channel, status, basis, source: Commands.MERGE_SOURCE },
        }),
      );
    });

    yield* Effect.forEach(Consent.Channel.literals, settle, { concurrency: 1, discard: true });
  }),
);
