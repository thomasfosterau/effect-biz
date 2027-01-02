/**
 * The party and profile services over JSON:API: {@link PartyGroup} and its
 * handlers, {@link partyHandlers}.
 *
 * A party is a `parties` resource, and its profiles are `customer-profiles`
 * and `supplier-profiles`. A URL ends up in access logs, so a search by what
 * identifies or reaches a person is `POST /parties/search`, not a parameter
 * of the list.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link partyHandlers} for an example.
 *
 * @module
 */

import * as Api from "../Api.js";
import * as BizError from "../BizError.js";
import * as JsonApi from "../JsonApi.js";
import * as Tenancy from "../Tenancy.js";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Internal from "./internal/api.js";
import type * as Parties from "./Parties.js";
import * as Party from "./Party.js";
import * as Profile from "./Profile.js";
import type * as Profiles from "./Profiles.js";
import * as Groups from "./internal/httpGroups.js";
import * as Requests from "./internal/requests.js";

export { PartyGroup, PartyResource } from "./internal/httpGroups.js";

/** A party, as the {@link PartyResource} a handler answers with. */
export const partyOf = (party: Party.Party): typeof Groups.PartyResource.Type => ({
  type: "parties",
  id: party.id,
  attributes: {
    ...Struct.omit(party, ["id", "audit", "relationships"]),
    relatedParties: party.relationships,
  },
  meta: JsonApi.metaOf(party),
});

const customerProfileOf = (profile: Profile.CustomerProfile) => ({
  type: "customer-profiles" as const,
  id: profile.id,
  attributes: Struct.omit(profile, ["id", "audit"]),
  meta: JsonApi.metaOf(profile),
});

const supplierProfileOf = (profile: Profile.SupplierProfile) => ({
  type: "supplier-profiles" as const,
  id: profile.id,
  attributes: Struct.omit(profile, ["id", "audit"]),
  meta: JsonApi.metaOf(profile),
});

const ProfileKey = Schema.Tuple([Tenancy.CompanyId, Party.PartyId]);

/** The company and the party a profile's id is made of. */
const keyOf = (id: Profile.ProfileId) =>
  Effect.mapError(BizError.decodeUnknown(ProfileKey)(id.split(".")), () =>
    BizError.invalid(["id"], "Not the id of a profile"),
  );

const partyDocument = Effect.map((party: Party.Party) => Handlers.data(partyOf(party)));

const customerDocument = Effect.map((profile: Profile.CustomerProfile) =>
  Handlers.data(customerProfileOf(profile)),
);

const supplierDocument = Effect.map((profile: Profile.SupplierProfile) =>
  Handlers.data(supplierProfileOf(profile)),
);

/**
 * The handlers of {@link PartyGroup}, over `Parties` and `Profiles`. The host
 * implements the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as PartiesHttpApi from "@thomasfosterau/effect-biz/party/HttpApi";
 *
 * // The host's API: its other groups, then the parties.
 * const HostApi = HttpApi.make("host").add(PartiesHttpApi.PartyGroup);
 *
 * // Give it the party services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const PartiesLive = HttpApiBuilder.group(HostApi, "parties", (handlers) =>
 *   handlers.handleAll(PartiesHttpApi.partyHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/parties/{id}/merge"]?.post?.operationId); // "parties.party.merge"
 * ```
 */
export const partyHandlers: JsonApi.HandlersOf<
  typeof Groups.PartyGroup,
  Parties.Parties | Profiles.Profiles | Api.CallerServices
