/**
 * Parties that are kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/party`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, {@link layer}
 * the services over them, and {@link resolver} what a policy reads of the
 * person an account is linked to.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import { parties } from "./internal/parties.js";
import { profiles } from "./internal/profiles.js";
import { PartyStores, type WithoutParties } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Address from "@thomasfosterau/effect-biz/Address";
import type * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The services of parties. */
export type Services = Parties.Parties | Profiles.Profiles;

/** The database, and what parties ask the host for. */
export type Dependencies =
  | WithoutParties<never>
  | UnitOfWork.UnitOfWork
  | Address.AddressFormats
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | Extension.ExtensionRegistry
  | Id.IdGenerator
  | Identifier.IdentifierSchemes;

/** The tables of parties and their profiles, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The services of parties, over the tables of {@link module}.
 *
 * No two parties of a tenant hold one identifier, or one account, even when
 * two commands commit at once. `find` takes every condition of
 * `Party.PartyQuery`, and filters and sorts by the fields named here; any
 * other field is a `ValidationError`:
 *
 * - parties: display name;
 * - customer profiles: company, party, and whether they are on credit hold;
 * - supplier profiles: company and party.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses parties.
 * export const migrate = Migrator.run([Foundation.module, PartyDirectory.module]);
 *
 * const { layer, module } = PartyDirectory;
 * console.log(module.name, Layer.isLayer(layer), Effect.isEffect(migrate)); // "party" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.merge(
  Layer.effect(Parties.Parties, Effect.flatMap(parties, Parties.make)),
  Layer.effect(Profiles.Profiles, Effect.flatMap(profiles, Profiles.make)),
).pipe(Layer.provide(PartyStores.layer));

/**
 * An effect-auth resolver for the host's account type, for
 * `Authorization.composeResolvers`: `{ User: yield* PartyDirectory.resolver() }`.
 * It gives the attributes of `PartyAccess.Attributes`, read for each
 * decision. `base` is the host's own resolver for that type, when it has one.
 */
export const resolver = (
  base?: Authorization.Resolver,
): Effect.Effect<Authorization.Resolver, never, WithoutParties<never>> =>
  Effect.map(PartyStores.from("parties"), (stored) =>
    PartyAccess.resolver(
      (account) => Effect.map(stored.find({ account }), ({ items }) => Array.head(items)),
      base,
    ),
  ).pipe(PartyStores.provide);
