/**
 * The category model: the tree a tenant's products are arranged in.
 *
 * See {@link pathOf} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Arr from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The kind of entity a category is: what errors, events and policies name. */
export const ENTITY = "Category";

/** A category's id. */
export const CategoryId = Id.make("CategoryId");

/** A category's id. */
export type CategoryId = typeof CategoryId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** A category of products, perhaps within another. */
export class Category extends Schema.Class<Category, { readonly brand: unique symbol }>(
  "@effect-biz-catalogue/Category/Category",
)({
  /** Its id. */
  id: CategoryId,
  /** What it is called. */
  name: Text,
  /** The category it is within; `None` at the top. */
  parentId: Schema.OptionFromNullOr(CategoryId),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What creating a category takes. */
export const CreateInput = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** The category it is within: none by default. */
  parentId: Schema.optionalKey(CategoryId),
});

/** What creating a category takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a category takes. What is left out stays; `None` moves it to the top. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** The category it is within. */
  parentId: Schema.optionalKey(Schema.OptionFromNullOr(CategoryId)),
});

/** What updating a category takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** A tenant's categories, by id. */
export type Tree = HashMap.HashMap<CategoryId, Pick<Category, "id" | "parentId">>;

/** Categories by their ids. */
export const treeOf = (categories: ReadonlyArray<Pick<Category, "id" | "parentId">>): Tree =>
  HashMap.fromIterable(Arr.map(categories, (each) => [each.id, each] as const));

/**
 * A category and those it is within, nearest first. It ends where a category
 * is missing or comes round again.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Category from "@thomasfosterau/effect-biz-catalogue/Category";
 *
 * const clothing = Category.CategoryId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const shirts = Category.CategoryId.make("0190a6e4-1c2d-7abc-8def-000000000002");
 * const tree = Category.treeOf([
 *   { id: clothing, parentId: Option.none() },
 *   { id: shirts, parentId: Option.some(clothing) },
 * ]);
 * console.log(Category.pathOf(tree, shirts).length); // 2
 * ```
 */
export const pathOf = (tree: Tree, id: CategoryId): ReadonlyArray<CategoryId> => {
  const from = (at: CategoryId, seen: ReadonlyArray<CategoryId>): ReadonlyArray<CategoryId> =>
    Arr.contains(seen, at)
      ? seen
      : Option.match(HashMap.get(tree, at), {
          onNone: () => seen,
          onSome: ({ parentId }) =>
            Option.match(parentId, {
              onNone: () => [...seen, at],
              onSome: (parent) => from(parent, [...seen, at]),
            }),
        });
  return from(id, []);
};
