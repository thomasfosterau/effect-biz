/** What `Parties` does, over the stores. */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Duplicate from "@thomasfosterau/effect-biz/party/Duplicate";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import { PartyCommands as Commands } from "@thomasfosterau/effect-biz/party/ProviderInternal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as ProfileMerge from "./mergeProfiles.js";
import { survivorOf } from "./reads.js";
import { PartyStores } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: PartyStores.from("parties"),
    profiles: PartyStores.from("profiles"),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    formats: Effect.service(Address.AddressFormats),
    registry: Effect.service(Extension.ExtensionRegistry),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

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

/** The address a company's profile of a party names for a purpose, if any. */
const profileAddress = (
  { customers, suppliers }: PartyStores["Service"]["profiles"],
  id: Profile.ProfileId,
  purpose: PartySnapshot.Purpose,
): Effect.Effect<
  Option.Option<Party.PartyAddressId>,
  BizError.Unavailable,
  Tenancy.TenantContext
> =>
  purpose === "remittance"
    ? Effect.map(suppliers.getMany([id]), (found) =>
        Option.flatMap(Array.head(found), ({ remittanceAddressId }) => remittanceAddressId),
      )
    : Effect.map(customers.getMany([id]), (found) =>
        Option.flatMap(Array.head(found), ({ billingAddressId, shippingAddressId }) =>
          purpose === "billing" ? billingAddressId : shippingAddressId,
        ),
      );

