/**
 * Rows that one unit of work reads and changes. A transaction does not read
 * what it has written, so what changes a row twice changes it here, and it is
 * written once, at the end.
 */

import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import { type Happened, type documents } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Ref from "effect/Ref";

interface Held<A> {
  /** The row as it is stored; `None` for a new one. */
  readonly stored: Option.Option<A>;
  /** The row as it is to be. */
  readonly next: A;
  /** What happened to it. */
  readonly events: ReadonlyArray<Happened>;
}

/** The rows of one kind that a unit of work has in hand. */
export const shelfFor = <A extends Audit.Audited, K extends A["id"] & string>(
  store: Pick<ReturnType<typeof documents<A, K>>, "insert" | "save">,
) =>
  Effect.map(Ref.make(HashMap.empty<string, Held<A>>()), (held) => ({
    /** Takes rows in hand; one that is there already stays as it was changed. */
    take: (rows: ReadonlyArray<A>) =>
      Ref.update(held, (all) =>
        Array.reduce(rows, all, (taken, row) =>
          HashMap.has(taken, row.id)
            ? taken
            : HashMap.set(taken, row.id, { stored: Option.some(row), next: row, events: [] }),
        ),
      ),
    /** Every row in hand, as it is now. */
    all: Effect.map(Ref.get(held), (all) =>
      Array.map(Array.fromIterable(HashMap.values(all)), ({ next }) => next),
    ),
    /** A row in hand, as it is now. */
    get: (id: K) =>
      Effect.map(Ref.get(held), (all) => Option.map(HashMap.get(all, id), ({ next }) => next)),
    /** Rows as they are now, for rows as they were. */
    latest: (rows: ReadonlyArray<A>) =>
      Effect.map(Ref.get(held), (all) =>
        Array.map(rows, (row) =>
          Option.match(HashMap.get(all, row.id), { onNone: () => row, onSome: ({ next }) => next }),
        ),
      ),
    /** Changes a row, or adds one. */
    put: (next: A, events: ReadonlyArray<Happened> = []) =>
      Ref.update(held, (all) =>
        HashMap.modifyAt(all, next.id, (there) =>
          Option.some(
            Option.match(there, {
              onNone: () => ({ stored: Option.none(), next, events }),
              onSome: (before) => ({ ...before, next, events: [...before.events, ...events] }),
            }),
          ),
        ),
      ),
    /**
     * Writes what changed, once each, in the order of their ids: two units of
     * work that change the same rows then wait for each other, never both.
     */
    write: Effect.gen(function* () {
      const rows = Array.sort(
        Array.fromIterable(HashMap.values(yield* Ref.get(held))),
        O.mapInput(O.String, ({ next }: Held<A>) => next.id),
      );
      yield* Effect.forEach(
        rows,
        Effect.fnUntraced(function* ({ stored, next, events }) {
          const written = yield* Option.match(stored, {
            onNone: () => store.insert({ next, events }),
            onSome: (current) => store.save(current, { next, events }),
          });
          const settled: Held<A> = { stored: Option.some(written), next: written, events: [] };
          yield* Ref.update(held, HashMap.set(next.id, settled));
        }),
        { concurrency: 1, discard: true },
      );
    }),
  }));
