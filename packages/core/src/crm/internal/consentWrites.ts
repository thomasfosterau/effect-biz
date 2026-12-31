import * as Actor from "../../Actor.js";
import * as Audit from "../../Audit.js";
import * as EventRecorder from "../../EventRecorder.js";
import type * as Party from "../../party/Party.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Consent from "../Consent.js";
import * as ConsentEvent from "../ConsentEvent.js";
import * as ConsentRepository from "../ConsentRepository.js";
import * as Commands from "./consents.js";

/** A change before the actor who records it is known. */
export type Given = Pick<Consent.Change, "status" | "basis" | "source" | "wordingVersion" | "at">;

const dependencies = Effect.all(
  {
    consents: Effect.service(ConsentRepository.ConsentRepository),
    recorder: Effect.service(EventRecorder.EventRecorder),
  },
  { concurrency: 1 },
);

/** How `./Consents` and `./Leads` change a party's consent on a channel, creating it when there is none. The caller authorises it and opens the transaction. */
export const writes = Effect.map(dependencies, ({ consents, recorder }) => {
  const write = Effect.fnUntraced(function* (
    partyId: Party.PartyId,
    channel: Consent.Channel,
    given: Array.NonEmptyReadonlyArray<Given>,
    commandOf: (
      changes: Array.NonEmptyReadonlyArray<Consent.Change>,
    ) => Commands.Apply | Commands.Record,
  ) {
    const id = Consent.consentIdOf(partyId, channel);
    const { id: by } = yield* Actor.current;
    const changes = Array.map(given, (each) => new Consent.Change({ ...each, by }));
    const stored = yield* consents.getMany([id]);
    if (Array.isReadonlyArrayNonEmpty(stored)) {
      return yield* consents
        .execute(Commands.aggregate, id, commandOf(changes))
        .pipe(Effect.provideService(EventRecorder.EventRecorder, recorder));
    }
    const { state, deciding } = Commands.recorded(changes);
    const audit = yield* Audit.created;
    const consent = new Consent.Consent({ id, partyId, channel, ...state, audit });
    yield* consents.insert(consent);
    const { status, basis, source } = deciding;
    yield* recorder.record(
      ConsentEvent.Changed.of({
        aggregate: { kind: Consent.ENTITY, id, version: audit.version },
        payload: { partyId, channel, status, basis, source },
      }),
    );

    return consent;
  });

  return {
    /** Grants or withdraws as of now. */
    apply: (partyId: Party.PartyId, channel: Consent.Channel, change: Given) =>
      write(partyId, channel, [change], ([only]) => new Commands.Apply({ change: only })),
    /** Adds changes made before: the consent is what all of its changes come to. */
    record: (
      partyId: Party.PartyId,
      channel: Consent.Channel,
      changes: Array.NonEmptyReadonlyArray<Given>,
    ) => write(partyId, channel, changes, (all) => new Commands.Record({ changes: all })),
  };
});
