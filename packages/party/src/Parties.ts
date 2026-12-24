/**
 * The party service: every command that changes a party, and the reads.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` whether
 * the `CurrentPrincipal` may (one of {@link actions}, on the party), then
 * loads, decides and commits in one unit of work, recording its event
 * (`./PartyEvent`) in the same batch. Identifiers and addresses are checked
 * through core's localisation ports, and the host's own fields through its
 * `ExtensionRegistry`.
 *
 * A command takes the version the caller loaded as its last argument; when
 * the party has moved on since, it is `ConcurrencyConflict`. Without one it
 * applies to the party as it is.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Duplicate from "./Duplicate.js";
import * as Commands from "./internal/commands.js";
import * as ProfileMerge from "./internal/mergeProfiles.js";
import * as Party from "./Party.js";
import * as PartyEvent from "./PartyEvent.js";
import * as PartyRepository from "./PartyRepository.js";
import * as PartySnapshot from "./PartySnapshot.js";
import * as Profile from "./Profile.js";
import * as ProfileRepository from "./ProfileRepository.js";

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
 * All but two are on the party (`Party::"<id>"`). `party:create` is on the
 * new party's id, and `party:list`, which {@link Parties}' `find` and
 * `findDuplicates` ask for, on `Party::"*"`: it grants every party of the
 * tenant. `party:merge` is asked of every party in a merge.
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
    query: PartyRepository.PartyQuery,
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
 * @effect-expect-leaking CurrentPrincipal
 */
export class Parties extends Context.Service<Parties, Service>()(
  "@effect-biz-party/Parties/Parties",
) {}

/** Checks a command's input against its schema, for a caller the types did not hold. */
const validated = <A>(schema: Schema.Codec<A, unknown>, input: A) =>
  BizError.decodeUnknown(Schema.toType(schema))(input);

/** A validation result as an effect, its paths prefixed. */
const checked = <A>(
  result: Parameters<typeof Effect.fromResult<A, BizError.ValidationError>>[0],
  path: ReadonlyArray<string | number>,
): Effect.Effect<A, BizError.ValidationError> =>
  Effect.mapError(Effect.fromResult(result), (error) => BizError.at(error, path));

/** Every item of a paged read, however many pages it takes. */
const everyPage = <A, E, R>(
  read: (request: Page.Request) => Effect.Effect<Page.Page<A>, E, R>,
  request: Page.Request = { limit: Page.maxLimit },
): Effect.Effect<ReadonlyArray<A>, E, R> =>
  Effect.flatMap(read(request), ({ items, nextCursor }) =>
    Option.match(nextCursor, {
      onNone: () => Effect.succeed(items),
      onSome: (cursor) =>
        Effect.map(everyPage(read, { limit: Page.maxLimit, cursor }), (rest) => [
          ...items,
          ...rest,
        ]),
    }),
  );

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
    ...Arr.map(
      Arr.filter(["details", "displayName", "extensions"] as const, (field) => {
        const chosen = choices[field];
        return chosen !== undefined && chosen !== id && !mergedIds.includes(chosen);
      }),
      (field) =>
        new BizError.Issue({ path: ["choices", field], message: "Not a party in the merge" }),
    ),
  ];
  return Arr.isReadonlyArrayNonEmpty(issues)
    ? Effect.fail(new BizError.ValidationError({ issues }))
    : Effect.void;
};

/** The address a company's profile of a party names for a purpose, if any. */
const profileAddress = (
  { customers, suppliers }: ProfileRepository.ProfileRepository["Service"],
  id: Profile.ProfileId,
  purpose: PartySnapshot.Purpose,
): Effect.Effect<
  Option.Option<Party.PartyAddressId>,
  BizError.Unavailable,
  Tenancy.TenantContext
> =>
  purpose === "remittance"
    ? Effect.map(suppliers.getMany([id]), (found) =>
        Option.flatMap(Arr.head(found), ({ remittanceAddressId }) => remittanceAddressId),
      )
    : Effect.map(customers.getMany([id]), (found) =>
        Option.flatMap(Arr.head(found), ({ billingAddressId, shippingAddressId }) =>
          purpose === "billing" ? billingAddressId : shippingAddressId,
        ),
      );

