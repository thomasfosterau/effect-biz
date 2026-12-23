/**
 * The emitted-bundle half of the "the `stripe` SDK is optional" guarantee
 * (the source half is `packages/payments-stripe/tests/sdkOptional.test.ts`).
 *
 * Walks the runtime import graph of `packages/payments-stripe/dist/` from
 * every published entry point and fails if any entry can reach `stripe` —
 * through a static `import` / `export … from`, a bare `import "…"`, a dynamic
 * `import("…")` or a `require("…")`, in the entry or in any chunk it pulls in.
 * No entry loads it: the
 * optional peer only types the SDK-based webhook verifier. A Worker bundle
 * built from any entry therefore never contains the SDK.
 *
 * Run by this package's `check` task after the type check, against the fresh
 * `dist/` its build edges produce.
 */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import { distOf, report, runCheck } from "./dist.ts";

const SDK = "stripe";

/** Every module specifier a bundled file loads at runtime. */
const specifiersOf = (source: string): ReadonlyArray<string> => {
  // Doc comments keep their `@example` imports (`import Stripe from "stripe"`),
  // which load nothing.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return [
    ...code.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/g),
    ...code.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g),
  ].map((match) => match[1] ?? "");
};

const isSdk = (specifier: string): boolean => specifier === SDK || specifier.startsWith(`${SDK}/`);

/** Where a depth-first walk stands: the path it found, if any, and the files it has read. */
interface Walk {
  readonly found: ReadonlyArray<string> | undefined;
  readonly seen: ReadonlyArray<string>;
}

/** The path from `entry` through local chunks to a module `isTarget` names, if there is one. */
const pathTo = (
  read: (file: string) => string,
  entry: string,
  isTarget: (specifier: string) => boolean,
): ReadonlyArray<string> | undefined => {
  /** Follow `specifier` from the file `trail` ends at, unless a path is already found. */
  const step = (state: Walk, specifier: string, trail: ReadonlyArray<string>): Walk => {
    if (state.found !== undefined) return state;
    if (isTarget(specifier)) return { found: [...trail, specifier], seen: state.seen };
    return specifier.startsWith("./")
      ? walk(specifier.slice(2), [...trail, specifier.slice(2)], state.seen)
      : state;
  };
  /** Read `file` (once) and follow its specifiers in order, stopping at the first path found. */
  const walk = (file: string, trail: ReadonlyArray<string>, seen: ReadonlyArray<string>): Walk =>
    Arr.contains(seen, file)
      ? { found: undefined, seen }
      : Arr.reduce(
          specifiersOf(read(file)),
          { found: undefined, seen: Arr.append(seen, file) },
          (state: Walk, specifier) => step(state, specifier, trail),
        );
  return walk(entry, [entry], []).found;
};

/**
 * What the check reads from the package manifest: its `exports` map
 * (vite.package.ts derives the pack entries from it), each entry naming its
 * bundle.
 */
const Manifest = Schema.Struct({
  exports: Schema.Record(Schema.String, Schema.Struct({ default: Schema.String })),
});

const check = Effect.gen(function* () {
  const { read, manifest } = yield* distOf("payments-stripe", ".js", Manifest);
  const entries = Arr.map(R.values(manifest.exports), (target) =>
    target.default.replace("./dist/", ""),
  );
  const leaks = entries
    .map((entry) => pathTo(read, entry, isSdk))
    .filter((trail) => trail !== undefined);
  // Sanity: the walk follows chunks, so it must reach Distilled's operations
  // from a resource module; a walker that found nothing would pass vacuously.
  const walks =
    pathTo(read, "Customer.js", (specifier) => specifier === "@distilled.cloud/stripe/stripe") !==
    undefined;
  yield* report(
    [
      ...leaks.map((trail) => `stripe reachable at runtime: ${trail.join(" -> ")}`),
      ...(walks ? [] : ["sanity check failed: Customer.js reaches no Distilled module"]),
      ...(entries.length < 2 ? [`sanity check failed: only ${entries.length} entries`] : []),
    ],
    `stripe SDK optional: none of ${entries.length} entries loads it`,
  );
});

runCheck(check);
