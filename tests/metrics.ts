/** How the suites read a counter: from a registry of the case's own, as the default one is the process's. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";

/**
 * Runs `effect` with a metric registry of its own, and returns what it
 * counted under `name`: the attributes of each series, and its count.
 */
export const countsOf = <A, E, R>(
  name: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<ReadonlyArray<readonly [Metric.Metric.AttributeSet, number | bigint]>, E, R> =>
  Effect.andThen(effect, Metric.snapshot).pipe(
    Effect.map((snapshots) =>
      Array.flatMap(snapshots, (snapshot) =>
        snapshot.id === name && snapshot.type === "Counter"
          ? [[snapshot.attributes ?? {}, snapshot.state.count] as const]
          : [],
      ),
    ),
    Effect.provideService(Metric.MetricRegistry, new globalThis.Map()),
  );
