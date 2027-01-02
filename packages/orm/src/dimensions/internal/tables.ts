/** The tables of dimensions, declared once. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Defaults from "@thomasfosterau/effect-biz/dimensions/Defaults";
import * as Dimension from "@thomasfosterau/effect-biz/dimensions/Dimension";
import * as DimensionValue from "@thomasfosterau/effect-biz/dimensions/DimensionValue";
import * as Settings from "@thomasfosterau/effect-biz/dimensions/Settings";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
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
  const settings = declare.entity("dimension_settings", Settings.SettingsId, {
    companyId: declare.id(Tenancy.CompanyId),
    precedence: declare.json(Settings.Settings.fields.precedence),
    defaults: declare.json(DimensionSet.DimensionSet),
    required: declare.json(Settings.Settings.fields.required),
    combinations: declare.json(Settings.Settings.fields.combinations),
  });
  const defaults = declare.entity("dimension_defaults", Defaults.DefaultsId, {
    companyId: declare.id(Tenancy.CompanyId),
    entityKind: declare.text(EntityRef.fields.entityKind),
    entityId: declare.text(EntityRef.fields.entityId),
    dimensions: declare.json(DimensionSet.DimensionSet),
  });
  return {
    settings,
    defaults,
    ruleIndexes: [
      ...declare.findIndexes(settings, {}),
      declare.index(settings, "company_key", [settings.tenantId, settings.companyId], {
        unique: true,
      }),
      ...declare.findIndexes(defaults, {}),
      declare.index(
        defaults,
        "entity_key",
        [defaults.tenantId, defaults.companyId, defaults.entityKind, defaults.entityId],
        { unique: true },
      ),
    ],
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

/** What the first version declares, which never changes. */
const first = Effect.map(tables, ({ dimensions, values, trees, indexes }) => [
  dimensions,
  values,
  trees,
  ...indexes,
]);

/** The migrations that make them. */
export const module = Migrations.make({
  name: "dimensions",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_dimensions", declared: first },
    {
      id: "0002_create_dimension_rules",
      declared: Effect.zipWith(first, tables, (before, { settings, defaults, ruleIndexes }) => [
        ...before,
        settings,
        defaults,
        ...ruleIndexes,
      ]),
    },
  ],
});
