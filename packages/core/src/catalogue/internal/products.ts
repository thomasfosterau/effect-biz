/** What a product is found by, for both stores, and the pure half of its commands. */
import { BusinessRuleViolation } from "../../BizError.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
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
    Array.every(conditionsOf(query), (wanted) =>
      Array.some(wanted, (each) => Array.some(held, (one) => isSame(one, each))),
    ) &&
    Option.match(searchOf(query), {
      onNone: () => true,
      onSome: (text) =>
        Array.some(held, ({ kind, value }) => kind === "text" && value.includes(text)),
    })
  );
};

const uncombined: ReadonlyArray<ReadonlyArray<Product.VariantOption>> = [[]];

/** Every combination of the axes' values, the first axis changing slowest. */
export const combinations = (
  axes: ReadonlyArray<Product.Axis>,
): ReadonlyArray<ReadonlyArray<Product.VariantOption>> =>
  Array.reduce(axes, uncombined, (made, { attributeId, values }) =>
    Array.flatMap(made, (options) =>
      Array.map(Array.dedupe(values), (value) => [...options, { attributeId, value }]),
    ),
  );

/** Whether two variants have the same options, in any order. */
export const hasOptions = (
  left: ReadonlyArray<Product.VariantOption>,
  right: ReadonlyArray<Product.VariantOption>,
): boolean =>
  left.length === right.length &&
  Array.every(left, ({ attributeId, value }) =>
    Array.some(right, (each) => each.attributeId === attributeId && each.value === value),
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
