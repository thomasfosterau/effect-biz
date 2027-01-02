/** Parties as another module reads them: through their services, as its system principal. */

import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { asSystem } from "../../internal/asSystem.js";
import type { LookUp } from "../../LookUp.js";

/** Reads parties. The one got by the id of a merged party is its survivor. */
export const partiesAs = ({ name }: LookUp) =>
  Effect.map(Effect.service(Parties.Parties), (parties) => {
    const as = asSystem(name, "Parties");

    return {
      get: (id: Party.PartyId) => as(parties.get(id)),
      find: (query: Party.PartyQuery, request?: Page.Request) => as(parties.find(query, request)),
    };
  });

/** Reads the terms that parties deal with a company on. */
export const profilesAs = ({ name }: LookUp) =>
  Effect.map(Effect.service(Profiles.Profiles), (profiles) => {
    const as = asSystem(name, "Profiles");

    return {
      /** A customer's, if they have any. */
      customerOf: (companyId: Tenancy.CompanyId, partyId: Party.PartyId) =>
        as(profiles.getCustomerProfile(companyId, partyId)).pipe(
          Effect.asSome,
          Effect.catchTag("NotFound", () => Effect.succeedNone),
        ),
      /** Those of some customers that are not archived. */
      customersAmong: (companyId: Tenancy.CompanyId, partyIds: ReadonlyArray<Party.PartyId>) =>
        Array.isReadonlyArrayNonEmpty(partyIds)
          ? everyPage((request) =>
              as(
                profiles.findCustomerProfiles(
                  { eq: { companyId }, in: { partyId: partyIds } },
                  request,
                ),
              ),
            )
          : Effect.succeed([]),
      /** A supplier's, if they have any. */
      supplierOf: (companyId: Tenancy.CompanyId, partyId: Party.PartyId) =>
        as(profiles.getSupplierProfile(companyId, partyId)).pipe(
          Effect.asSome,
          Effect.catchTag("NotFound", () => Effect.succeedNone),
        ),
    };
  });
