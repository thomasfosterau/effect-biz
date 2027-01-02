/** What is kept of something under that thing's own id: one row of each at most. */

import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";

/**
 * Keeps one row of each thing, by the thing's id. That there is nothing yet
 * is noted as a read, so that whoever is overtaken by the first to keep
 * something starts again.
 */
export const keptById = <A extends Audit.Audited & { readonly id: string }>(
  entity: string,
  repository: Repository.Port<A, A["id"]>,
) => {
  /** What is kept of each of some things, without those of which nothing is. */
  const among = (ids: ReadonlyArray<A["id"]>) =>
    Effect.tap(repository.getMany(ids), (found) =>
      UnitOfWork.noteReads(
        entity,
        Array.map(
          Array.filter(ids, (id) => !Array.some(found, (each) => each.id === id)),
          (id) => ({ id, version: 0 }),
        ),
      ),
    );
  return {
    ...repository,
    among,
    /** What is kept of one thing, if anything. */
    of: (id: A["id"]) => Effect.map(among([id]), Array.head),
    insert: (next: A) =>
      repository
        .insert(next)
        .pipe(
          Effect.catchTag("AlreadyExists", () =>
            Effect.fail(
              new BizError.ConcurrencyConflict({ entity, id: next.id, expected: 0, actual: 1 }),
            ),
          ),
        ),
  };
};
