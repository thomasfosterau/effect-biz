/** What a product is found by, for both stores, and the pure half of its commands. */
import { BusinessRuleViolation } from "@thomasfosterau/effect-biz/BizError";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Barcode from "../Barcode.js";
import * as Product from "../Product.js";
import type { ProductQuery } from "../ProductRepository.js";

/** One thing a product is found by. */
export interface Lookup {
  readonly kind: "barcode" | "category" | "component" | "option" | "sku" | "text" | "variant";
  /** An option's attribute; empty for any other kind. */
  readonly qualifier: string;
  readonly value: string;
}

const lookup = (kind: Lookup["kind"], value: string, qualifier = ""): Lookup => ({
  kind,
  qualifier,
  value,
});

const isSame = (left: Lookup, right: Lookup): boolean =>
  left.kind === right.kind && left.qualifier === right.qualifier && left.value === right.value;

/** What `search` looks in: a product's names, and its variants' SKUs, in lower case. */
const searchText = ({ name, translations, variants }: Product.Product): string =>
  [
    name,
    ...Arr.flatMap(R.values(translations), (each) => Arr.fromNullishOr(each.name)),
    ...Arr.getSomes(Arr.map(variants, ({ sku }) => sku)),
  ]
    .join("\n")
    .toLowerCase();

/** Everything a product is found by. No SKU, barcode or variant is another product's. */
export const lookupsOf = (product: Product.Product): ReadonlyArray<Lookup> => [
  lookup("text", searchText(product)),
  ...Arr.map(Option.toArray(product.categoryId), (id) => lookup("category", id)),
  ...Arr.flatMap(product.variants, ({ id, sku, barcodes }) => [
    lookup("variant", id),
    ...Arr.map(Option.toArray(sku), (each) => lookup("sku", Product.skuKey(each))),
    ...Arr.map(barcodes, ({ value }) => lookup("barcode", Barcode.keyOf(value))),
  ]),
  ...Arr.dedupeWith(
    [
      ...Arr.flatMap(product.variants, ({ options }) =>
        Arr.map(options, ({ attributeId, value }) => lookup("option", value, attributeId)),
      ),
      ...Arr.flatMap(Option.toArray(product.kit), ({ components }) =>
        Arr.flatMap(components, ({ choices }) =>
          Arr.map(choices, ({ variantId }) => lookup("component", variantId)),
        ),
      ),
    ],
    isSame,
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
}: ProductQuery): ReadonlyArray<ReadonlyArray<Lookup>> =>
  Arr.getSomes([
    Option.map(
      Option.fromUndefinedOr(skus),
      Arr.map((sku) => lookup("sku", Product.skuKey(sku))),
    ),
    Option.map(
      Option.fromUndefinedOr(barcodes),
      Arr.map((barcode) => lookup("barcode", Barcode.keyOf(barcode.trim()))),
    ),
    Option.map(
      Option.fromUndefinedOr(variantIds),
      Arr.map((id) => lookup("variant", id)),
    ),
    Option.map(
      Option.fromUndefinedOr(categoryIds),
      Arr.map((id) => lookup("category", id)),
    ),
    Option.map(
      Option.fromUndefinedOr(componentIds),
      Arr.map((id) => lookup("component", id)),
    ),
    Option.map(Option.fromUndefinedOr(option), ({ attributeId, value }) => [
      lookup("option", value, attributeId),
    ]),
  ]);

/** The text a query searches for, unless it is blank. */
export const searchOf = ({ search }: ProductQuery): Option.Option<string> =>
  Option.filter(
    Option.map(Option.fromUndefinedOr(search), (text) => text.trim().toLowerCase()),
    (text) => text !== "",
  );

/** `ProductRepository.matches`. */
export const matches = (product: Product.Product, query: ProductQuery): boolean => {
  const held = lookupsOf(product);
  return (
    Arr.every(conditionsOf(query), (wanted) =>
      Arr.some(wanted, (each) => Arr.some(held, (one) => isSame(one, each))),
    ) &&
    Option.match(searchOf(query), {
      onNone: () => true,
      onSome: (text) =>
        Arr.some(held, ({ kind, value }) => kind === "text" && value.includes(text)),
    })
  );
};

const uncombined: ReadonlyArray<ReadonlyArray<Product.VariantOption>> = [[]];

/** Every combination of the axes' values, the first axis changing slowest. */
export const combinations = (
  axes: ReadonlyArray<Product.Axis>,
): ReadonlyArray<ReadonlyArray<Product.VariantOption>> =>
  Arr.reduce(axes, uncombined, (made, { attributeId, values }) =>
    Arr.flatMap(made, (options) =>
      Arr.map(Arr.dedupe(values), (value) => [...options, { attributeId, value }]),
    ),
  );

/** Whether two variants have the same options, in any order. */
export const hasOptions = (
  left: ReadonlyArray<Product.VariantOption>,
  right: ReadonlyArray<Product.VariantOption>,
): boolean =>
  left.length === right.length &&
  Arr.every(left, ({ attributeId, value }) =>
    Arr.some(right, (each) => each.attributeId === attributeId && each.value === value),
  );

/** A rule of the catalogue that a command broke. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BusinessRuleViolation =>
  new BusinessRuleViolation({
    code: `catalogue.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });
