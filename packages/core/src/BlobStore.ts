/**
 * Where the contents of files are kept: a port the host fills with an adapter
 * over S3, R2, a file system or whatever else it stores files in.
 *
 * `./Attachments` keeps everything known about a file in the database and
 * only its bytes here, under a key it makes itself (`<tenant id>/<attachment
 * id>`), so a key never holds anything a user typed. An adapter keeps three
 * promises, which `./Testing`'s `blobStoreContract` checks: `put` replaces
 * what the key held, `get` returns the bytes exactly or `None`, and `delete`
 * of a key that holds nothing succeeds. It fails only with `Unavailable`.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as BizError from "./BizError.js";

/** A file's bytes, and what is known of them, for the store to keep or check. */
export interface Blob {
  /** The bytes. */
  readonly content: Uint8Array;
  /** Their media type, as the uploader gave it: `"image/png"`. */
  readonly contentType: string;
  /** How many there are. */
  readonly size: number;
  /** Their SHA-256, in lower-case hex. */
  readonly checksum: string;
}

/** The port over the host's file storage. */
export class BlobStore extends Context.Service<
  BlobStore,
  {
    /** Stores a blob under a key, in place of any there. */
    readonly put: (key: string, blob: Blob) => Effect.Effect<void, BizError.Unavailable>;
    /** The bytes under a key; `None` when it holds nothing. */
    readonly get: (key: string) => Effect.Effect<Option.Option<Uint8Array>, BizError.Unavailable>;
    /** Deletes what a key holds, for good. A key that holds nothing is no failure. */
    readonly delete: (key: string) => Effect.Effect<void, BizError.Unavailable>;
  }
>()("@effect-biz/BlobStore/BlobStore") {}

/**
 * A {@link BlobStore} in memory, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
 *
 * const program = Effect.gen(function* () {
 *   const blobs = yield* BlobStore.BlobStore;
 *   const content = new TextEncoder().encode("hello");
 *   const checksum = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
 *   yield* blobs.put("greeting", { content, contentType: "text/plain", size: content.length, checksum });
 *   const stored = yield* blobs.get("greeting");
 *   yield* blobs.delete("greeting");
 *   const deleted = yield* blobs.get("greeting");
 *   return [Option.map(stored, (bytes) => new TextDecoder().decode(bytes)), Option.isNone(deleted)];
 * });
 *
 * console.log(Effect.runSync(program.pipe(Effect.provide(BlobStore.layerMemory)))); // [Some("hello"), true]
 * ```
 */
export const layerMemory: Layer.Layer<BlobStore> = Layer.effect(
  BlobStore,
  Effect.map(Ref.make(HashMap.empty<string, Uint8Array>()), (stored) =>
    BlobStore.of({
      // Copied both ways: a caller may go on to change its own array.
      put: (key, { content }) =>
        Ref.update(stored, (blobs) => HashMap.set(blobs, key, content.slice())),
      get: (key) =>
        Effect.map(Ref.get(stored), (blobs) =>
          Option.map(HashMap.get(blobs, key), (content) => content.slice()),
        ),
      delete: (key) => Ref.update(stored, HashMap.remove(key)),
    }),
  ),
);
