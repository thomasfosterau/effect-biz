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

import type * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as Tenancy from "../Tenancy.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Party from "./Party.js";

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
  const contactOf = Array.filter(relationships, ({ kind }) => kind === "contact-of");
  return {
    party: partyValue(id),
    contactOf: Array.map(contactOf, ({ partyId }) => partyValue(partyId)),
    managerOf: Array.map(
      Array.filter(contactOf, ({ role }) => Option.contains(role, MANAGER)),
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

/** Reads the person an account is linked to, if any, asking for no permission: it is part of deciding one. */
export type LinkedParty = (
  account: Party.Account,
) => Effect.Effect<Option.Option<Party.Party>, BizError.BizError, Tenancy.TenantContext>;

/**
 * An effect-auth resolver for the host's account type, over a provider's
 * {@link LinkedParty}. A host takes it from the provider, such as
 * `PartyDirectory.resolver` of `@thomasfosterau/effect-biz-orm`, for
 * `Authorization.composeResolvers`.
 *
 * `base` is the host's own resolver for that type, when it has one: its
 * entities keep their attributes and parents, and these are added.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
 *
 * const user = Auth.Entity.ref("User", "u1");
 * const own = Auth.Entity.entity(user, { attributes: { plan: "pro" } });
 * const { resolve } = PartyAccess.resolver(
 *   () => Effect.succeed(Option.none()), // linked to nobody
 *   Auth.Authorizer.memoryEntityResolver([own]),
 * );
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");
 * const [resolved] = Effect.runSync(resolve([user]).pipe(Tenancy.withTenant(tenant)));
 * console.log(resolved?.attributes); // { plan: "pro" }
 * ```
 */
export const resolver = (
  linkedParty: LinkedParty,
  base: Authorization.Resolver = { resolve: () => Effect.succeed([]) },
): Authorization.Resolver => {
  const partyOf = (account: Party.Account, tenant: Tenancy.TenantContext["Service"]) =>
    linkedParty(account).pipe(
      Effect.provideService(Tenancy.TenantContext, tenant),
      Effect.mapError(
        () =>
          new Auth.Errors.AuthError({
            message: "The parties could not be read to resolve an account",
          }),
      ),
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
              const own = Array.findFirst(known, (each) => Auth.Entity.refEquals(each.ref, ref));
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

      const resolved = Array.getSomes(linked);
      return [
        ...resolved,
        ...Array.filter(
          known,
          ({ ref }) => !Array.some(resolved, (each) => Auth.Entity.refEquals(each.ref, ref)),
        ),
      ];
    }),
  };
};
