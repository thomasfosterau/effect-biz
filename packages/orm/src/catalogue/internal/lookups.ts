/** What a product is found by: rows of a table of its own, and conditions on them. */

import * as Barcode from "@thomasfosterau/effect-biz/catalogue/Barcode";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as LookupTable from "../../internal/lookupTable.js";

/** What an option's lookup is qualified by is its attribute. */
type Lookup = LookupTable.Lookup<
  "barcode" | "category" | "component" | "option" | "sku" | "text" | "variant"
>;

const lookup = (kind: Lookup["kind"], value: string, qualifier = ""): Lookup => ({
  kind,
  qualifier,
  value,
});

/** What `search` looks in: a product's names, and its variants' SKUs, in lower case. */
const searchText = ({ name, translations, variants }: Product.Product): string =>
  [
    name,
    ...Array.flatMap(Record.values(translations), (each) => Array.fromNullishOr(each.name)),
    ...Array.getSomes(Array.map(variants, ({ sku }) => sku)),
  ]
    .join("\n")
    .toLowerCase();

/** Everything a product is found by. No SKU, barcode or variant is another product's. */
export const lookupsOf = (product: Product.Product): ReadonlyArray<Lookup> => [
  lookup("text", searchText(product)),
  ...Array.map(Option.toArray(product.categoryId), (id) => lookup("category", id)),
  ...Array.flatMap(product.variants, ({ id, sku, barcodes }) => [
    lookup("variant", id),
    ...Array.map(Option.toArray(sku), (each) => lookup("sku", Product.skuKey(each))),
    ...Array.map(barcodes, ({ value }) => lookup("barcode", Barcode.keyOf(value))),
  ]),
  ...Array.dedupeWith(
    [
      ...Array.flatMap(product.variants, ({ options }) =>
        Array.map(options, ({ attributeId, value }) => lookup("option", value, attributeId)),
      ),
      ...Array.flatMap(Option.toArray(product.kit), ({ components }) =>
        Array.flatMap(components, ({ choices }) =>
          Array.map(choices, ({ variantId }) => lookup("component", variantId)),
        ),
      ),
    ],
    LookupTable.isSame,
  ),
];

/** What a query asks for: a product has one of each list. */
export const conditionsOf = ({
  skus,
  barcodes,
  variantIds,
  categoryIds,
  componentIds,
  option,
}: Product.ProductQuery): ReadonlyArray<ReadonlyArray<Lookup>> =>
  Array.getSomes([
    Option.map(
      Option.fromUndefinedOr(skus),
      Array.map((sku) => lookup("sku", Product.skuKey(sku))),
    ),
    Option.map(
      Option.fromUndefinedOr(barcodes),
      Array.map((barcode) => lookup("barcode", Barcode.keyOf(barcode.trim()))),
    ),
    Option.map(
      Option.fromUndefinedOr(variantIds),
      Array.map((id) => lookup("variant", id)),
    ),
    Option.map(
      Option.fromUndefinedOr(categoryIds),
      Array.map((id) => lookup("category", id)),
    ),
    Option.map(
      Option.fromUndefinedOr(componentIds),
      Array.map((id) => lookup("component", id)),
    ),
    Option.map(Option.fromUndefinedOr(option), ({ attributeId, value }) => [
      lookup("option", value, attributeId),
    ]),
  ]);

/** Whether a product meets the conditions a `ProductQuery` adds to core's `Query`, and its `search`: what the tables answer. */
export const matches = (product: Product.Product, query: Product.ProductQuery): boolean => {
  const held = lookupsOf(product);
  return (
    Array.every(conditionsOf(query), (wanted) =>
      Array.some(wanted, (each) => Array.some(held, (one) => LookupTable.isSame(one, each))),
    ) &&
    Option.match(LookupTable.searchOf(query), {
      onNone: () => true,
      onSome: (text) =>
        Array.some(held, ({ kind, value }) => kind === "text" && value.includes(text)),
    })
  );
};
