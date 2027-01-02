/** The pure half of what the commands on a product decide. */
import * as Array from "effect/Array";
import type * as Product from "../Product.js";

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
