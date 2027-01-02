/** What `Segments` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import { CrmStores } from "./stores.js";
import type * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { evaluator } from "./evaluate.js";
import { SegmentCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import * as Segment from "@thomasfosterau/effect-biz/crm/Segment";
import * as SegmentEvent from "@thomasfosterau/effect-biz/crm/SegmentEvent";

const dependencies = Effect.all(
  {
    segments: CrmStores.from("segments"),
    consents: CrmStores.from("consents"),
    opportunities: CrmStores.from("opportunities"),
    lastOrders: Effect.service(LastOrders.LastOrders),
    parties: Effect.service(PartyRepository.PartyRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

const providerOf = ({
  segments,
  consents,
  opportunities,
  lastOrders,
  parties,
  profiles,
  unitOfWork,
  recorder,
  ids,
}: Effect.Success<typeof dependencies>): Segments.Implementation => {
  const evaluate = evaluator({ consents, opportunities, lastOrders, parties, profiles });

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** Runs a segment's own command; the caller opens the transaction. */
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
    create: Effect.fnUntraced(function* ({ name, description, criteria, requiresConsent }) {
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
    get: Effect.fnUntraced(function* (id) {
      return yield* segments.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* segments.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* transact(execute(id, new Commands.Update({ input }), version));
    }),
    addMembers: Effect.fnUntraced(function* (id, partyIds, version) {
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
    removeMembers: Effect.fnUntraced(function* (id, remove, version) {
      return yield* transact(execute(id, new Commands.ChangeMembers({ add: [], remove }), version));
    }),
    archive: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
    evaluate: Effect.fnUntraced(function* (id, options, request) {
      const { definition, requiresConsent } = yield* segments.get(id);
      const channels = [
        ...Option.toArray(requiresConsent),
        ...Array.fromNullishOr(options?.consent),
      ];
      return yield* evaluate(definition, channels, request);
    }),
    preview: Effect.fnUntraced(function* (criteria, options, request) {
      return yield* evaluate(
        new Segment.Dynamic({ criteria }),
        Array.fromNullishOr(options?.consent),
        request,
      );
    }),
  };
};

/** The provider of `Segments`. */
export const segments = Effect.map(dependencies, providerOf);
