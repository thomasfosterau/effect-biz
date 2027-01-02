/**
 * The party service: every command that changes a party, and the reads.
 *
 * {@link make} checks each input and asks effect-auth's `Authorizer` whether
 * the `CurrentPrincipal` may (one of {@link actions}) before the provider is
 * called. Identifiers and addresses are checked through core's localisation
 * ports. The provider then decides, and commits the change with its event
 * (`./PartyEvent`).
 *
 * A command takes the version the caller loaded as its last argument; when
 * the party has moved on since, it is `ConcurrencyConflict`. Without one it
 * applies to the party as it is.
 *
 * See {@link Parties} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Actor from "../Actor.js";
import * as Address from "../Address.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Identifier from "../Identifier.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Duplicate from "./Duplicate.js";
import * as Party from "./Party.js";
import type * as PartySnapshot from "./PartySnapshot.js";

/** The verbs of {@link actions}. */
type Verb =
  | "create"
  | "read"
  | "list"
  | "update"
  | "link-account"
  | "archive"
  | "restore"
  | "merge";

/**
 * The actions this service authorises, for the host's `AuthorizationModel`.
 * All but two are on the party (`Party::"<id>"`). `party:create` is on
 * `Party::"*"`, as is `party:list`, which {@link Parties}' `find` and
 * `findDuplicates` ask for: it grants every party of the tenant. `party:merge` is asked of every party in a merge.
 */
export const actions: Authorization.Catalogue<"party", Verb> = Authorization.catalogue({
  resource: "party",
  entityType: Party.ENTITY,
  verbs: ["create", "read", "list", "update", "link-account", "archive", "restore", "merge"],
});

/** What every call runs under: the tenant, the actor its audit fields name, and the principal it is authorised as. */
export type CallContext =
  | Tenancy.TenantContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal;

/** What any command on a stored party fails with. */
export type CommandError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.ConcurrencyConflict
  | BizError.InvalidTransition;

/** A person and the organisation they are a contact of. */
export interface Contact {
  /** The organisation. */
  readonly organisation: Party.Party;
  /** The person, with the relationship. */
  readonly person: Party.Party;
}

