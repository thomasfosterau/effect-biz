/**
 * The service of the files kept with assets, which a provider implements.
 * It is apart from `./Assets`, so that a host that keeps no files needs no
 * `BlobStore`.
 *
 * See {@link AssetFiles} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import type * as Attachments from "../Attachments.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Asset from "./Asset.js";
import * as AssetFile from "./AssetFile.js";
import * as Assets from "./Assets.js";

/** What a read is refused with. */
type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** The service's methods. Each asks for an action of `Assets.actions` on the asset. */
export interface Service {
  /**
   * Keeps a file with an asset that is not archived; one that was disposed of
   * may still get its papers. It takes `asset:update`.
   * A file larger than the host's `Attachments` take is a `ValidationError`.
   */
  readonly add: (
    id: Asset.AssetId,
    input: AssetFile.Upload,
  ) => Effect.Effect<AssetFile.AssetFile, CommandError, CallContext>;
  /** One page of an asset's files, in the order added. It takes `asset:read`. */
  readonly list: (
    id: Asset.AssetId,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<AssetFile.AssetFile>,
    ReadError | BizError.ValidationError,
    CallContext
  >;
  /**
   * A file of an asset with its bytes. It takes `asset:read`. Serve it with
   * `Attachments.downloadHeaders`. Bytes that are not those added are refused
   * (`attachments.checksum-mismatch`).
   */
  readonly download: (
    id: Asset.AssetId,
    fileId: Attachments.AttachmentId,
  ) => Effect.Effect<AssetFile.Download, ReadError | BizError.BusinessRuleViolation, CallContext>;
  /** Deletes a file of an asset for good. It takes `asset:update`. */
  readonly remove: (
    id: Asset.AssetId,
    fileId: Attachments.AttachmentId,
  ) => Effect.Effect<void, CommandError, CallContext>;
}

/**
 * The {@link AssetFiles} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
 * import * as AssetFiles from "@thomasfosterau/effect-biz/assets/AssetFiles";
 *
 * export const keepManual = (id: Asset.AssetId, content: Uint8Array) =>
 *   AssetFiles.AssetFiles.use((files) =>
 *     files.add(id, { name: "Manual.pdf", contentType: "application/pdf", content }),
 *   );
 *
 * console.log(Effect.isEffect(AssetFiles.AssetFiles)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class AssetFiles extends Context.Service<AssetFiles, Service>()(
  "@effect-biz/assets/AssetFiles/AssetFiles",
) {}

/** What a provider writes of {@link AssetFiles}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, Assets.actions);
    return {
      add: Effect.fn("AssetFiles.add")(function* (id, raw) {
        const input = yield* validated(AssetFile.Upload, raw);
        yield* authorize("update", id);
        return yield* provider.add(id, input);
      }),
      list: Effect.fn("AssetFiles.list")(function* (id, request) {
        yield* authorize("read", id);
        return yield* provider.list(id, request);
      }),
      download: Effect.fn("AssetFiles.download")(function* (id, fileId) {
        yield* authorize("read", id);
        return yield* provider.download(id, fileId);
      }),
      remove: Effect.fn("AssetFiles.remove")(function* (id, fileId) {
        yield* authorize("update", id);
        return yield* provider.remove(id, fileId);
      }),
    };
  });
