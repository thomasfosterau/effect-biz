/** What `AssetFiles` does, over core's `Attachments`. */

import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetFile from "@thomasfosterau/effect-biz/assets/AssetFile";
import type * as AssetFiles from "@thomasfosterau/effect-biz/assets/AssetFiles";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import { refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AssetStores } from "./stores.js";

const refOf = (id: Asset.AssetId) => ({ entityKind: Asset.ENTITY, entityId: id });

/** A file of an asset as a caller sees it, unless it was erased. */
const viewOf = (assetId: Asset.AssetId, { id, file, audit }: Attachments.Attachment) =>
  Option.map(
    file,
    ({ name, contentType, size }) =>
      new AssetFile.AssetFile({ id, assetId, name, contentType, size, audit }),
  );

/** What `AssetFiles` calls. */
export const files = Effect.map(
  Effect.all({ stores: AssetStores, attachments: Attachments.Attachments }, { concurrency: 1 }),
  ({ stores: { assets }, attachments }): AssetFiles.Implementation => {
    /** A file, if it is one of the asset's. */
    const fileOf = Effect.fnUntraced(function* (
      id: Asset.AssetId,
      fileId: Attachments.AttachmentId,
    ) {
      const stored = yield* attachments.get(fileId);
      const isOfAsset = stored.entityKind === Asset.ENTITY && stored.entityId === id;
      return yield* Effect.fromOption(
        isOfAsset ? viewOf(id, stored) : Option.none(),
        () => new BizError.NotFound({ entity: Attachments.ENTITY, id: fileId }),
      );
    });

    /** Refuses a change to the files of an archived asset. */
    const changing = (id: Asset.AssetId, command: string) =>
      Effect.flatMap(assets.get(id), (asset) =>
        refuseIf(
          Audit.isArchived(asset),
          () =>
            new BizError.InvalidTransition({ entity: Asset.ENTITY, id, from: "archived", command }),
        ),
      );

    return {
      add: Effect.fnUntraced(function* (id, upload) {
        yield* changing(id, "add-file");
        const stored = yield* attachments.add({ entity: refOf(id), ...upload });
        return yield* Effect.fromOption(viewOf(id, stored)).pipe(Effect.orDie);
      }),
      list: Effect.fnUntraced(function* (id, request) {
        yield* assets.get(id);
        const page = yield* attachments.list(refOf(id), request);

        return {
          ...page,
          items: Array.getSomes(Array.map(page.items, (each) => viewOf(id, each))),
        };
      }),
      download: Effect.fnUntraced(function* (id, fileId) {
        const file = yield* fileOf(id, fileId);

        return new AssetFile.Download({ file, content: yield* attachments.content(fileId) });
      }),
      remove: Effect.fnUntraced(function* (id, fileId) {
        yield* changing(id, "remove-file");
        yield* fileOf(id, fileId);
        yield* attachments.erase(fileId);
      }),
    };
  },
);
