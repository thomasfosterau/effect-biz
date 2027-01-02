/** What `ImportReferences` does, over the stores. */

import * as ImportReference from "@thomasfosterau/effect-biz/imports/ImportReference";
import type * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
import { fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { ImportsStores } from "./stores.js";
import type { ReferenceRow } from "./tables.js";

/** A cross-reference without the digest, which is nobody else's business. */
const referenceOf = (row: ReferenceRow) => {
  const { digest: _, ...fields } = fieldsOf(row);
  return new ImportReference.ImportReference(fields);
};

/** What `ImportReferences` calls. */
export const references = Effect.map(
  ImportsStores,
  ({ references: repository }): ImportReferences.Implementation => ({
    find: ({ sort = [], ...query }, request) =>
      Effect.map(
        repository.find({ ...query, sort: Array.map(sort, (each) => ({ ...each })) }, request),
        ({ items, nextCursor }) => ({
          items: Array.map(items, referenceOf),
          nextCursor,
        }),
      ),
  }),
);
