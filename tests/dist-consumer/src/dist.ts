/**
 * The files of a package's `dist/`, read once through `FileSystem`, for the
 * checks that walk them.
 */

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

/** A check found a problem in the emitted files. */
export class CheckFailed extends Schema.TaggedError<
  CheckFailed,
  { readonly brand: unique symbol }
>()("CheckFailed", { message: Schema.String }) {}

/** The directory of `packages/<directory>/`. */
export const packageDirectory = Effect.fn("packageDirectory")(function* (directory: string) {
  const path = yield* Path.Path;
  return yield* path.fromFileUrl(new URL(`../../../packages/${directory}/`, import.meta.url));
});

/** The manifest of `packages/<directory>/`, decoded with `schema`. */
export const manifestOf = Effect.fn("manifestOf")(function* <A>(
  directory: string,
  schema: Schema.Codec<A, unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs.readFileString(
    path.join(yield* packageDirectory(directory), "package.json"),
  );
  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text);
});

/** The manifest of `packages/<directory>/`, and the text of every `suffix` file in its `dist/`. */
export const distOf = Effect.fn("distOf")(function* <A>(
  directory: string,
  suffix: string,
  schema: Schema.Codec<A, unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manifest = yield* manifestOf(directory, schema);
  const dist = path.join(yield* packageDirectory(directory), "dist");
  const names = Array.filter(yield* fs.readDirectory(dist, { recursive: true }), (name) =>
    name.endsWith(suffix),
  );
  const files = Record.fromEntries(
    yield* Effect.forEach(
      names,
      (name) =>
        Effect.map(fs.readFileString(path.join(dist, name)), (text) => [name, text] as const),
      { concurrency: 16 },
    ),
  );

  /** The text of a file, or a defect when `dist/` has no such file. */
  const read = (file: string): string => {
    const text = files[file];
    if (text === undefined) throw new CheckFailed({ message: `${directory}/dist has no ${file}` });
    return text;
  };
  return { read, manifest };
});

/** Fails with `failures`, one per line, or prints `success` when there is none. */
export const report = (failures: ReadonlyArray<string>, success: string) =>
  Array.match(failures, {
    onEmpty: () => Console.log(success),
    onNonEmpty: (messages) => Effect.fail(new CheckFailed({ message: messages.join("\n") })),
  });

/** Runs a check at its entry point: a failure prints itself and exits 1. */
export const runCheck = <E>(check: Effect.Effect<void, E, NodeServices.NodeServices>): void =>
  NodeRuntime.runMain(check.pipe(Effect.provide(NodeServices.layer)));
