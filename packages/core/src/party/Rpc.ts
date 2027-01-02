/**
 * The party and profile services over `effect/rpc`: {@link PartyRpcs} and its
 * handlers, {@link layer}.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Internal from "./internal/api.js";
import * as Groups from "./internal/rpcGroups.js";

export { PartyRpcs } from "./internal/rpcGroups.js";

/**
 * The handlers of {@link PartyRpcs}, over `Parties` and `Profiles`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as PartiesRpc from "@thomasfosterau/effect-biz/party/Rpc";
 *
 * // Give it the party services, a protocol, and an `Api.RequestContext` of your
 * // own that names the caller's principal.
 * export const Server = RpcServer.layer(PartiesRpc.PartyRpcs).pipe(
 *   Layer.provide(PartiesRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(PartiesRpc.PartyRpcs.requests.has("parties.party.merge")); // true
 * ```
 */
export const layer = Groups.PartyRpcs.toLayer({
  "parties.party.create": (input) => Internal.withParties((parties) => parties.create(input)),
  "parties.party.add-contact": (input) =>
    Internal.withParties((parties) => parties.addContact(input)),
  "parties.party.get": (payload) => Internal.withParties((parties) => parties.get(payload.id)),
  "parties.party.list": Internal.findParties,
  "parties.party.update": (payload) =>
    Internal.withParties((parties) => parties.update(payload.id, payload.input, payload.version)),
  "parties.party.add-role": (payload) =>
    Internal.withParties((parties) => parties.addRole(payload.id, payload.role, payload.version)),
  "parties.party.remove-role": (payload) =>
    Internal.withParties((parties) =>
      parties.removeRole(payload.id, payload.role, payload.version),
    ),
  "parties.party.add-address": (payload) =>
    Internal.withParties((parties) =>
      parties.addAddress(payload.id, payload.input, payload.version),
    ),
  "parties.party.update-address": (payload) =>
    Internal.withParties((parties) =>
      parties.updateAddress(payload.id, payload.addressId, payload.input, payload.version),
    ),
  "parties.party.remove-address": (payload) =>
    Internal.withParties((parties) =>
      parties.removeAddress(payload.id, payload.addressId, payload.version),
    ),
  "parties.party.add-contact-mechanism": (payload) =>
    Internal.withParties((parties) =>
      parties.addContactMechanism(payload.id, payload.input, payload.version),
    ),
  "parties.party.update-contact-mechanism": (payload) =>
    Internal.withParties((parties) =>
      parties.updateContactMechanism(
        payload.id,
        payload.contactMechanismId,
        payload.input,
        payload.version,
      ),
    ),
  "parties.party.remove-contact-mechanism": (payload) =>
    Internal.withParties((parties) =>
      parties.removeContactMechanism(payload.id, payload.contactMechanismId, payload.version),
    ),
  "parties.party.relate": (payload) =>
    Internal.withParties((parties) => parties.relate(payload.id, payload.input, payload.version)),
  "parties.party.unrelate": (payload) =>
    Internal.withParties((parties) =>
      parties.unrelate(payload.id, payload.kind, payload.partyId, payload.version),
    ),
  "parties.party.link-account": (payload) =>
    Internal.withParties((parties) =>
      parties.linkAccount(payload.id, payload.account, payload.version),
    ),
  "parties.party.unlink-account": (payload) =>
    Internal.withParties((parties) =>
      parties.unlinkAccount(payload.id, payload.account, payload.version),
    ),
  "parties.party.archive": (payload) =>
    Internal.withParties((parties) => parties.archive(payload.id, payload.version)),
  "parties.party.restore": (payload) =>
    Internal.withParties((parties) => parties.restore(payload.id, payload.version)),
  "parties.party.find-duplicates": (draft) =>
    Internal.withParties((parties) => parties.findDuplicates(draft)),
  "parties.party.merge": (payload) =>
    Internal.withParties((parties) =>
      parties.merge(payload.id, payload.mergedIds, payload.choices, payload.version),
    ),
  "parties.party.snapshot": ({ id: partyId, ...options }) =>
    Internal.withParties((parties) => parties.snapshot(partyId, options)),
  "parties.customer-profile.get": ({ companyId, partyId }) =>
    Internal.withProfiles((profiles) => profiles.getCustomerProfile(companyId, partyId)),
  "parties.customer-profile.list": ({ query, page }) =>
    Internal.withProfiles((profiles) => profiles.findCustomerProfiles(query, page)),
  "parties.customer-profile.set": (payload) =>
    Internal.withProfiles((profiles) =>
      profiles.setCustomerProfile(
        payload.companyId,
        payload.partyId,
        payload.input,
        payload.version,
      ),
    ),
  "parties.customer-profile.place-on-credit-hold": (payload) =>
    Internal.withProfiles((profiles) =>
      profiles.placeOnCreditHold(payload.companyId, payload.partyId, payload.version),
    ),
  "parties.customer-profile.release-credit-hold": (payload) =>
    Internal.withProfiles((profiles) =>
      profiles.releaseCreditHold(payload.companyId, payload.partyId, payload.version),
    ),
  "parties.supplier-profile.get": ({ companyId, partyId }) =>
    Internal.withProfiles((profiles) => profiles.getSupplierProfile(companyId, partyId)),
  "parties.supplier-profile.list": ({ query, page }) =>
    Internal.withProfiles((profiles) => profiles.findSupplierProfiles(query, page)),
  "parties.supplier-profile.set": (payload) =>
    Internal.withProfiles((profiles) =>
      profiles.setSupplierProfile(
        payload.companyId,
        payload.partyId,
        payload.input,
        payload.version,
      ),
    ),
});
