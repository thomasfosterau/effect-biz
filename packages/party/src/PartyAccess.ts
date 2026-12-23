/**
 * What an account may see as the person it is linked to: the attributes a
 * host's policies read of a principal, resolved for effect-auth.
 *
 * {@link resolver} adds to an account's entity the party it is linked to and
 * the organisations that person is a contact or a manager of. It reads them
 * for each decision, so an unlinked account, an ended relationship or an
 * archived person grants nothing from then on.
 *
 * See {@link resolver} for an example.
 *
 * @module
 */

import type * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Party from "./Party.js";
import * as PartyRepository from "./PartyRepository.js";

/** The relationship role that makes a contact one of their organisation's managers. */
export const MANAGER = "manager";

/** The attributes {@link resolver} gives a linked account; an account linked to nobody has none of them. */
export const Attributes = Schema.Struct({
  /** The person it is linked to. */
  party: Schema.optionalKey(Auth.Entity.EntityValue),
  /** The organisations they are a contact of. */
  contactOf: Schema.optionalKey(Schema.Array(Auth.Entity.EntityValue)),
  /** Those of them where their role is {@link MANAGER}. */
  managerOf: Schema.optionalKey(Schema.Array(Auth.Entity.EntityValue)),
});

/** The attributes {@link resolver} gives a linked account. */
export type Attributes = typeof Attributes.Type;

/**
 * The declaration of an account's entity type in the host's
 * `AuthorizationModel`: `Authorization.model({ …, entities: { User: PartyAccess.declaration } })`.
 * A host with attributes of its own on that type declares both.
 */
export const declaration: Auth.AuthorizationModel.EntityTypeDecl = { attributes: Attributes };

/** A party as an attribute's value. */
const partyValue = (id: Party.PartyId): Auth.Entity.EntityValue =>
  Auth.Entity.entityValue(Auth.Entity.ref(Party.ENTITY, id));

const attributesOf = ({ id, relationships }: Party.Party): Attributes => {
  const contactOf = Arr.filter(relationships, ({ kind }) => kind === "contact-of");
  return {
    party: partyValue(id),
    contactOf: Arr.map(contactOf, ({ partyId }) => partyValue(partyId)),
    managerOf: Arr.map(
      Arr.filter(contactOf, ({ role }) => Option.contains(role, MANAGER)),
      ({ partyId }) => partyValue(partyId),
    ),
  };
};

/** The tenant a decision is made under. effect-auth's resolver declares no requirements, so its absence is a failure. */
const currentTenant = Effect.flatMap(Effect.serviceOption(Tenancy.TenantContext), (context) =>
  Effect.fromOption(
    context,
    () => new Auth.Errors.AuthError({ message: "An account is resolved under a tenant" }),
  ),
);

/**
 * An effect-auth resolver for the host's account type, for
 * `Authorization.composeResolvers`: `{ User: yield* PartyAccess.resolver() }`.
 *
 * `base` is the host's own resolver for that type, when it has one: its
 * entities keep their attributes and parents, and these are added.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as PartyAccess from "@thomasfosterau/effect-biz-party/PartyAccess";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* PartyRepository.PartyRepository;
 *   yield* repository.insert(
 *     new Party.Party({
 *       id: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *       displayName: "Sam",
 *       details: new Party.Person({
 *         givenName: "Sam",
 *         familyName: Option.none(),
 *         preferredName: Option.none(),
 *       }),
 *       roles: [],
 *       identifiers: [],
 *       addresses: [],
 *       contactMechanisms: [],
 *       relationships: [],
 *       accounts: [{ type: "User", id: "u1" }],
 *       tags: [],
 *       extensions: {},
 *       mergedInto: Option.none(),
 *       audit: yield* Audit.created,
 *     }),
 *   );
 *   const resolver = yield* PartyAccess.resolver();
 *   const refs = [Auth.Entity.ref("User", "u1"), Auth.Entity.ref("User", "u2")];
 *   return (yield* resolver.resolve(refs)).map(({ ref }) => ref.id);
 * });
 *
 * const linked = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(PartyRepository.layerMemory),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * );
 * console.log(linked); // ["u1"]
 * ```
 */
export const resolver = (
  base: Authorization.Resolver = { resolve: () => Effect.succeed([]) },
): Effect.Effect<Authorization.Resolver, never, PartyRepository.PartyRepository> =>
  Effect.map(Effect.service(PartyRepository.PartyRepository), (repository) => {
    /** The person an account is linked to. */
    const partyOf = (account: Auth.Entity.EntityRef, tenant: Tenancy.TenantContext["Service"]) =>
      repository.find({ account }).pipe(
        Effect.provideService(Tenancy.TenantContext, tenant),
        Effect.mapBoth({
          onFailure: () =>
            new Auth.Errors.AuthError({
              message: "The parties could not be read to resolve an account",
            }),
          onSuccess: ({ items }) => Arr.head(items),
        }),
      );
    return {
      resolve: Effect.fn("PartyAccess.resolve")(function* (refs) {
        const tenant = yield* currentTenant;
        const known = yield* base.resolve(refs);
        const linked = yield* Effect.forEach(
          refs,
          (ref) =>
            Effect.map(
              partyOf(ref, tenant),
              Option.map((party) => {
                const own = Arr.findFirst(known, (each) => Auth.Entity.refEquals(each.ref, ref));
                return Auth.Entity.entity(ref, {
                  attributes: {
                    ...Option.match(own, {
                      onNone: () => ({}),
                      onSome: ({ attributes }) => attributes,
                    }),
                    ...attributesOf(party),
                  },
                  parents: Option.match(own, {
                    onNone: () => [],
                    onSome: ({ parents }) => parents,
                  }),
                });
              }),
            ),
          { concurrency: 1 },
        );
        const resolved = Arr.getSomes(linked);
        return [
          ...resolved,
          ...Arr.filter(
            known,
            ({ ref }) => !Arr.some(resolved, (each) => Auth.Entity.refEquals(each.ref, ref)),
          ),
        ];
      }),
    };
  });
