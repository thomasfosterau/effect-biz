/**
 * The installed `@distilled.cloud/stripe`, as the resource-module generator
 * reads it: its operations module, the declarations beside it (for type
 * names and docs) and its version. Shared by `generate-resources.ts` and
 * `tests/resources.test.ts`, so both plan from the same input.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import * as Distilled from "@distilled.cloud/stripe/stripe";

const Manifest = Schema.Struct({
  name: Schema.Literal("@distilled.cloud/stripe"),
  version: Schema.String,
});

/**
 * An operation of `@distilled.cloud/stripe/stripe`: a function that also
 * carries its schemas as `.input` / `.output`.
 */
export type Operation = ((...args: ReadonlyArray<never>) => object) & {
  readonly input: WithAst;
  readonly output: WithAst;
};

/** A value that module exports: an {@link Operation}, or a tagged error class. */
export type Exported = Operation | (abstract new (...args: ReadonlyArray<never>) => object);

/** A schema, as Distilled's operations expose theirs (`.input` / `.output`). */
export interface WithAst {
  readonly ast: SchemaAST.AST;
}

/** The installed Distilled Stripe package. */
export interface Installed {
  /** `@distilled.cloud/stripe/stripe`, the generated operations. */
  readonly module: Readonly<Record<string, Exported>>;
  /** `lib/services/stripe.d.ts`, the declarations of that module. */
  readonly declarations: string;
  /** The package version (`1.0.0-rc.15`). */
  readonly version: string;
}

/** Reads a file of the installed package, by its path from the entry point (`lib/index.js`). */
const read = Effect.fnUntraced(function* (relative: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entry = import.meta.resolve("@distilled.cloud/stripe");
  return yield* fs.readFileString(yield* path.fromFileUrl(new URL(relative, entry)));
});

/** The installed package's version. It exports no `./package.json`, so the manifest is read beside its entry point. */
export const installedVersion = read("../package.json").pipe(
  Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Manifest))),
  Effect.map(({ version }) => version),
);

/** Read the installed package. */
export const installed = Effect.fn("installed")(function* () {
  const result: Installed = {
    module: Distilled,
    declarations: yield* read("./services/stripe.d.ts"),
    version: yield* installedVersion,
  };

  return result;
});
