/** What a company's profiles say of the customer that a ticket is for. */

import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { profilesAs } from "../../party/internal/reading.js";

/** The profiles, as this module reads them. */
export type Profiles = Effect.Success<ReturnType<typeof profilesAs>>;

/**
 * The customer's group: that of the organisation's profile, or else of the
 * requester's. No party is looked up for a guest, who is in none.
 */
export const customerGroupOf = Effect.fnUntraced(function* (
  { customerOf }: Profiles,
  {
    companyId,
    organisationId,
    requester,
  }: Pick<Ticket.Ticket, "companyId" | "organisationId" | "requester">,
) {
  const groupOf = (partyId: Option.Option<Party.PartyId>) =>
    Option.match(partyId, {
      onNone: () => Effect.succeedNone,
      onSome: (id) =>
        Effect.map(customerOf(companyId, id), (customer) =>
          Option.isSome(customer) ? customer.value.group : Option.none<string>(),
        ),
    });
  const ofOrganisation = yield* groupOf(organisationId);

  return Option.isSome(ofOrganisation)
    ? ofOrganisation
    : yield* groupOf(Ticket.requesterPartyId(requester));
});