const ref = (id: string): Auth.Entity.EntityRef => Auth.Entity.ref(Party.ENTITY, id);

/** Any of a party's own commands. */
type CommandOf =
  | Commands.Update
  | Commands.AddRole
  | Commands.RemoveRole
  | Commands.AddAddress
  | Commands.UpdateAddress
  | Commands.RemoveAddress
  | Commands.AddContactMechanism
  | Commands.UpdateContactMechanism
  | Commands.RemoveContactMechanism
  | Commands.Relate
  | Commands.Unrelate
  | Commands.LinkAccount
  | Commands.UnlinkAccount
  | Commands.Absorb
  | Commands.MergeInto
  | Commands.Repoint;

/** The services the party service is built from. */
interface Dependencies {
  readonly repository: PartyRepository.PartyRepository["Service"];
  readonly profiles: ProfileRepository.ProfileRepository["Service"];
  readonly unitOfWork: UnitOfWork.UnitOfWork["Service"];
  readonly recorder: EventRecorder.EventRecorder["Service"];
  readonly ids: Id.IdGenerator["Service"];
  readonly schemes: Identifier.IdentifierSchemes["Service"];
  readonly formats: Address.AddressFormats["Service"];
  readonly registry: Extension.ExtensionRegistry["Service"];
  readonly authorizer: Auth.Authorizer.Authorizer["Service"];
}

