/**
 * What consents do about other modules' events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link absorbMerged} for an example.
 *
 * @module
 */

import { partiesAs } from "../party/internal/reading.js";
import { crmLookUp } from "./internal/lookUp.js";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import { CrmStores, type WithoutCrm } from "./internal/stores.js";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Consent from "@thomasfosterau/effect-biz/crm/Consent";
import * as ConsentEvent from "@thomasfosterau/effect-biz/crm/ConsentEvent";
import { ConsentCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";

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
 * import { Effect } from "effect";
 * import * as ConsentSubscriber from "@thomasfosterau/effect-biz-orm/crm/ConsentSubscriber";
 *
 * // Give them to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([ConsentSubscriber.absorbMerged], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const absorbMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutCrm<Parties.Parties> | EventRecorder.EventRecorder>
> = Subscriber.make("crm.absorb-merged-consents", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const consents = yield* CrmStores.from("consents");
    const parties = yield* partiesAs(crmLookUp);
    const recorder = yield* EventRecorder.EventRecorder;
    const { id: partyId } = yield* parties.get(payload.partyId);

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
).pipe(CrmStores.provide);
