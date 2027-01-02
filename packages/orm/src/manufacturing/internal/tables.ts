/** The tables of manufacturing, declared once. */

import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = BillOfMaterials.BillOfMaterials;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const day = () => declare.text(CalendarDate.CalendarDate).nullable();
  const boms = declare.entity("manufacturing_boms", BillOfMaterials.BillOfMaterialsId, {
    companyId: declare.id(fields.companyId),
    variantId: declare.id(fields.variantId),
    productId: declare.id(fields.productId),
    revision: declare.integer(BillOfMaterials.Revision),
    status: declare.text(BillOfMaterials.Status),
    quantity: declare.json(fields.quantity),
    isPhantom: declare.boolean(),
    components: declare.json(fields.components),
    byProducts: declare.json(fields.byProducts),
    note: declare.text(BillOfMaterials.Text).nullable(),
    validFrom: day(),
    validUntil: day(),
    extensions: declare.json(fields.extensions),
  });
  // Every variant that a bill may use, for where a variant is used.
  const uses = declare.table("manufacturing_bom_uses", {
    tenantId: declare.id(Tenancy.TenantId),
    bomId: declare.id(BillOfMaterials.BillOfMaterialsId),
    variantId: declare.id(fields.variantId),
  });
  return {
    boms,
    uses,
    indexes: [
      ...declare.findIndexes(boms, { variantId: "id", productId: "id", status: "text" }),
      declare.index(
        boms,
        "revision_key",
        [boms.tenantId, boms.companyId, boms.variantId, boms.revision],
        { unique: true },
      ),
      ...declare.extensionIndexes(boms, boms.extensions),
      declare.index(uses, "bom_idx", [uses.tenantId, uses.bomId]),
      declare.index(uses, "variant_idx", [uses.tenantId, uses.variantId]),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "manufacturing",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_manufacturing",
      declared: Effect.map(tables, ({ boms, uses, indexes }) => [boms, uses, ...indexes]),
    },
  ],
});