const serviceOf = ({
  repository,
  profiles,
  unitOfWork,
  recorder,
  ids,
  schemes,
  formats,
  registry,
  authorizer,
}: Dependencies): Service => {
  const authorize = (verb: Verb, id: string) =>
    Effect.provideService(
      Authorization.authorize(actions.action(verb), ref(id)),
      Auth.Authorizer.Authorizer,
      authorizer,
    );
  const generate = <K extends string>(schema: Id.IdSchema<K>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  const checkIdentifiers = (identifiers: ReadonlyArray<Identifier.Identifier>) =>
    Effect.provideService(
      Identifier.parseAll(identifiers, ["identifiers"]),
      Identifier.IdentifierSchemes,
      schemes,
    );
  const checkAddress = (address: Address.Address, path: ReadonlyArray<string | number>) =>
    checked(formats.validate(address), [...path, "address"]);

  /** Refuses an identifier another party has. The error names its scheme only: the value may be personal. */
  const ensureUnique = (id: Party.PartyId, identifiers: ReadonlyArray<Identifier.Identifier>) =>
    Effect.forEach(
      identifiers,
      (identifier) =>
        Effect.flatMap(repository.find({ identifier, archived: "include" }), ({ items }) =>
          Arr.every(items, (party) => party.id === id)
            ? Effect.void
            : Effect.fail(
                new BizError.AlreadyExists({ entity: "PartyIdentifier", key: identifier.scheme }),
              ),
        ),
      { concurrency: 1, discard: true },
    );

  /** Runs one of a party's own commands; the caller has authorised it and opens the transaction. */
  const executeAny = (id: Party.PartyId, command: CommandOf, version?: number) =>
    repository
      .execute(Commands.aggregate, id, command, version)
      .pipe(Effect.provideService(EventRecorder.EventRecorder, recorder));

  /** The same, refusing a merged party: failing here drops the write it staged. */
  const execute = (id: Party.PartyId, command: CommandOf, version?: number) =>
    Effect.flatMap(executeAny(id, command, version), (party) =>
      Commands.ensureNotMerged(party, Str.uncapitalize(command._tag)),
    );

  /** A party's own command as one authorised transaction, for those no business rule refuses. */
  const change = (id: Party.PartyId, command: CommandOf, version?: number, verb: Verb = "update") =>
    authorize(verb, id).pipe(
      Effect.andThen(UnitOfWork.within(unitOfWork, execute(id, command, version))),
      Effect.catchTags({ AlreadyExists: Effect.die, BusinessRuleViolation: Effect.die }),
    );

  /** Archives or restores: the repository's own command, and its event at the version it made. */
  const setArchived = (verb: "archive" | "restore", id: Party.PartyId, version?: number) => {
    const event = verb === "archive" ? PartyEvent.Archived : PartyEvent.Restored;
    return Effect.andThen(
      authorize(verb, id),
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = version ?? (yield* repository.get(id)).audit.version;
          const party = yield* Effect.flatMap(repository[verb](id, current), (changed) =>
            Commands.ensureNotMerged(changed, verb),
          );
          yield* recorder.record(
            event.of({
              aggregate: { kind: Party.ENTITY, id, version: party.audit.version },
              payload: { partyId: id },
            }),
          );
          return party;
        }),
      ),
    );
  };

  /** The party with this id, or the one it was merged into, each authorised. */
  const read = (
    id: Party.PartyId,
  ): Effect.Effect<
    Party.Party,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  > =>
    Effect.andThen(
      authorize("read", id),
      Effect.flatMap(repository.get(id), (party) =>
        Option.match(party.mergedInto, { onNone: () => Effect.succeed(party), onSome: read }),
      ),
    );

  /** Every party that matches, however many pages they take. */
  const findAll = (query: PartyRepository.PartyQuery) =>
    everyPage((request) => repository.find(query, request));

  /** Moves the merged parties' profiles to the survivor. */
  const mergeProfiles = Effect.fnUntraced(function* (
    survivor: Party.Party,
    merged: ReadonlyArray<Party.Party>,
  ) {
    const all = [survivor, ...merged];
    const keptFor = (id: Party.PartyAddressId) => Commands.mergedAddressId(all, id);
    const ofAll = <A>(
      find: (
        partyId: Party.PartyId,
      ) => Effect.Effect<
        ReadonlyArray<A>,
        BizError.ValidationError | BizError.Unavailable,
        Tenancy.TenantContext
      >,
    ) =>
      Effect.map(
        Effect.forEach(all, ({ id }) => find(id), { concurrency: 1 }),
        Arr.flatten,
      );
    const customers = yield* ofAll((partyId) =>
      everyPage((request) => profiles.customers.find({ eq: { partyId } }, request)),
    );
    const suppliers = yield* ofAll((partyId) =>
      everyPage((request) => profiles.suppliers.find({ eq: { partyId } }, request)),
    );
    yield* Effect.forEach(
      R.values(Arr.groupBy(customers, ({ companyId }) => companyId)),
      ProfileMerge.customers(profiles.customers, recorder, survivor.id, keptFor),
      { concurrency: 1, discard: true },
    );
    yield* Effect.forEach(
      R.values(Arr.groupBy(suppliers, ({ companyId }) => companyId)),
      ProfileMerge.suppliers(profiles.suppliers, recorder, survivor.id, keptFor),
      { concurrency: 1, discard: true },
    );
  });

  /** A new party's fields, checked and authorised, before its transaction. */
  const prepare = Effect.fnUntraced(function* (input: Party.CreateInput) {
    const id = yield* generate(Party.PartyId);
    yield* authorize("create", id);
    const identifiers = Arr.dedupe(yield* checkIdentifiers(input.identifiers ?? []));
    const extensions = yield* registry.validate(Party.ENTITY, input.extensions ?? {});
    const addresses = yield* Effect.forEach(
      input.addresses ?? [],
      (each, index) =>
        Effect.andThen(
          checkAddress(each.address, ["addresses", index]),
          Effect.map(generate(Party.PartyAddressId), (addressId) =>
            Commands.toAddress(addressId, each, each.makeDefault),
          ),
        ),
      { concurrency: 1 },
    );
    const contactMechanisms = yield* Effect.forEach(
      input.contactMechanisms ?? [],
      (each) =>
        Effect.map(generate(Party.ContactMechanismId), (mechanismId) =>
          Commands.toContactMechanism(mechanismId, each, each.makePreferred),
        ),
      { concurrency: 1 },
    );
    return {
      id,
      displayName: input.displayName ?? Party.displayNameOf(input.details),
      details: input.details,
      roles: Arr.dedupe(input.roles ?? []),
      identifiers,
      addresses: Commands.settleAddresses(addresses),
      contactMechanisms: Commands.settleContactMechanisms(contactMechanisms),
      accounts: [],
      tags: Arr.dedupe(input.tags ?? []),
      extensions,
      mergedInto: Option.none(),
    };
  });

  type Draft = Effect.Success<ReturnType<typeof prepare>>;

  /** Stages a new party and its events; the caller opens the transaction. */
  const store = Effect.fnUntraced(function* (
    draft: Draft,
    relationships: ReadonlyArray<Party.Relationship> = [],
  ) {
    const { id } = draft;
    yield* ensureUnique(id, draft.identifiers);
    const party = new Party.Party({ ...draft, relationships, audit: yield* Audit.created });
    yield* repository.insert(party);
    const aggregate = { kind: Party.ENTITY, id, version: party.audit.version };
    yield* recorder.record(
      PartyEvent.Created.of({
        aggregate,
        payload: {
          partyId: id,
          kind: party.details._tag,
          roles: party.roles,
          extensions: registry.publishable(Party.ENTITY, party.extensions),
        },
      }),
    );
    yield* Effect.forEach(
      relationships,
      ({ kind, partyId }) =>
        recorder.record(
          PartyEvent.Related.of({
            aggregate,
            payload: { partyId: id, relatedId: partyId, kind },
          }),
        ),
      { concurrency: 1, discard: true },
    );
    return party;
  });

  /** One side of a contact: a stored party's id, or a new party's draft. */
  type Side = Party.PartyId | Draft;

  /** A side ready for its transaction, authorised. A new party's failures are addressed under `path`. */
  const sideOf = (side: Party.ContactInput["person"], verb: Verb, path: ReadonlyArray<string>) =>
    P.isString(side)
      ? Effect.as(authorize(verb, side), side)
      : prepare(side).pipe(
          Effect.catchTag("ValidationError", (error) => Effect.fail(BizError.at(error, path))),
        );

  /** Refuses two new parties that would share an identifier, which no store has seen yet. */
  const checkShared = (left: Side, right: Side) =>
    P.isString(left) || P.isString(right)
      ? Effect.void
      : Option.match(Arr.head(Arr.intersection(left.identifiers, right.identifiers)), {
          onNone: () => Effect.void,
          onSome: ({ scheme }) =>
            Effect.fail(new BizError.AlreadyExists({ entity: "PartyIdentifier", key: scheme })),
        });

  /** The party of a side, in its transaction. */
  const resolve = Effect.fnUntraced(function* (side: Side) {
    return P.isString(side)
      ? yield* Commands.ensureNotMerged(yield* repository.get(side), "addContact")
      : yield* store(side);
  });

  /** The person of a side in its transaction, related to the organisation. */
  const resolveRelated = Effect.fnUntraced(function* (
    side: Side,
    relationship: Party.Relationship,
  ) {
    if (!P.isString(side)) return yield* store(side, [relationship]);
    const person = yield* resolve(side);
    const { kind, partyId, role, title } = relationship;
    const isKnown =
      Option.isNone(role) &&
      Option.isNone(title) &&
      Arr.some(person.relationships, (each) => each.kind === kind && each.partyId === partyId);
    return isKnown ? person : yield* execute(side, new Commands.Relate({ relationship }));
  });

  return {
    create: Effect.fn("Parties.create")(function* (raw) {
      const draft = yield* prepare(yield* validated(Party.CreateInput, raw));
      return yield* UnitOfWork.within(unitOfWork, store(draft));
    }),
    addContact: Effect.fn("Parties.addContact")(function* (raw) {
      const { person, organisation, role, title } = yield* validated(Party.ContactInput, raw);
      const personSide = yield* sideOf(person, "update", ["person"]);
      const organisationSide = yield* sideOf(organisation, "read", ["organisation"]);
      yield* checkShared(personSide, organisationSide);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const contactOf = yield* resolve(organisationSide);
          if (!Party.isOrganisation(contactOf)) {
            return yield* new BizError.BusinessRuleViolation({
              code: "party.contact-not-organisation",
              reason: "A contact is a contact of an organisation",
            });
          }
          const relationship = new Party.Relationship({
            kind: "contact-of",
            partyId: contactOf.id,
            role: Option.fromUndefinedOr(role),
            title: Option.fromUndefinedOr(title),
          });
          const contact = yield* resolveRelated(personSide, relationship);
          return Party.isPerson(contact)
            ? { organisation: contactOf, person: contact }
            : yield* new BizError.BusinessRuleViolation({
                code: "party.contact-not-person",
                reason: "Only a person is a contact of an organisation",
              });
        }),
      );
    }),
    get: Effect.fn("Parties.get")(function* (id) {
      return yield* read(id);
    }),
    find: Effect.fn("Parties.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* registry.checkConditions(Party.ENTITY, query.extensions);
      const { identifier } = query;
      if (identifier === undefined) {
        return yield* repository.find(query, request);
      }
      const parsed = yield* BizError.decodeUnknown(Identifier.Identifier)(identifier).pipe(
        Effect.flatMap((each) => Effect.fromResult(schemes.parse(each))),
        Effect.mapError((error) => BizError.at(error, ["identifier"])),
      );
      return yield* repository.find({ ...query, identifier: parsed }, request);
    }),
    update: Effect.fn("Parties.update")(function* (id, raw, version) {
      const input = yield* validated(Party.UpdateInput, raw);
      yield* authorize("update", id);
      const identifiers = yield* checkIdentifiers(input.identifiers ?? []);
      const extensions = yield* registry.validate(Party.ENTITY, input.extensions ?? {});
      const command = new Commands.Update({
        input:
          input.identifiers === undefined
            ? { ...input, extensions }
            : { ...input, extensions, identifiers },
        publishable: registry.publishable(Party.ENTITY, extensions),
      });
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.andThen(ensureUnique(id, identifiers), execute(id, command, version)),
      );
    }),
    addRole: Effect.fn("Parties.addRole")(function* (id, raw, version) {
      const role = yield* validated(Party.Role, raw);
      return yield* change(id, new Commands.AddRole({ role }), version);
    }),
    removeRole: Effect.fn("Parties.removeRole")(function* (id, raw, version) {
      const role = yield* validated(Party.Role, raw);
      return yield* change(id, new Commands.RemoveRole({ role }), version);
    }),
    addAddress: Effect.fn("Parties.addAddress")(function* (id, raw, version) {
      const input = yield* validated(Party.AddressInput, raw);
      yield* checkAddress(input.address, []);
      const addressId = yield* generate(Party.PartyAddressId);
      return yield* change(id, new Commands.AddAddress({ id: addressId, input }), version);
    }),
    updateAddress: Effect.fn("Parties.updateAddress")(function* (id, addressId, raw, version) {
      const input = yield* validated(Party.AddressInput, raw);
      yield* checkAddress(input.address, []);
      return yield* change(id, new Commands.UpdateAddress({ id: addressId, input }), version);
    }),
    removeAddress: Effect.fn("Parties.removeAddress")(function* (id, addressId, version) {
      return yield* change(id, new Commands.RemoveAddress({ id: addressId }), version);
    }),
    addContactMechanism: Effect.fn("Parties.addContactMechanism")(function* (id, raw, version) {
      const input = yield* validated(Party.ContactMechanismInput, raw);
      const mechanismId = yield* generate(Party.ContactMechanismId);
      return yield* change(
        id,
        new Commands.AddContactMechanism({ id: mechanismId, input }),
        version,
      );
    }),
    updateContactMechanism: Effect.fn("Parties.updateContactMechanism")(
      function* (id, mechanismId, raw, version) {
        const input = yield* validated(Party.ContactMechanismInput, raw);
        return yield* change(
          id,
          new Commands.UpdateContactMechanism({ id: mechanismId, input }),
          version,
        );
      },
    ),
    removeContactMechanism: Effect.fn("Parties.removeContactMechanism")(
      function* (id, mechanismId, version) {
        return yield* change(id, new Commands.RemoveContactMechanism({ id: mechanismId }), version);
      },
    ),
    relate: Effect.fn("Parties.relate")(function* (id, raw, version) {
      const { kind, partyId, role, title } = yield* validated(Party.RelationshipInput, raw);
      yield* authorize("update", id);
      const relationship = new Party.Relationship({
        kind,
        partyId,
        role: Option.fromUndefinedOr(role),
        title: Option.fromUndefinedOr(title),
      });
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.andThen(
          // The other party is one of this tenant's.
          repository.get(partyId),
          execute(id, new Commands.Relate({ relationship }), version),
        ),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    }),
    unrelate: Effect.fn("Parties.unrelate")(function* (id, kind, partyId, version) {
      return yield* change(id, new Commands.Unrelate({ kind, partyId }), version);
    }),
    linkAccount: Effect.fn("Parties.linkAccount")(function* (id, raw, version) {
      const account = yield* validated(Party.Account, raw);
      yield* authorize("link-account", id);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const { items } = yield* repository.find({ account, archived: "include" });
          if (Arr.some(items, (party) => party.id !== id)) {
            return yield* new BizError.AlreadyExists({ entity: "PartyAccount", key: account.type });
          }
          return yield* execute(id, new Commands.LinkAccount({ account }), version);
        }),
      );
    }),
    unlinkAccount: Effect.fn("Parties.unlinkAccount")(function* (id, raw, version) {
      const account = yield* validated(Party.Account, raw);
      return yield* change(id, new Commands.UnlinkAccount({ account }), version, "link-account");
    }),
    archive: Effect.fn("Parties.archive")(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fn("Parties.restore")(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
    findDuplicates: Effect.fn("Parties.findDuplicates")(function* (draft) {
      yield* authorize("list", "*");
      const normalised = {
        ...draft,
        identifiers: Arr.getSomes(
          Arr.map(draft.identifiers ?? [], (each) => Result.getSuccess(schemes.parse(each))),
        ),
      };
      const found = yield* Effect.forEach(
        Duplicate.queriesFor(normalised),
        (query) =>
          Effect.map(repository.find(query, { limit: Page.maxLimit }), ({ items }) => items),
        { concurrency: 1 },
      );
      return Duplicate.rank(
        normalised,
        Arr.dedupeWith(Arr.flatten(found), (left, right) => left.id === right.id),
      );
    }),
    merge: Effect.fn("Parties.merge")(function* (id, rawIds, rawChoices, version) {
      const mergedIds = Arr.dedupe(yield* validated(MergedIds, rawIds));
      const choices = yield* validated(Party.MergeChoices, rawChoices ?? {});
      yield* checkMerge(id, mergedIds, choices);
      yield* Effect.forEach([id, ...mergedIds], (each) => authorize("merge", each), {
        concurrency: 1,
        discard: true,
      });
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const survivor = yield* repository.get(id);
          const merged = yield* Effect.forEach(mergedIds, (each) => repository.get(each), {
            concurrency: 1,
          });
          if (Arr.some(merged, ({ details }) => details._tag !== survivor.details._tag)) {
            return yield* new BizError.BusinessRuleViolation({
              code: "party.merge-kinds-differ",
              reason: "An organisation and a person cannot be merged",
            });
          }
          // An account that moves acts as the survivor from then on.
          if (Arr.some(merged, ({ accounts }) => Arr.isReadonlyArrayNonEmpty(accounts))) {
            yield* authorize("link-account", id);
          }
          const holders = yield* Effect.forEach(mergedIds, (relatedTo) => findAll({ relatedTo }), {
            concurrency: 1,
          });
          yield* mergeProfiles(survivor, merged);
          // First, so that a store that holds an identifier to one party sees it given up before it is taken.
          yield* Effect.forEach(
            merged,
            (each) =>
              Effect.andThen(
                Commands.ensureNotMerged(each, "merge"),
                executeAny(each.id, new Commands.MergeInto({ survivorId: id }), each.audit.version),
              ),
            { concurrency: 1, discard: true },
          );
          yield* Effect.forEach(
            Arr.filter(
              Arr.dedupeWith(Arr.flatten(holders), (left, right) => left.id === right.id),
              (holder) => holder.id !== id && !mergedIds.includes(holder.id),
            ),
            (holder) => execute(holder.id, new Commands.Repoint({ mergedIds, survivorId: id })),
            { concurrency: 1, discard: true },
          );
          const extensions = Arr.reduce(merged, survivor.extensions, (taken, each) => ({
            ...taken,
            ...each.extensions,
          }));
          return yield* execute(
            id,
            new Commands.Absorb({
              merged,
              choices,
              publishable: R.keys(registry.publishable(Party.ENTITY, extensions)),
            }),
            version ?? survivor.audit.version,
          );
        }),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    }),
    snapshot: Effect.fn("Parties.snapshot")(function* (id, { purpose, companyId, from }) {
      const party = yield* read(id);
      const named =
        companyId === undefined
          ? Option.none()
          : yield* profileAddress(profiles, Profile.profileIdOf(companyId, party.id), purpose);
      const address = PartySnapshot.addressFor(party, purpose, named);
      return new PartySnapshot.PartySnapshot({
        partyId: party.id,
        displayName: party.displayName,
        legalName: Party.legalNameOf(party.details),
        address,
        addressLines: Option.match(address, {
          onNone: () => [],
          onSome: (each) => formats.print(each, from === undefined ? {} : { from }),
        }),
        identifiers: party.identifiers,
        email: PartySnapshot.contactFor(party, purpose, "email"),
        phone: PartySnapshot.contactFor(party, purpose, "phone"),
        capturedAt: yield* DateTime.now,
      });
    }),
  };
};

