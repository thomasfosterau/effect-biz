/** Settles the dimensions of a document's lines, for the modules that keep documents. */

import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as DocumentDimensions from "@thomasfosterau/effect-biz/DocumentDimensions";
import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** What of a line its dimensions depend on. */
export interface SettledLine {
  readonly id: string;
  readonly dimensions: DimensionSet.DimensionSet;
  readonly variantId: Option.Option<Product.VariantId>;
  readonly productId?: Option.Option<Product.ProductId>;
}

/** What is settled of a document: its company, type and day, and what it is about. */
export type About = Omit<DocumentDimensions.Request, "lines">;

/** Records of a kind, as what a line or its document is about. */
export const about = (
  entityKind: string,
  ...ids: ReadonlyArray<Option.Option<string>>
): ReadonlyArray<EntityRef.EntityRef> =>
  Array.map(Array.getSomes(ids), (entityId) => ({ entityKind, entityId }));

/** Parties, as what a line or its document is about. */
export const aboutParty = (
  ...ids: ReadonlyArray<Option.Option<Party.PartyId>>
): ReadonlyArray<EntityRef.EntityRef> => about(Party.ENTITY, ...ids);

/**
 * What settles lines, over the layer's service. Those that are as they were
 * `before` stay so. `written` makes a line with other dimensions, and
 * `aboutLine` says what it is about beside its product.
 */
export const settling = Effect.map(
  Effect.service(DocumentDimensions.DocumentDimensions),
  ({ settle }) =>
    <L extends SettledLine>(
      document: About,
      lines: ReadonlyArray<L>,
      written: (line: L, dimensions: DimensionSet.DimensionSet) => L,
      {
        before = [],
        aboutLine = () => ({}),
      }: {
        readonly before?: ReadonlyArray<Pick<L, "id" | "dimensions">>;
        readonly aboutLine?: (line: L) => DocumentDimensions.Sources;
      } = {},
    ) =>
      Effect.map(
        settle({
          ...document,
          lines: Array.map(lines, (line) => ({
            id: line.id,
            dimensions: line.dimensions,
            sources: {
              product: [
                ...about("Variant", line.variantId),
                ...about("Product", line.productId ?? Option.none()),
              ],
              ...aboutLine(line),
            },
            isSettled: Array.some(
              before,
              ({ id, dimensions }) =>
                id === line.id &&
                DimensionSet.keyOf(dimensions) === DimensionSet.keyOf(line.dimensions),
            ),
          })),
        }),
        (settled) => Array.zipWith(lines, settled, written),
      ),
);
