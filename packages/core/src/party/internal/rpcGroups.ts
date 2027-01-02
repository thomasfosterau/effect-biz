/**
 * The party module's RPC groups, without their handlers: what a client shares
 * with the host.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Api from "../../Api.js";
import * as Audit from "../../Audit.js";
import * as Tenancy from "../../Tenancy.js";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Party from "../Party.js";
import * as PartySnapshot from "../PartySnapshot.js";
import * as Profile from "../Profile.js";
import * as Requests from "./requests.js";

const id = Party.PartyId;
const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Whose terms, and with which company. */
const profileKey = { companyId: Tenancy.CompanyId, partyId: Party.PartyId };

/** A command on a stored party, which answers with the party as it now is. */
const partyCommand = <const Tag extends string, Fields extends Schema.Struct.Fields>(
  tag: Tag,
  input: Fields,
) => Rpc.make(tag, { payload: { id, ...input, version }, success: Party.Party, error });

/** Every command and query of `Parties` and `Profiles`. */
export const PartyRpcs = RpcGroup.make(
  Rpc.make("party.create", { payload: Party.CreateInput, success: Party.Party, error }),
  Rpc.make("party.add-contact", {
    payload: Party.ContactInput,
    success: Schema.Struct({ organisation: Party.Party, person: Party.Party }),
    error,
  }),
  Rpc.make("party.get", { payload: { id }, success: Party.Party, error }),
  Rpc.make("party.list", {
    payload: Requests.SearchParties,
    success: Api.page(Party.Party),
    error,
  }),
  partyCommand("party.update", { input: Party.UpdateInput }),
  partyCommand("party.add-role", { role: Party.Role }),
  partyCommand("party.remove-role", { role: Party.Role }),
  partyCommand("party.add-address", { input: Party.AddressInput }),
  partyCommand("party.update-address", {
    addressId: Party.PartyAddressId,
    input: Party.AddressInput,
  }),
  partyCommand("party.remove-address", { addressId: Party.PartyAddressId }),
  partyCommand("party.add-contact-mechanism", { input: Party.ContactMechanismInput }),
  partyCommand("party.update-contact-mechanism", {
    contactMechanismId: Party.ContactMechanismId,
    input: Party.ContactMechanismInput,
  }),
  partyCommand("party.remove-contact-mechanism", { contactMechanismId: Party.ContactMechanismId }),
  partyCommand("party.relate", { input: Party.RelationshipInput }),
  partyCommand("party.unrelate", { kind: Party.RelationshipKind, partyId: Party.PartyId }),
  partyCommand("party.link-account", { account: Party.Account }),
  partyCommand("party.unlink-account", { account: Party.Account }),
  partyCommand("party.archive", {}),
  partyCommand("party.restore", {}),
  Rpc.make("party.find-duplicates", {
    payload: Requests.draft,
    success: Schema.Array(Schema.Struct({ party: Party.Party, ...Requests.likeness })),
    error,
  }),
  partyCommand("party.merge", {
    mergedIds: Schema.Array(Party.PartyId),
    choices: Schema.optionalKey(Party.MergeChoices),
  }),
  Rpc.make("party.snapshot", {
    payload: { id, ...Requests.snapshotOptions },
    success: PartySnapshot.PartySnapshot,
    error,
  }),
  Rpc.make("customer-profile.get", {
    payload: profileKey,
    success: Profile.CustomerProfile,
    error,
  }),
  Rpc.make("customer-profile.list", {
    payload: Requests.ListCustomerProfiles,
    success: Api.page(Profile.CustomerProfile),
    error,
  }),
  Rpc.make("customer-profile.set", {
    payload: { ...profileKey, input: Profile.CustomerInput, version },
    success: Profile.CustomerProfile,
    error,
  }),
  Rpc.make("customer-profile.place-on-credit-hold", {
    payload: { ...profileKey, version },
    success: Profile.CustomerProfile,
    error,
  }),
  Rpc.make("customer-profile.release-credit-hold", {
    payload: { ...profileKey, version },
    success: Profile.CustomerProfile,
    error,
  }),
  Rpc.make("supplier-profile.get", {
    payload: profileKey,
    success: Profile.SupplierProfile,
    error,
  }),
  Rpc.make("supplier-profile.list", {
    payload: Requests.ListSupplierProfiles,
    success: Api.page(Profile.SupplierProfile),
    error,
  }),
  Rpc.make("supplier-profile.set", {
    payload: { ...profileKey, input: Profile.SupplierInput, version },
    success: Profile.SupplierProfile,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("parties.")
  .middleware(Api.RpcContext);