/** What {@link layer} requires. */
type Requirements =
  | PartyRepository.PartyRepository
  | ProfileRepository.ProfileRepository
  | UnitOfWork.UnitOfWork
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | Identifier.IdentifierSchemes
  | Address.AddressFormats
  | Extension.ExtensionRegistry
  | Auth.Authorizer.Authorizer;

/**
 * The {@link Parties} service.
 *
 * It needs the two repositories, the unit of work and event recorder that commit
 * with it, the localisation ports (`Localisation.layerDefault` without a
 * locale package), the host's extensions (`Extension.layerEmpty` for none)
 * and effect-auth's `Authorizer`.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Parties from "@thomasfosterau/effect-biz-party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz-party/ProfileRepository";
 *
 * const program = Effect.gen(function* () {
 *   const parties = yield* Parties.Parties;
 *   const acme = yield* parties.create({
 *     details: new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: ["Acme"] }),
 *     roles: ["customer"],
 *   });
 *   const sam = yield* parties.create({
 *     details: new Party.Person({
 *       givenName: "Sam",
 *       familyName: Option.none(),
 *       preferredName: Option.none(),
 *     }),
 *     contactMechanisms: [{ kind: "email", value: "sam@example.com" }],
 *   });
 *   yield* parties.relate(sam.id, { kind: "contact-of", partyId: acme.id, role: "manager" });
 *   const contacts = yield* parties.find({ relatedTo: acme.id });
 *   return contacts.items.map((party) => party.displayName);
 * });
 *
 * const layer = Parties.layer.pipe(
 *   Layer.provide([
 *     PartyRepository.layerMemory,
 *     ProfileRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Localisation.layerDefault,
 *     Extension.layerEmpty,
 *     Authorization.layerPermissive, // an example only: a host gives its own policies
 *   ]),
 *   Layer.provide(Id.layerSequential),
 * );
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const names = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(tenant),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * );
 * console.log(names); // ["Sam"]
 * ```
 */
export const layer: Layer.Layer<Parties, never, Requirements> = Layer.effect(
  Parties,
  Effect.map(
    Effect.all(
      {
        repository: Effect.service(PartyRepository.PartyRepository),
        profiles: Effect.service(ProfileRepository.ProfileRepository),
        unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
        recorder: Effect.service(EventRecorder.EventRecorder),
        ids: Effect.service(Id.IdGenerator),
        schemes: Effect.service(Identifier.IdentifierSchemes),
        formats: Effect.service(Address.AddressFormats),
        registry: Effect.service(Extension.ExtensionRegistry),
        authorizer: Effect.service(Auth.Authorizer.Authorizer),
      },
      { concurrency: 1 },
    ),
    serviceOf,
  ),
);
