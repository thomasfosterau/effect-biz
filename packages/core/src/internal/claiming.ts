/** What a table's unique key does, for a repository in memory. */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Audit from "../Audit.js";
import * as Memory from "../Memory.js";
import type * as Repository from "../Repository.js";

/**
 * Lets one entity have each of its keys: an insert whose key is taken is a
 * `ConcurrencyConflict`, as it is of a table, so the command runs again and
 * finds the other.
 */
export const claiming = <A extends Audit.Audited, K extends string>(
  entity: string,
  keysOf: (row: A) => string | ReadonlyArray<string>,
  repository: Pick<Repository.Port<A, K>, "insert">,
) =>
  Effect.map(Memory.makeStore<string, Audit.Audited>(), (claims) => ({
    insert: (row: A) =>
      Effect.andThen(
        repository.insert(row),
        Effect.forEach(
          Arr.ensure(keysOf(row)),
          (id) =>
            Memory.put(claims, {
              entity,
              id,
              expected: 0,
              row: { id: row.id, audit: row.audit },
            }),
          { concurrency: 1, discard: true },
        ),
      ),
  }));
