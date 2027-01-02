/** The repositories of parties and their profiles: they check no policy or rule and record no event. */

import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { PartyCommands, ProfileCommands } from "@thomasfosterau/effect-biz/party/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";
import * as LookupTable from "../../internal/lookupTable.js";
import * as Repository from "../../Repository.js";
import * as Lookups from "./lookups.js";
import * as Internal from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* Internal.tables;
  const lookups = yield* LookupTable.make(tables.lookups, "party_id");
  const parties = yield* Repository.make({
    table: tables.parties,
    entity: PartyCommands.entity,
    filterable: { displayName: "text" },
    alongside: (party, tenantId) => lookups.write(party.id, tenantId, Lookups.lookupsOf(party)),
  });
  const customers = yield* Repository.make({
    table: tables.customers,
    entity: ProfileCommands.customerEntity,
    filterable: { companyId: "id", partyId: "id", onCreditHold: "boolean" },
  });
  const suppliers = yield* Repository.make({
    table: tables.suppliers,
    entity: ProfileCommands.supplierEntity,
    filterable: { companyId: "id", partyId: "id" },
  });

  return {
    parties: {
      ...parties,
      find: (query: Party.PartyQuery, request: Page.Request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          parties.findWhere(Struct.omit(query, ["search"]), request, [
            ...(query.mergedInto === undefined ? [sql`merged_into IS NULL`] : []),
            ...(query.kind === undefined ? [] : [sql`details ->> '_tag' = ${query.kind}`]),
            ...Array.map(Lookups.conditionsOf(query), (each) => lookups.withAny(tenantId, [each])),
            ...Array.map(Option.toArray(LookupTable.searchOf(query)), (text) =>
              lookups.containing(tenantId, "name", text),
            ),
          ]),
        ),
    },
    profiles: { customers, suppliers },
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of parties over the host's database, by what they keep. */
export class PartyStores extends Context.Service<PartyStores, Repositories>()(
  "@effect-biz/orm/party/internal/stores/PartyStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(PartyStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(PartyStores, make());

  /** Those of one kind. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, PartyStores> =>
    Effect.map(Effect.service(PartyStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutParties<R> = Exclude<R, PartyStores> | Layer.Services<typeof PartyStores.layer>;
