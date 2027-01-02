/** What `Delegations` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import { lifecycleTools } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as Delegation from "@thomasfosterau/effect-biz/workflow/Delegation";
import type * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import { Delegating } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { WorkflowStores } from "./stores.js";

const dependencies = Effect.all(
  { repository: WorkflowStores.from("delegations"), tools: lifecycleTools },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  tools: { unitOfWork, recorder, ids },
}: Effect.Success<typeof dependencies>): Delegations.Implementation => ({
  create: Effect.fnUntraced(function* (fields) {
    const delegation = new Delegation.Delegation({
      ...fields,
      id: yield* Effect.provideService(Id.generate(Delegation.DelegationId), Id.IdGenerator, ids),
      audit: yield* Audit.created,
    });
    const { id, from, to, audit } = delegation;
    yield* UnitOfWork.within(
      unitOfWork,
      Effect.andThen(
        repository.insert(delegation),
        recorder.record(
          ApprovalEvent.Delegated.of({
            aggregate: { kind: Delegation.ENTITY, id, version: audit.version },
            payload: { delegationId: id, from, to },
          }),
        ),
      ),
    ).pipe(Effect.catchTag("AlreadyExists", Effect.die));

    return delegation;
  }),
  approverOf: (id) => Effect.map(repository.get(id), ({ from }) => from),
  end: Effect.fnUntraced(function* (id, version) {
    const command = new Delegating.End({ now: yield* DateTime.now });
    return yield* UnitOfWork.within(
      unitOfWork,
      repository.execute(Delegating.aggregate, id, command, version),
    ).pipe(
      Effect.provideService(EventRecorder.EventRecorder, recorder),
      Effect.catchTag("AlreadyExists", Effect.die),
    );
  }),
  find: (query, request) => repository.find(query, request),
});

/** What `Delegations` calls. */
export const delegations = Effect.map(dependencies, serviceOf);
