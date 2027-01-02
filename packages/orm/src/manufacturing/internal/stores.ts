/** The repository of bills of materials: it checks no policy or rule and records no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import { Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import { tables } from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const { boms, uses } = yield* tables;
  const db = yield* Effect.orDie(Client.make(Database.make("manufacturing", { uses })));
  const { sql, among } = yield* StorageInternal.conditions;
  const bills = yield* Repository.make({
    table: boms,
    entity: Entity.make(BillOfMaterials.ENTITY, BillOfMaterials.BillOfMaterials),
    filterable: {
      companyId: "id",
      variantId: "id",
      productId: "id",
      status: "text",
      revision: "number",
    },
    alongside: (bill, tenantId) =>
      Effect.gen(function* () {
        const cleared = sql`DELETE FROM ${sql(Table.qualifiedName(uses))} WHERE tenant_id = ${tenantId} AND bom_id = ${bill.id}`;
        const written = yield* Statements.insertAll(
          uses,
          Array.map(Rules.usedBy(bill), (variantId) => ({ tenantId, bomId: bill.id, variantId })),
          (some) => db.insert(uses).values(some),
        );

        return Array.map([cleared, ...written], (statement) => ({ statement }));
      }),
  });

  return {
    ...bills,
    find: (query: BillOfMaterials.BillOfMaterialsQuery, request: Page.Request = {}) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        bills.findWhere(
          query,
          request,
          StorageInternal.when(
            Option.fromUndefinedOr(query.componentVariantIds),
            (ids) =>
              sql`id IN (SELECT bom_id FROM ${sql(Table.qualifiedName(uses))} WHERE tenant_id = ${tenantId} AND ${among("variant_id", ids)})`,
          ),
        ),
      ),
  };
});

/** The stored bills of materials. */
export const billStore = make();
