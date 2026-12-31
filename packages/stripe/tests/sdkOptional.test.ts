import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";

/**
 * `stripe` is an optional peer, kept only for the types of the
 * SDK-based webhook verifier (`Webhook.constructEvent*`, which runs on an SDK
 * client the program builds): no module loads it at runtime, so a Worker
 * bundle built from any of them never contains the SDK. This walks the
 * runtime import graph of the sources and fails on any path to `stripe`.
 */

const SRC = new URL("../src/", import.meta.url);

/** The modules a source file imports at runtime (`import type` excluded). */
const runtimeImportsOf = (source: string): ReadonlyArray<string> => {
  const statement =
    /^(?:import|export)\s+(type\s+)?([^"';]*?)\s*from\s+"([^"]+)";|^import\s+"([^"]+)";/gms;
  return Array.filterMap(Array.fromIterable(source.matchAll(statement)), (match) => {
    const [, typeOnly, clause = "", from, bare] = match;
    if (bare !== undefined) return Result.succeed(bare);
    if (typeOnly !== undefined || from === undefined) return Result.failVoid;
    // `import { type A, type B } from …` is erased too.
    const named = /^\{([^}]*)\}$/s.exec(clause.trim());
    if (named !== null) {
      const [, inner = ""] = named;
      const specifiers = inner
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
      if (specifiers.every((item) => item.startsWith("type "))) return Result.failVoid;
    }
    return Result.succeed(from);
  });
};

/** `./x.js` relative to `file` → the source path under `src/`, or the package name. */
const resolve = (file: string, specifier: string): string => {
  if (!specifier.startsWith(".")) return specifier;
  const url = new URL(specifier.replace(/\.js$/, ".ts"), new URL(file, SRC));
  return url.pathname.slice(SRC.pathname.length);
};

/** Where a walk stands: the trail to the target once found, and the files already read. */
interface Walk {
  readonly path: Option.Option<ReadonlyArray<string>>;
  readonly seen: HashSet.HashSet<string>;
}

/** Reads a source file, by its path from `src/`. */
const readSource = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.readFileString(yield* path.fromFileUrl(new URL(file, SRC)));
});

type Walking = Effect.Effect<
  Walk,
  PlatformError.PlatformError | PlatformError.BadArgument,
  FileSystem.FileSystem | Path.Path
>;

const reaches = (entry: string, target: string) => {
  const walk = (
    file: string,
    trail: ReadonlyArray<string>,
    seen: HashSet.HashSet<string>,
  ): Walking => {
    if (file === target) return Effect.succeed({ path: Option.some(trail), seen });
    if (HashSet.has(seen, file) || !file.endsWith(".ts")) {
      return Effect.succeed({ path: Option.none(), seen });
    }
    return Effect.flatMap(readSource(file), (source) => {
      const start: Walk = { path: Option.none(), seen: HashSet.add(seen, file) };
      return Effect.reduce(
        runtimeImportsOf(source),
        () => start,
        (state, specifier) => {
          if (Option.isSome(state.path)) return Effect.succeed(state);
          const next = resolve(file, specifier);
          return walk(next, [...trail, next], state.seen);
        },
      );
    });
  };
  return Effect.map(walk(entry, [entry], HashSet.empty()), ({ path }) => path);
};

/** Every module in `src/`, each an entry point. */
const entryPoints = Effect.fn("entryPoints")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fs.readDirectory(yield* path.fromFileUrl(SRC));

  return Array.filter(names, (name) => name.endsWith(".ts"));
});

layer(NodeServices.layer)("the stripe SDK is optional", (it) => {
  it.effect("follows runtime imports, and skips type-only ones", () =>
    Effect.gen(function* () {
      // The walk reaches a package a module loads (Distilled's operations)…
      const distilled = yield* reaches("Customer.ts", "@distilled.cloud/stripe/stripe");
      expect(Option.isSome(distilled)).toBe(true);
      // …and not one it imports for types alone: the webhook verifier's `stripe`.
      expect(yield* readSource("Webhook.ts")).toContain('import type Stripe from "stripe";');
    }),
  );

  it.effect("is never loaded at runtime from any entry point", () =>
    Effect.gen(function* () {
      const entries = yield* entryPoints();
      expect(entries).toEqual(expect.arrayContaining(["index.ts", "StripeHttp.ts", "Webhook.ts"]));
      expect(entries).not.toContain("Stripe.ts");
      const leaks = yield* Effect.forEach(entries, (entry) => reaches(entry, "stripe"), {
        concurrency: 8,
      });
      expect(Array.getSomes(leaks)).toEqual([]);
    }),
  );
});
