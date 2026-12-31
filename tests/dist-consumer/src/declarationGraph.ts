/**
 * The `.d.ts` graph of a package's `dist/`, shared by the declaration checks
 * (`declarationsFreeOfSdk.ts`, `distilledDeclarations.ts`): the module
 * specifiers a declaration file names, and every declaration file reachable
 * from an entry point through the local declaration chunks.
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { distOf } from "./dist.ts";

/** The declaration graph of one package. */
export interface DeclarationGraph {
  /** Every module specifier a declaration file names: imports, re-exports, `import()` types, references. */
  readonly specifiersIn: (file: string) => ReadonlyArray<string>;
  /** Every declaration file reachable from `entry` through local chunks, `entry` included. */
  readonly reachableFrom: (entry: string) => ReadonlyArray<string>;
  /** The declaration file of every entry in the package's `exports`. */
  readonly entries: ReadonlyArray<string>;
}

/** `./x.js` in a declaration chunk is the `./x.d.ts` beside it. */
const declarationOf = (specifier: string): string => specifier.slice(2).replace(/\.js$/, ".d.ts");

/**
 * What the checks read from a package manifest: its `exports` map, whose
 * entries name their declarations (vite.package.ts derives the pack entries
 * from it).
 */
const Manifest = Schema.Struct({
  exports: Schema.Record(Schema.String, Schema.Struct({ types: Schema.String })),
});

/** The declaration graph of `packages/<directory>/dist/`. */
export const graphOf = Effect.fn("graphOf")(function* (directory: string) {
  const { read, manifest } = yield* distOf(directory, ".d.ts", Manifest);

  const specifiersIn = (file: string): ReadonlyArray<string> => {
    // Doc comments keep their `@example` imports, which a consumer never
    // resolves; `/// <reference>` directives are line comments, and kept.
    const source = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
    return [
      ...source.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/g),
      ...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
      ...source.matchAll(/\/\/\/\s*<reference\s+(?:types|path)="([^"]+)"/g),
    ].map((match) => match[1] ?? "");
  };
  /**
   * Walk `reached` from position `index` on: `reached` grows while it is
   * walked (a worklist), each file appended once, in discovery order.
   */
  const walk = (reached: ReadonlyArray<string>, index: number): ReadonlyArray<string> =>
    Option.match(Array.get(reached, index), {
      onNone: () => reached,
      onSome: (file) =>
        walk(
          Array.reduce(
            Array.map(
              Array.filter(specifiersIn(file), (item) => item.startsWith("./")),
              declarationOf,
            ),
            reached,
            (acc, next) => (Array.contains(acc, next) ? acc : Array.append(acc, next)),
          ),
          index + 1,
        ),
    });
  const reachableFrom = (entry: string): ReadonlyArray<string> => walk([entry], 0);
  const entries = Array.map(Record.values(manifest.exports), (target) =>
    target.types.replace("./dist/", ""),
  );
  const graph: DeclarationGraph = { specifiersIn, reachableFrom, entries };
  return graph;
});
