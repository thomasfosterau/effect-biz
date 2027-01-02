/** The tables of dimensions, declared once. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Dimension from "@thomasfosterau/effect-biz/dimensions/Dimension";
import * as DimensionValue from "@thomasfosterau/effect-biz/dimensions/DimensionValue";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/**
 * The values of a dimension as a whole, which holds nothing: its version is
 * what the commands that change them take turns by.
 */
export class TreeRow extends Schema.Class<TreeRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/dimensions/internal/tables/TreeRow",
)({
  id: Dimension.DimensionId,
  audit: Audit.AuditFields,
}) {}

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const dimensions = declare.entity("dimensions", Dimension.DimensionId, {
    code: declare.text(DimensionSet.Code),
    name: declare.text(Dimension.Dimension.fields.name),
    level: declare.text(Dimension.Level),
    validFrom: declare.text(CalendarDate.CalendarDate).nullable(),
    validTo: declare.text(CalendarDate.CalendarDate).nullable(),
  });
  const values = declare.entity("dimension_values", DimensionSet.ValueId, {
    dimensionId: declare.id(Dimension.DimensionId),
    code: declare.text(DimensionValue.Code),
    name: declare.text(DimensionValue.DimensionValue.fields.name),
    parentId: declare.id(DimensionSet.ValueId).nullable(),
    validFrom: declare.text(CalendarDate.CalendarDate).nullable(),
    validTo: declare.text(CalendarDate.CalendarDate).nullable(),
    replacedById: declare.id(DimensionSet.ValueId).nullable(),
  });
  const trees = declare.entity("dimension_trees", Dimension.DimensionId, {});
  return {
    dimensions,
    values,
    trees,
    indexes: [
      ...declare.findIndexes(dimensions, {}),
      declare.index(dimensions, "code_key", [dimensions.tenantId, dimensions.code], {
        unique: true,
      }),
      ...declare.findIndexes(values, {}),
      declare.index(values, "code_key", [values.tenantId, values.dimensionId, lower(values.code)], {
        unique: true,
      }),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "dimensions",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_dimensions",
      declared: Effect.map(tables, ({ dimensions, values, trees, indexes }) => [
        dimensions,
        values,
        trees,
        ...indexes,
      ]),
    },
  ],
});