const serviceOf = ({
  repository,
  profiles,
  unitOfWork,
  recorder,
  ids,
  formats,
  registry,
  authorizer,
}: Effect.Success<typeof dependencies>): Parties.Implementation => {
  const generate = <K extends string>(schema: Id.IdSchema<K>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** Refuses an identifier another party has. The error names its scheme only: the value may be personal. */
  const ensureUnique = (id: Party.PartyId, identifiers: ReadonlyArray<Identifier.Identifier>) =>
    Effect.forEach(
      identifiers,
      (identifier) =>
        Effect.flatMap(repository.find({ identifier, archived: "include" }), ({ items }) =>
          Array.every(items, (party) => party.id === id)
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
      Commands.ensureNotMerged(party, String.uncapitalize(command._tag)),
    );

  /** A party's own command as one transaction, for those no business rule refuses. */
  const change = (id: Party.PartyId, command: CommandOf, version?: number) =>
    UnitOfWork.within(unitOfWork, execute(id, command, version)).pipe(
      Effect.catchTags({ AlreadyExists: Effect.die, BusinessRuleViolation: Effect.die }),
    );

  /** Archives or restores: the repository's own command, and its event at the version it made. */
  const setArchived = (verb: "archive" | "restore") => (id: Party.PartyId, version?: number) => {
    const event = verb === "archive" ? PartyEvent.Archived : PartyEvent.Restored;
    return UnitOfWork.within(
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
    );
  };

  /** Every party that matches, however many pages they take. */
  const findAll = (query: Party.PartyQuery) =>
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
        Array.flatten,
      );
    const customers = yield* ofAll((partyId) =>
      everyPage((request) => profiles.customers.find({ eq: { partyId } }, request)),
    );
    const suppliers = yield* ofAll((partyId) =>
      everyPage((request) => profiles.suppliers.find({ eq: { partyId } }, request)),
    );
    yield* Effect.forEach(
      Record.values(Array.groupBy(customers, ({ companyId }) => companyId)),
      ProfileMerge.customers(profiles.customers, recorder, survivor.id, keptFor),
      { concurrency: 1, discard: true },
    );
    yield* Effect.forEach(
      Record.values(Array.groupBy(suppliers, ({ companyId }) => companyId)),
      ProfileMerge.suppliers(profiles.suppliers, recorder, survivor.id, keptFor),
      { concurrency: 1, discard: true },
    );
  });

  /** A new party's fields, checked before its transaction. */
  const prepare = Effect.fnUntraced(function* (input: Party.CreateInput) {
    const id = yield* generate(Party.PartyId);
    const extensions = yield* registry.validate(Party.ENTITY, input.extensions ?? {});
    const addresses = yield* Effect.forEach(
      input.addresses ?? [],
      (each) =>
        Effect.map(generate(Party.PartyAddressId), (addressId) =>
          Commands.toAddress(addressId, each, each.makeDefault),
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
      roles: Array.dedupe(input.roles ?? []),
      identifiers: input.identifiers ?? [],
      addresses: Commands.settleAddresses(addresses),
      contactMechanisms: Commands.settleContactMechanisms(contactMechanisms),
      accounts: [],
      tags: Array.dedupe(input.tags ?? []),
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

  /** A side ready for its transaction. A new party's failures are addressed under `path`. */
  const sideOf = (side: Party.ContactInput["person"], path: string) =>
    Predicate.isString(side)
      ? Effect.succeed(side)
      : Effect.catchTag(prepare(side), "ValidationError", (error) =>
          Effect.fail(BizError.at(error, [path])),
        );

  /** Refuses two new parties that would share an identifier, which no store has seen yet. */
  const checkShared = (left: Side, right: Side) =>
    Predicate.isString(left) || Predicate.isString(right)
      ? Effect.void
      : Option.match(Array.head(Array.intersection(left.identifiers, right.identifiers)), {
          onNone: () => Effect.void,
          onSome: ({ scheme }) =>
            Effect.fail(new BizError.AlreadyExists({ entity: "PartyIdentifier", key: scheme })),
        });

  /** The party of a side, in its transaction. */
  const resolve = Effect.fnUntraced(function* (side: Side) {
    return Predicate.isString(side)
      ? yield* Commands.ensureNotMerged(yield* repository.get(side), "addContact")
      : yield* store(side);
  });

  /** The person of a side in its transaction, related to the organisation. */
  const resolveRelated = Effect.fnUntraced(function* (
    side: Side,
    relationship: Party.Relationship,
  ) {
    if (!Predicate.isString(side)) return yield* store(side, [relationship]);
    const person = yield* resolve(side);

    const { kind, partyId, role, title } = relationship;
    const isKnown =
      Option.isNone(role) &&
      Option.isNone(title) &&
      Array.some(person.relationships, (each) => each.kind === kind && each.partyId === partyId);
    return isKnown ? person : yield* execute(side, new Commands.Relate({ relationship }));
  });

  return {
    create: Effect.fn("Parties.create")(function* (input) {
      const draft = yield* prepare(input);
      return yield* UnitOfWork.within(unitOfWork, store(draft));
    }),
    addContact: Effect.fn("Parties.addContact")(function* ({ person, organisation, role, title }) {
      const personSide = yield* sideOf(person, "person");
      const organisationSide = yield* sideOf(organisation, "organisation");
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
    get: (id) => survivorOf(repository, id),
    find: Effect.fn("Parties.find")(function* (query, request) {
      yield* registry.checkConditions(Party.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fn("Parties.update")(function* (id, input, version) {
      const extensions = yield* registry.validate(Party.ENTITY, input.extensions ?? {});
      const command = new Commands.Update({
        input: { ...input, extensions },
        publishable: registry.publishable(Party.ENTITY, extensions),
      });
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.andThen(ensureUnique(id, input.identifiers ?? []), execute(id, command, version)),
      );
    }),
    addRole: (id, role, version) => change(id, new Commands.AddRole({ role }), version),
    removeRole: (id, role, version) => change(id, new Commands.RemoveRole({ role }), version),
    addAddress: Effect.fn("Parties.addAddress")(function* (id, input, version) {
      const addressId = yield* generate(Party.PartyAddressId);
      return yield* change(id, new Commands.AddAddress({ id: addressId, input }), version);
    }),
    updateAddress: (id, addressId, input, version) =>
      change(id, new Commands.UpdateAddress({ id: addressId, input }), version),
    removeAddress: (id, addressId, version) =>
      change(id, new Commands.RemoveAddress({ id: addressId }), version),
    addContactMechanism: Effect.fn("Parties.addContactMechanism")(function* (id, input, version) {
      const mechanismId = yield* generate(Party.ContactMechanismId);
      const command = new Commands.AddContactMechanism({ id: mechanismId, input });
      return yield* change(id, command, version);
    }),
    updateContactMechanism: (id, mechanismId, input, version) =>
      change(id, new Commands.UpdateContactMechanism({ id: mechanismId, input }), version),
    removeContactMechanism: (id, mechanismId, version) =>
      change(id, new Commands.RemoveContactMechanism({ id: mechanismId }), version),
    relate: Effect.fn("Parties.relate")(function* (id, input, version) {
      const { kind, partyId, role, title } = input;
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
    unrelate: (id, kind, partyId, version) =>
      change(id, new Commands.Unrelate({ kind, partyId }), version),
    linkAccount: Effect.fn("Parties.linkAccount")(function* (id, account, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const { items } = yield* repository.find({ account, archived: "include" });
          if (Array.some(items, (party) => party.id !== id)) {
            return yield* new BizError.AlreadyExists({ entity: "PartyAccount", key: account.type });
          }
          return yield* execute(id, new Commands.LinkAccount({ account }), version);
        }),
      );
    }),
    unlinkAccount: (id, account, version) =>
      change(id, new Commands.UnlinkAccount({ account }), version),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
    findDuplicates: Effect.fn("Parties.findDuplicates")(function* (draft) {
      const found = yield* Effect.forEach(
        Duplicate.queriesFor(draft),
        (query) =>
          Effect.map(repository.find(query, { limit: Page.maxLimit }), ({ items }) => items),
        { concurrency: 1 },
      );

      return Duplicate.rank(
        draft,
        Array.dedupeWith(Array.flatten(found), (left, right) => left.id === right.id),
      );
    }),
    merge: Effect.fn("Parties.merge")(function* (id, mergedIds, choices, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const survivor = yield* repository.get(id);
          const merged = yield* Effect.forEach(mergedIds, (each) => repository.get(each), {
            concurrency: 1,
          });
          if (Array.some(merged, ({ details }) => details._tag !== survivor.details._tag)) {
            return yield* new BizError.BusinessRuleViolation({
              code: "party.merge-kinds-differ",
              reason: "An organisation and a person cannot be merged",
            });
          }
          // An account that moves acts as the survivor from then on.
          if (Array.some(merged, ({ accounts }) => Array.isReadonlyArrayNonEmpty(accounts))) {
            yield* Effect.provideService(
              Authorization.authorize(
                Parties.actions.action("link-account"),
                Auth.Entity.ref(Party.ENTITY, id),
              ),
              Auth.Authorizer.Authorizer,
              authorizer,
            );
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
            Array.filter(
              Array.dedupeWith(Array.flatten(holders), (left, right) => left.id === right.id),
              (holder) => holder.id !== id && !mergedIds.includes(holder.id),
            ),
            (holder) => execute(holder.id, new Commands.Repoint({ mergedIds, survivorId: id })),
            { concurrency: 1, discard: true },
          );
          const extensions = Array.reduce(merged, survivor.extensions, (taken, each) => ({
            ...taken,
            ...each.extensions,
          }));
          return yield* execute(
            id,
            new Commands.Absorb({
              merged,
              choices: choices ?? {},
              publishable: Record.keys(registry.publishable(Party.ENTITY, extensions)),
            }),
            version ?? survivor.audit.version,
          );
        }),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
    }),
    snapshot: Effect.fn("Parties.snapshot")(function* (id, { purpose, companyId, from }) {
      const party = yield* survivorOf(repository, id);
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

/** The implementation of `Parties` over the stores. */
export const parties = Effect.map(dependencies, serviceOf);
