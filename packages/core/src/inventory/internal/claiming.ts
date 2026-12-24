/** What a table's unique key does, for a repository in memory. */

import * as Effect from "effect/Effect";
import type * as Audit from "../../Audit.js";
import * as Memory from "../../Memory.js";
import type * as Repository from "../../Repository.js";

/**
 * Lets one entity have each key: an insert whose key is taken is a
 * `ConcurrencyConflict`, as it is of a table, so the command runs again and
 * finds the other.
 */
export const claiming = <A extends Audit.Audited, K extends string>(
  entity: string,
  keyOf: (row: A) => string,
  repository: Pick<Repository.Port<A, K>, "insert">,
) =>
  Effect.map(Memory.makeStore<string, Audit.Audited>(), (claims) => ({
    insert: (row: A) =>
      Effect.andThen(
        repository.insert(row),
        Memory.put(claims, {
          entity,
          id: keyOf(row),
          expected: 0,
          row: { id: row.id, audit: row.audit },
        }),
      ),
  }));