/** The party service's shape. */
export interface Service {
  /**
   * Creates a party. One of its identifiers that another party has, archived
   * or not, is `AlreadyExists` naming the scheme.
   */
  readonly create: (
    input: Party.CreateInput,
  ) => Effect.Effect<
    Party.Party,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.AlreadyExists
    | BizError.ConcurrencyConflict,
    CallContext
  >;
  /**
   * Makes a person a contact of an organisation, creating whichever of the
   * two is not stored yet, all in one transaction. A person given as one who
   * is not (`party.contact-not-person`), or an organisation
   * (`party.contact-not-organisation`), is refused. It asks for
   * `party:create` of each new party, `party:update` of a stored person and
   * `party:read` of a stored organisation. A person who is one of its contacts
   * already keeps their role and title there when neither is given.
   */
  readonly addContact: (
    input: Party.ContactInput,
  ) => Effect.Effect<
    Contact,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext
  >;
  /**
   * The party with this id, archived or not. For one merged into another it
   * is the survivor, whose id then differs from the one asked for.
   */
  readonly get: (
    id: Party.PartyId,
  ) => Effect.Effect<
    Party.Party,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the parties that match. An identifier to match is normalised first. */
  readonly find: (
    query: Party.PartyQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Party.Party>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * Changes the fields given. An organisation never becomes a person, nor the
   * reverse (`party.kind-fixed`).
   */
  readonly update: (
    id: Party.PartyId,
    input: Party.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Party.Party,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** Gives the party a role; one it already plays changes nothing. */
  readonly addRole: (
    id: Party.PartyId,
    role: string,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Takes a role from the party; one it does not play changes nothing. */
  readonly removeRole: (
    id: Party.PartyId,
    role: string,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Adds an address. */
  readonly addAddress: (
    id: Party.PartyId,
    input: Party.AddressInput,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Replaces an address, keeping its id. */
  readonly updateAddress: (
    id: Party.PartyId,
    addressId: Party.PartyAddressId,
    input: Party.AddressInput,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Removes an address; when it was a default, the first left of its type becomes it. */
  readonly removeAddress: (
    id: Party.PartyId,
    addressId: Party.PartyAddressId,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Adds a way of reaching the party. */
  readonly addContactMechanism: (
    id: Party.PartyId,
    input: Party.ContactMechanismInput,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Replaces a way of reaching the party, keeping its id. */
  readonly updateContactMechanism: (
    id: Party.PartyId,
    contactMechanismId: Party.ContactMechanismId,
    input: Party.ContactMechanismInput,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Removes a way of reaching the party; when it was preferred, the first left of its kind becomes so. */
  readonly removeContactMechanism: (
    id: Party.PartyId,
    contactMechanismId: Party.ContactMechanismId,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /**
   * Relates the party to another of the tenant's, replacing a relationship
   * of the same kind to it. A party is never related to itself
   * (`party.related-to-itself`).
   */
  readonly relate: (
    id: Party.PartyId,
    input: Party.RelationshipInput,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /** Removes a relationship; one it does not hold changes nothing. */
  readonly unrelate: (
    id: Party.PartyId,
    kind: Party.RelationshipKind,
    partyId: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /**
   * Links one of the host's accounts to a person, so that it acts as them:
   * whatever a rule grants the person, the account gets. Another party's
   * account, that party archived or not, is `AlreadyExists` naming its type;
   * an organisation has none (`party.account-needs-person`). Its action is
   * `party:link-account`, not `party:update`.
   */
  readonly linkAccount: (
    id: Party.PartyId,
    account: Party.Account,
    version?: number,
  ) => Effect.Effect<
    Party.Party,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** Unlinks an account, ending at once what it could do as the person; one not linked changes nothing. */
  readonly unlinkAccount: (
    id: Party.PartyId,
    account: Party.Account,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Archives the party: `find` hides it, and it changes no more until it is restored. */
  readonly archive: (
    id: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /** Restores an archived party. */
  readonly restore: (
    id: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError, CallContext>;
  /**
   * The parties, archived or not, that may be the one given, the likeliest
   * first: before creating a party, or for one already stored. See
   * `./Duplicate` for the scoring. An identifier its scheme refuses counts
   * for nothing.
   */
  readonly findDuplicates: (
    draft: Duplicate.Draft,
  ) => Effect.Effect<
    ReadonlyArray<Duplicate.Candidate>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * Merges other active parties of the same kind into this one
   * (`party.merge-kinds-differ`), which takes all they hold, their profiles
   * and other parties' relationships to them included. Taking an account
   * also asks for `party:link-account` of this party. There is no undoing it. A merged party keeps its names, but refuses every command, and no
   * `find` returns it; `get` returns the survivor in its place.
   */
  readonly merge: (
    id: Party.PartyId,
    mergedIds: ReadonlyArray<Party.PartyId>,
    choices?: Party.MergeChoices,
    version?: number,
  ) => Effect.Effect<Party.Party, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /** Who the party is now, for a document to keep. */
  readonly snapshot: (
    id: Party.PartyId,
    options: PartySnapshot.Options,
  ) => Effect.Effect<
    PartySnapshot.PartySnapshot,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
}

/**
 * The party service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 *
 * // It runs over any provider, such as `@thomasfosterau/effect-biz-orm`.
 * const welcome = Effect.gen(function* () {
 *   const parties = yield* Parties.Parties;
 *   return yield* parties.create({
 *     details: new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: ["Acme"] }),
 *     roles: ["customer"],
 *   });
 * });
 *
 * console.log(Effect.isEffect(welcome)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Parties extends Context.Service<Parties, Service>()(
  "@effect-biz/party/Parties/Parties",
) {}

/**
 * What a provider writes of {@link Parties}: its methods, called only by
 * those who may, with input that was checked. Identifiers are in their stored
 * form, and `get` and `snapshot` follow a merge.
 *
 * `merge` alone runs as the caller, whom it must ask
 * `party:link-account` of the survivor when a merged party has an account:
 * only the provider knows, in the transaction that moves it.
 */
export type Implementation = Omit<Provider.Methods<Service>, "merge"> & Pick<Service, "merge">;

const MergedIds = Schema.NonEmptyArray(Party.PartyId);

/** Refuses a merge of a party into itself, and a choice of a party that is not in the merge. */
const checkMerge = (
  id: Party.PartyId,
  mergedIds: ReadonlyArray<Party.PartyId>,
  choices: Party.MergeChoices,
): Effect.Effect<void, BizError.ValidationError> => {
  const issues = [
    ...(mergedIds.includes(id)
      ? [new BizError.Issue({ path: ["mergedIds"], message: "Must not name the survivor" })]
      : []),
    ...Array.map(
      Array.filter(["details", "displayName", "extensions"] as const, (field) => {
        const chosen = choices[field];
        return chosen !== undefined && chosen !== id && !mergedIds.includes(chosen);
      }),
      (field) =>
        new BizError.Issue({ path: ["choices", field], message: "Not a party in the merge" }),
    ),
  ];
  return Array.isReadonlyArrayNonEmpty(issues)
    ? Effect.fail(new BizError.ValidationError({ issues }))
    : Effect.void;
};

/** The host's rules for identifiers and addresses, over a command's input. */
const checksOf = (
  schemes: Identifier.IdentifierSchemes["Service"],
  formats: Address.AddressFormats["Service"],
) => {
  /** The identifiers in their stored form, each once. */
  const identifiersOf = (identifiers: ReadonlyArray<Identifier.Identifier>) =>
    Identifier.parseAll(identifiers, ["identifiers"]).pipe(
      Effect.provideService(Identifier.IdentifierSchemes, schemes),
      Effect.map(Array.dedupe),
    );
  const checkAddress = (address: Address.Address, path: ReadonlyArray<string | number> = []) =>
    Effect.mapError(Effect.fromResult(formats.validate(address)), (error) =>
      BizError.at(error, [...path, "address"]),
    );
  return {
    checkAddress,
    /** The fields given, with any identifiers among them in their stored form. */
    normalised: Effect.fnUntraced(function* <
      A extends { readonly identifiers?: ReadonlyArray<Identifier.Identifier> },
    >(input: A) {
      if (input.identifiers === undefined) return input;
      return { ...input, identifiers: yield* identifiersOf(input.identifiers) };
    }),
    /** An identifier to look for, in its stored form. */
    identifierOf: (identifier: NonNullable<Party.PartyQuery["identifier"]>) =>
      BizError.decodeUnknown(Identifier.Identifier)(identifier).pipe(
        Effect.flatMap((each) => Effect.fromResult(schemes.parse(each))),
        Effect.mapError((error) => BizError.at(error, ["identifier"])),
      ),
    /** The identifiers that their schemes take, in their stored form. */
    accepted: (identifiers: ReadonlyArray<Identifier.Identifier>) =>
      Array.getSomes(Array.map(identifiers, (each) => Result.getSuccess(schemes.parse(each)))),
  };
};

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<
  Service,
  never,
  Auth.Authorizer.Authorizer | Identifier.IdentifierSchemes | Address.AddressFormats
> =>
  Effect.gen(function* () {
    const authorize = authorizing(yield* Effect.service(Auth.Authorizer.Authorizer), actions);
    const { checkAddress, normalised, identifierOf, accepted } = checksOf(
      yield* Effect.service(Identifier.IdentifierSchemes),
      yield* Effect.service(Address.AddressFormats),
    );

    /** A new party's input, once the caller may create one. */
    const creating = Effect.fnUntraced(function* (raw: Party.CreateInput) {
      yield* authorize("create", "*");
      const input = yield* normalised(raw);
      yield* Effect.forEach(
        input.addresses ?? [],
        ({ address }, index) => checkAddress(address, ["addresses", index]),
        { concurrency: 1, discard: true },
      );

      return input;
    });

    /** A side of a contact: a stored party, which takes a verb, or a new one. */
    const sideOf = (side: Party.ContactInput["person"], verb: Verb, path: string) =>
      Predicate.isString(side)
        ? Effect.as(authorize(verb, side), side)
        : Effect.catchTag(creating(side), "ValidationError", (error) =>
            Effect.fail(BizError.at(error, [path])),
          );

    /** Asks to read the survivor too, when a read by a merged party's id gives it. */
    const reading = <A, E, R>(
      id: Party.PartyId,
      read: Effect.Effect<A, E, R>,
      idOf: (found: A) => Party.PartyId,
    ) =>
      Effect.gen(function* () {
        yield* authorize("read", id);
        const found = yield* read;
        if (idOf(found) !== id) yield* authorize("read", idOf(found));

        return found;
      });

    return {
      create: Effect.fn("Parties.create")(function* (raw) {
        const input = yield* validated(Party.CreateInput, raw);
        return yield* provider.create(yield* creating(input));
      }),
      addContact: Effect.fn("Parties.addContact")(function* (raw) {
        const input = yield* validated(Party.ContactInput, raw);
        const person = yield* sideOf(input.person, "update", "person");
        const organisation = yield* sideOf(input.organisation, "read", "organisation");
        return yield* provider.addContact({ ...input, person, organisation });
      }),
      get: Effect.fn("Parties.get")(function* (id) {
        return yield* reading(id, provider.get(id), (party) => party.id);
      }),
      find: Effect.fn("Parties.find")(function* (query, request) {
        yield* authorize("list", "*");
        if (query.identifier === undefined) return yield* provider.find(query, request);
        const identifier = yield* identifierOf(query.identifier);
        return yield* provider.find({ ...query, identifier }, request);
      }),
      update: Effect.fn("Parties.update")(function* (id, raw, version) {
        const input = yield* validated(Party.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, yield* normalised(input), version);
      }),
      addRole: Effect.fn("Parties.addRole")(function* (id, raw, version) {
        const role = yield* validated(Party.Role, raw);
        yield* authorize("update", id);
        return yield* provider.addRole(id, role, version);
      }),
      removeRole: Effect.fn("Parties.removeRole")(function* (id, raw, version) {
        const role = yield* validated(Party.Role, raw);
        yield* authorize("update", id);
        return yield* provider.removeRole(id, role, version);
      }),
      addAddress: Effect.fn("Parties.addAddress")(function* (id, raw, version) {
        const input = yield* validated(Party.AddressInput, raw);
        yield* authorize("update", id);
        yield* checkAddress(input.address);
        return yield* provider.addAddress(id, input, version);
      }),
      updateAddress: Effect.fn("Parties.updateAddress")(function* (id, addressId, raw, version) {
        const input = yield* validated(Party.AddressInput, raw);
        yield* authorize("update", id);
        yield* checkAddress(input.address);
        return yield* provider.updateAddress(id, addressId, input, version);
      }),
      removeAddress: Effect.fn("Parties.removeAddress")(function* (id, addressId, version) {
        yield* authorize("update", id);
        return yield* provider.removeAddress(id, addressId, version);
      }),
      addContactMechanism: Effect.fn("Parties.addContactMechanism")(function* (id, raw, version) {
        const input = yield* validated(Party.ContactMechanismInput, raw);
        yield* authorize("update", id);
        return yield* provider.addContactMechanism(id, input, version);
      }),
      updateContactMechanism: Effect.fn("Parties.updateContactMechanism")(
        function* (id, mechanismId, raw, version) {
          const input = yield* validated(Party.ContactMechanismInput, raw);
          yield* authorize("update", id);
          return yield* provider.updateContactMechanism(id, mechanismId, input, version);
        },
      ),
      removeContactMechanism: Effect.fn("Parties.removeContactMechanism")(
        function* (id, mechanismId, version) {
          yield* authorize("update", id);
          return yield* provider.removeContactMechanism(id, mechanismId, version);
        },
      ),
      relate: Effect.fn("Parties.relate")(function* (id, raw, version) {
        const input = yield* validated(Party.RelationshipInput, raw);
        yield* authorize("update", id);
        return yield* provider.relate(id, input, version);
      }),
      unrelate: Effect.fn("Parties.unrelate")(function* (id, kind, partyId, version) {
        yield* authorize("update", id);
        return yield* provider.unrelate(id, kind, partyId, version);
      }),
      linkAccount: Effect.fn("Parties.linkAccount")(function* (id, raw, version) {
        const account = yield* validated(Party.Account, raw);
        yield* authorize("link-account", id);
        return yield* provider.linkAccount(id, account, version);
      }),
      unlinkAccount: Effect.fn("Parties.unlinkAccount")(function* (id, raw, version) {
        const account = yield* validated(Party.Account, raw);
        yield* authorize("link-account", id);
        return yield* provider.unlinkAccount(id, account, version);
      }),
      archive: Effect.fn("Parties.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Parties.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      findDuplicates: Effect.fn("Parties.findDuplicates")(function* (draft) {
        yield* authorize("list", "*");
        const identifiers = accepted(draft.identifiers ?? []);
        return yield* provider.findDuplicates({ ...draft, identifiers });
      }),
      merge: Effect.fn("Parties.merge")(function* (id, rawIds, rawChoices, version) {
        const mergedIds = Array.dedupe(yield* validated(MergedIds, rawIds));
        const choices = yield* validated(Party.MergeChoices, rawChoices ?? {});
        yield* checkMerge(id, mergedIds, choices);
        yield* Effect.forEach([id, ...mergedIds], (each) => authorize("merge", each), {
          concurrency: 1,
          discard: true,
        });
        return yield* provider.merge(id, mergedIds, choices, version);
      }),
      snapshot: Effect.fn("Parties.snapshot")(function* (id, options) {
        return yield* reading(id, provider.snapshot(id, options), ({ partyId }) => partyId);
      }),
    };
  });