> = {
  "party.create": ({ payload }) =>
    Internal.withParties((parties) => parties.create(payload.data.attributes)).pipe(partyDocument),
  "party.add-contact": ({ payload }) =>
    Effect.map(
      Internal.withParties((parties) => parties.addContact(payload.meta)),
      ({ organisation, person }) =>
        Handlers.collection([partyOf(organisation), partyOf(person)], {
          meta: { organisationId: organisation.id, personId: person.id },
        }),
    ),
  "party.get": ({ params }) =>
    Internal.withParties((parties) => parties.get(params.id)).pipe(partyDocument),
  "party.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListParties, query);
      const account = yield* JsonApi.pairOf(query, ["accountType", "accountId"]);
      const page = yield* Internal.findParties({
        ...request,
        holding: {
          ...Struct.pick(query, ["kind", "role", "tag", "relatedTo", "mergedInto"]),
          ...(Option.isSome(account) && { account: account.value }),
        },
      });

      return JsonApi.collectionOf(
        page,
        partyOf,
        "/parties",
        JsonApiQuery.canonicalPairs(Groups.partiesQuery)(query),
      );
    }),
  "party.search": ({ payload }) =>
    Effect.map(Internal.findParties(payload.meta), ({ items, nextCursor }) =>
      Handlers.collection(Array.map(items, partyOf), { meta: { nextCursor } }),
    ),
  "party.find-duplicates": ({ payload }) =>
    Effect.map(
      Internal.withParties((parties) => parties.findDuplicates(payload.meta)),
      (found) => {
        const candidates = Array.map(found, ({ party, score, reasons }) => ({
          partyId: party.id,
          score,
          reasons,
        }));
        return Handlers.collection(
          Array.map(found, ({ party }) => partyOf(party)),
          { meta: { candidates } },
        );
      },
    ),
  "party.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withParties((parties) =>
        parties.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(partyDocument),
  "party.add-role": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.addRole(params.id, meta.role, meta.version)).pipe(
      partyDocument,
    ),
  "party.remove-role": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.removeRole(params.id, meta.role, meta.version)).pipe(
      partyDocument,
    ),
  "party.add-address": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.addAddress(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(partyDocument),
  "party.update-address": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.updateAddress(
        params.id,
        meta.addressId,
        Struct.omit(meta, ["addressId", "version"]),
        meta.version,
      ),
    ).pipe(partyDocument),
  "party.remove-address": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.removeAddress(params.id, meta.addressId, meta.version),
    ).pipe(partyDocument),
  "party.add-contact-mechanism": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.addContactMechanism(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(partyDocument),
  "party.update-contact-mechanism": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.updateContactMechanism(
        params.id,
        meta.contactMechanismId,
        Struct.omit(meta, ["contactMechanismId", "version"]),
        meta.version,
      ),
    ).pipe(partyDocument),
  "party.remove-contact-mechanism": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.removeContactMechanism(params.id, meta.contactMechanismId, meta.version),
    ).pipe(partyDocument),
  "party.relate": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.relate(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(partyDocument),
  "party.unrelate": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.unrelate(params.id, meta.kind, meta.partyId, meta.version),
    ).pipe(partyDocument),
  "party.link-account": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.linkAccount(params.id, meta.account, meta.version),
    ).pipe(partyDocument),
  "party.unlink-account": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.unlinkAccount(params.id, meta.account, meta.version),
    ).pipe(partyDocument),
  "party.archive": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.archive(params.id, meta.version)).pipe(partyDocument),
  "party.restore": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) => parties.restore(params.id, meta.version)).pipe(partyDocument),
  "party.merge": ({ params, payload: { meta } }) =>
    Internal.withParties((parties) =>
      parties.merge(params.id, meta.mergedIds, meta.choices, meta.version),
    ).pipe(partyDocument),
  "party.snapshot": ({ params, query }) =>
    Effect.map(
      Internal.withParties((parties) => parties.snapshot(params.id, query)),
      (snapshot) => ({ meta: Struct.omit(snapshot, []) }),
    ),
  "customer-profile.get": ({ params }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.getCustomerProfile(...key)),
    ).pipe(customerDocument),
  "customer-profile.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListCustomerProfiles, query);
      const page = yield* Internal.withProfiles((profiles) =>
        profiles.findCustomerProfiles(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        customerProfileOf,
        "/customer-profiles",
        JsonApiQuery.canonicalPairs(Groups.customerProfilesQuery)(query),
      );
    }),
  "customer-profile.set": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) =>
        profiles.setCustomerProfile(...key, Struct.omit(meta, ["version"]), meta.version),
      ),
    ).pipe(customerDocument),
  "customer-profile.place-on-credit-hold": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.placeOnCreditHold(...key, meta.version)),
    ).pipe(customerDocument),
  "customer-profile.release-credit-hold": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.releaseCreditHold(...key, meta.version)),
    ).pipe(customerDocument),
  "supplier-profile.get": ({ params }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) => profiles.getSupplierProfile(...key)),
    ).pipe(supplierDocument),
  "supplier-profile.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListSupplierProfiles, query);
      const page = yield* Internal.withProfiles((profiles) =>
        profiles.findSupplierProfiles(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        supplierProfileOf,
        "/supplier-profiles",
        JsonApiQuery.canonicalPairs(Groups.supplierProfilesQuery)(query),
      );
    }),
  "supplier-profile.set": ({ params, payload: { meta } }) =>
    Effect.flatMap(keyOf(params.id), (key) =>
      Internal.withProfiles((profiles) =>
        profiles.setSupplierProfile(...key, Struct.omit(meta, ["version"]), meta.version),
      ),
    ).pipe(supplierDocument),
};
