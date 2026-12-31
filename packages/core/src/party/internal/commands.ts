import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Extension from "../../Extension.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Party from "../Party.js";
import * as PartyEvent from "../PartyEvent.js";

/** A party as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Party.ENTITY, Party.Party, {
  events: [
    PartyEvent.Updated,
    PartyEvent.RoleAdded,
    PartyEvent.RoleRemoved,
    PartyEvent.AddressAdded,
    PartyEvent.AddressUpdated,
    PartyEvent.AddressRemoved,
    PartyEvent.ContactMechanismAdded,
    PartyEvent.ContactMechanismUpdated,
    PartyEvent.ContactMechanismRemoved,
    PartyEvent.Related,
    PartyEvent.Unrelated,
    PartyEvent.AccountLinked,
    PartyEvent.AccountUnlinked,
    PartyEvent.Merged,
  ],
});

/** Something a party has several of in groups, one of each group leading (the default, the preferred). */
interface Member {
  readonly id: string;
  readonly group: string;
  readonly isLeader: boolean;
}

/**
 * The ids that lead their groups, exactly one in each: the one asked for,
 * else the one that already leads, else the first.
 */
const leadersOf = (
  members: ReadonlyArray<Member>,
  wanted: Option.Option<string>,
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    Array.map(
      Record.values(Array.groupBy(members, ({ group }) => group)),
      (group) =>
        Array.findFirst(group, ({ id }) => Option.contains(wanted, id)).pipe(
          Option.orElse(() => Array.findFirst(group, ({ isLeader }) => isLeader)),
          Option.getOrElse(() => Array.headNonEmpty(group)),
        ).id,
    ),
  );

/** The addresses with exactly one default of each type. */
export const settleAddresses = (
  addresses: ReadonlyArray<Party.PartyAddress>,
  wanted: Option.Option<Party.PartyAddressId> = Option.none(),
): ReadonlyArray<Party.PartyAddress> => {
  const leaders = leadersOf(
    Array.map(addresses, ({ id, type, isDefault }) => ({ id, group: type, isLeader: isDefault })),
    wanted,
  );
  return Array.map(
    addresses,
    (each) =>
      new Party.PartyAddress({
        ...Struct.omit(each, ["isDefault"]),
        isDefault: HashSet.has(leaders, each.id),
      }),
  );
};

/** The contact mechanisms with exactly one preferred of each kind. */
export const settleContactMechanisms = (
  mechanisms: ReadonlyArray<Party.ContactMechanism>,
  wanted: Option.Option<Party.ContactMechanismId> = Option.none(),
): ReadonlyArray<Party.ContactMechanism> => {
  const leaders = leadersOf(
    Array.map(mechanisms, ({ id, kind, isPreferred }) => ({
      id,
      group: kind,
      isLeader: isPreferred,
    })),
    wanted,
  );
  return Array.map(
    mechanisms,
    (each) =>
      new Party.ContactMechanism({
        ...Struct.omit(each, ["isPreferred"]),
        isPreferred: HashSet.has(leaders, each.id),
      }),
  );
};

/** An address input as a party's address. */
export const toAddress = (
  id: Party.PartyAddressId,
  { type, address, label }: Party.AddressInput,
  isDefault = false,
): Party.PartyAddress =>
  new Party.PartyAddress({ id, type, address, label: Option.fromUndefinedOr(label), isDefault });

/** A contact mechanism input as a party's contact mechanism. */
export const toContactMechanism = (
  id: Party.ContactMechanismId,
  { kind, value, purpose }: Party.ContactMechanismInput,
  isPreferred = false,
): Party.ContactMechanism =>
  new Party.ContactMechanism({
    id,
    kind,
    value,
    purpose: Option.fromUndefinedOr(purpose),
    isPreferred,
  });

export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdateParty",
  {
    input: Schema.toType(Party.UpdateInput),
    /** The extensions of the input its event may carry. */
    publishable: Extension.Extensions,
  },
) {}

export class AddRole extends Schema.TaggedClass<AddRole, { readonly brand: unique symbol }>()(
  "AddRole",
  { role: Party.Role },
) {}

export class RemoveRole extends Schema.TaggedClass<RemoveRole, { readonly brand: unique symbol }>()(
  "RemoveRole",
  { role: Party.Role },
) {}

export class AddAddress extends Schema.TaggedClass<AddAddress, { readonly brand: unique symbol }>()(
  "AddAddress",
  { id: Party.PartyAddressId, input: Schema.toType(Party.AddressInput) },
) {}

export class UpdateAddress extends Schema.TaggedClass<
  UpdateAddress,
  { readonly brand: unique symbol }
>()("UpdateAddress", { id: Party.PartyAddressId, input: Schema.toType(Party.AddressInput) }) {}

export class RemoveAddress extends Schema.TaggedClass<
  RemoveAddress,
  { readonly brand: unique symbol }
>()("RemoveAddress", { id: Party.PartyAddressId }) {}

export class AddContactMechanism extends Schema.TaggedClass<
  AddContactMechanism,
  { readonly brand: unique symbol }
>()("AddContactMechanism", {
  id: Party.ContactMechanismId,
  input: Schema.toType(Party.ContactMechanismInput),
}) {}

export class UpdateContactMechanism extends Schema.TaggedClass<
  UpdateContactMechanism,
  { readonly brand: unique symbol }
>()("UpdateContactMechanism", {
  id: Party.ContactMechanismId,
  input: Schema.toType(Party.ContactMechanismInput),
}) {}

export class RemoveContactMechanism extends Schema.TaggedClass<
  RemoveContactMechanism,
  { readonly brand: unique symbol }
>()("RemoveContactMechanism", { id: Party.ContactMechanismId }) {}

export class Relate extends Schema.TaggedClass<Relate, { readonly brand: unique symbol }>()(
  "Relate",
  { relationship: Schema.toType(Party.Relationship) },
) {}

export class Unrelate extends Schema.TaggedClass<Unrelate, { readonly brand: unique symbol }>()(
  "Unrelate",
  { kind: Party.RelationshipKind, partyId: Party.PartyId },
) {}

export class LinkAccount extends Schema.TaggedClass<
  LinkAccount,
  { readonly brand: unique symbol }
>()("LinkAccount", { account: Party.Account }) {}

export class UnlinkAccount extends Schema.TaggedClass<
  UnlinkAccount,
  { readonly brand: unique symbol }
>()("UnlinkAccount", { account: Party.Account }) {}

/** Takes in parties that are being merged into this one. */
export class Absorb extends Schema.TaggedClass<Absorb, { readonly brand: unique symbol }>()(
  "Absorb",
  {
    merged: Schema.Array(Schema.toType(Party.Party)),
    choices: Party.MergeChoices,
    /** The namespaces its event may carry. */
    publishable: Schema.Array(Schema.String),
  },
) {}

/** Marks this party as merged into another, which has taken everything it held. */
export class MergeInto extends Schema.TaggedClass<MergeInto, { readonly brand: unique symbol }>()(
  "MergeInto",
  { survivorId: Party.PartyId },
) {}

/** Moves this party's relationships from merged parties to the one they were merged into. */
export class Repoint extends Schema.TaggedClass<Repoint, { readonly brand: unique symbol }>()(
  "Repoint",
  { mergedIds: Schema.Array(Party.PartyId), survivorId: Party.PartyId },
) {}

/** The member with this id, or `NotFound` naming its kind. */
const member = <A extends { readonly id: string }>(
  members: ReadonlyArray<A>,
  kind: string,
  id: string,
): Effect.Effect<A, BizError.NotFound> =>
  Effect.fromOption(
    Array.findFirst(members, (each) => each.id === id),
    () => new BizError.NotFound({ entity: kind, id }),
  );

/** The members with the one of `next`'s id replaced by it, in its place. */
const replace = <A extends { readonly id: string }>(
  members: ReadonlyArray<A>,
  next: A,
): ReadonlyArray<A> => Array.map(members, (each) => (each.id === next.id ? next : each));

const without = <A extends { readonly id: string }>(
  members: ReadonlyArray<A>,
  id: string,
): ReadonlyArray<A> => Array.filter(members, (each) => each.id !== id);

/** The id to lead its group, when the input asks for it. */
const wantedBy = <I extends string>(id: I, isWanted = false): Option.Option<I> =>
  isWanted ? Option.some(id) : Option.none();

/** The display name an update leaves: the one given, or one that follows new details it came from. */
const nextDisplayName = (
  current: { readonly displayName: string; readonly details: Party.Details },
  { displayName, details }: Party.UpdateInput,
): string =>
  displayName ??
  (details !== undefined && current.displayName === Party.displayNameOf(current.details)
    ? Party.displayNameOf(details)
    : current.displayName);

/** What two contact mechanisms of one kind are the same by. */
const contactKey = ({ kind, value }: Party.ContactMechanism): string =>
  kind === "phone" ? value.replaceAll(/[\s().-]/g, "").toLowerCase() : value.toLowerCase();

/** Whether two addresses are one, whatever their ids and labels. */
const isSameAddress = (left: Party.PartyAddress, right: Party.PartyAddress): boolean =>
  left.type === right.type && Equal.equals(left.address, right.address);

type Addressed = Pick<Party.Party, "addresses">;

const allAddresses = (parties: ReadonlyArray<Addressed>) =>
  Array.flatMap(parties, ({ addresses }) => addresses);

/** The addresses of parties being merged, each once per type, the first party's first. */
const mergeAddresses = (parties: ReadonlyArray<Addressed>): ReadonlyArray<Party.PartyAddress> =>
  Array.dedupeWith(allAddresses(parties), isSameAddress);

/** The id of the address that stands for one of them once the parties are merged. */
export const mergedAddressId = (
  parties: ReadonlyArray<Addressed>,
  id: Party.PartyAddressId,
): Party.PartyAddressId => {
  const all = allAddresses(parties);
  return Array.findFirst(all, (each) => each.id === id).pipe(
    Option.flatMap((dropped) => Array.findFirst(all, (kept) => isSameAddress(kept, dropped))),
    Option.match({ onNone: () => id, onSome: (kept) => kept.id }),
  );
};

/** Relationships to any of the merged parties, held to the survivor instead: one of each kind to each party. */
const repoint = (
  relationships: ReadonlyArray<Party.Relationship>,
  mergedIds: ReadonlyArray<Party.PartyId>,
  survivorId: Party.PartyId,
): ReadonlyArray<Party.Relationship> =>
  Array.dedupeWith(
    Array.map(relationships, (each) =>
      mergedIds.includes(each.partyId)
        ? new Party.Relationship({ ...Struct.omit(each, ["partyId"]), partyId: survivorId })
        : each,
    ),
    (left, right) => left.kind === right.kind && left.partyId === right.partyId,
  );

/** The party, unless it was merged into another: then it refuses the command. */
export const ensureNotMerged = (
  party: Party.Party,
  command: string,
): Effect.Effect<Party.Party, BizError.InvalidTransition> =>
  Option.isSome(party.mergedInto)
    ? Effect.fail(
        new BizError.InvalidTransition({
          entity: Party.ENTITY,
          id: party.id,
          from: "merged",
          command,
        }),
      )
    : Effect.succeed(party);

/** A party's aggregate, deciding every command of this module. */
export const aggregate = entity.aggregate
  .handles(Update, (party, { input, publishable }, { id }) => {
    const current = party.fields;
    if (input.details !== undefined && input.details._tag !== current.details._tag) {
      return Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "party.kind-fixed",
          reason: "An organisation cannot become a person, nor a person an organisation",
        }),
      );
    }
    const next = {
      details: input.details ?? current.details,
      displayName: nextDisplayName(current, input),
      identifiers: Array.dedupe(input.identifiers ?? current.identifiers),
      tags: Array.dedupe(input.tags ?? current.tags),
      extensions: {
        ...Struct.omit(current.extensions, input.removeExtensions ?? []),
        ...input.extensions,
      },
    };
    const changed = Array.filter(
      Struct.keys(next),
      (field) => !Equal.equals(next[field], current[field]),
    );
    return Effect.succeed(
      Array.isReadonlyArrayNonEmpty(changed)
        ? Decision.accept(Type.patch(party, next), [
            PartyEvent.Updated.happened({ partyId: id, changed, extensions: publishable }),
          ])
        : Decision.unchanged,
    );
  })
  .handles(AddRole, (party, { role }, { id }) =>
    Effect.succeed(
      party.fields.roles.includes(role)
        ? Decision.unchanged
        : Decision.accept(Type.patch(party, { roles: [...party.fields.roles, role] }), [
            PartyEvent.RoleAdded.happened({ partyId: id, role }),
          ]),
    ),
  )
  .handles(RemoveRole, (party, { role }, { id }) =>
    Effect.succeed(
      party.fields.roles.includes(role)
        ? Decision.accept(
            Type.patch(party, { roles: Array.filter(party.fields.roles, (each) => each !== role) }),
            [PartyEvent.RoleRemoved.happened({ partyId: id, role })],
          )
        : Decision.unchanged,
    ),
  )
  .handles(AddAddress, (party, { id: addressId, input }, { id }) =>
    Effect.succeed(
      Decision.accept(
        Type.patch(party, {
          addresses: settleAddresses(
            [...party.fields.addresses, toAddress(addressId, input)],
            wantedBy(addressId, input.makeDefault),
          ),
        }),
        [PartyEvent.AddressAdded.happened({ partyId: id, addressId, type: input.type })],
      ),
    ),
  )
  .handles(UpdateAddress, (party, { id: addressId, input }, { id }) =>
    Effect.map(member(party.fields.addresses, "PartyAddress", addressId), (current) =>
      Decision.accept(
        Type.patch(party, {
          addresses: settleAddresses(
            replace(
              party.fields.addresses,
              // One moved to another type does not take that type's default with it.
              toAddress(addressId, input, current.isDefault && current.type === input.type),
            ),
            wantedBy(addressId, input.makeDefault),
          ),
        }),
        [PartyEvent.AddressUpdated.happened({ partyId: id, addressId, type: input.type })],
      ),
    ),
  )
  .handles(RemoveAddress, (party, { id: addressId }, { id }) =>
    Effect.map(member(party.fields.addresses, "PartyAddress", addressId), ({ type }) =>
      Decision.accept(
        Type.patch(party, {
          addresses: settleAddresses(without(party.fields.addresses, addressId)),
        }),
        [PartyEvent.AddressRemoved.happened({ partyId: id, addressId, type })],
      ),
    ),
  )
  .handles(AddContactMechanism, (party, { id: contactMechanismId, input }, { id }) =>
    Effect.succeed(
      Decision.accept(
        Type.patch(party, {
          contactMechanisms: settleContactMechanisms(
            [...party.fields.contactMechanisms, toContactMechanism(contactMechanismId, input)],
            wantedBy(contactMechanismId, input.makePreferred),
          ),
        }),
        [
          PartyEvent.ContactMechanismAdded.happened({
            partyId: id,
            contactMechanismId,
            kind: input.kind,
          }),
        ],
      ),
    ),
  )
  .handles(UpdateContactMechanism, (party, { id: contactMechanismId, input }, { id }) =>
    Effect.map(
      member(party.fields.contactMechanisms, "ContactMechanism", contactMechanismId),
      (current) =>
        Decision.accept(
          Type.patch(party, {
            contactMechanisms: settleContactMechanisms(
              replace(
                party.fields.contactMechanisms,
                toContactMechanism(
                  contactMechanismId,
                  input,
                  current.isPreferred && current.kind === input.kind,
                ),
              ),
              wantedBy(contactMechanismId, input.makePreferred),
            ),
          }),
          [
            PartyEvent.ContactMechanismUpdated.happened({
              partyId: id,
              contactMechanismId,
              kind: input.kind,
            }),
          ],
        ),
    ),
  )
  .handles(RemoveContactMechanism, (party, { id: contactMechanismId }, { id }) =>
    Effect.map(
      member(party.fields.contactMechanisms, "ContactMechanism", contactMechanismId),
      ({ kind }) =>
        Decision.accept(
          Type.patch(party, {
            contactMechanisms: settleContactMechanisms(
              without(party.fields.contactMechanisms, contactMechanismId),
            ),
          }),
          [PartyEvent.ContactMechanismRemoved.happened({ partyId: id, contactMechanismId, kind })],
        ),
    ),
  )
  .handles(Relate, (party, { relationship }, { id }) => {
    if (relationship.partyId === id) {
      return Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "party.related-to-itself",
          reason: "A party cannot be related to itself",
        }),
      );
    }
    const { kind, partyId } = relationship;
    const others = Array.filter(
      party.fields.relationships,
      (each) => each.kind !== kind || each.partyId !== partyId,
    );
    return Effect.succeed(
      Array.some(party.fields.relationships, Equal.equals(relationship))
        ? Decision.unchanged
        : Decision.accept(Type.patch(party, { relationships: [...others, relationship] }), [
            PartyEvent.Related.happened({ partyId: id, relatedId: partyId, kind }),
          ]),
    );
  })
  .handles(Unrelate, (party, { kind, partyId }, { id }) => {
    const others = Array.filter(
      party.fields.relationships,
      (each) => each.kind !== kind || each.partyId !== partyId,
    );
    return Effect.succeed(
      others.length === party.fields.relationships.length
        ? Decision.unchanged
        : Decision.accept(Type.patch(party, { relationships: others }), [
            PartyEvent.Unrelated.happened({ partyId: id, relatedId: partyId, kind }),
          ]),
    );
  })
  .handles(LinkAccount, (party, { account }, { id }) => {
    if (party.fields.details._tag !== "Person") {
      return Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "party.account-needs-person",
          reason: "Only a person has an account",
        }),
      );
    }
    return Effect.succeed(
      Array.some(party.fields.accounts, Equal.equals(account))
        ? Decision.unchanged
        : Decision.accept(Type.patch(party, { accounts: [...party.fields.accounts, account] }), [
            PartyEvent.AccountLinked.happened({ partyId: id, account }),
          ]),
    );
  })
  .handles(UnlinkAccount, (party, { account }, { id }) =>
    Effect.succeed(
      Array.some(party.fields.accounts, Equal.equals(account))
        ? Decision.accept(
            Type.patch(party, {
              accounts: Array.filter(party.fields.accounts, (each) => !Equal.equals(each, account)),
            }),
            [PartyEvent.AccountUnlinked.happened({ partyId: id, account })],
          )
        : Decision.unchanged,
    ),
  )
  .handles(Absorb, (party, { merged, choices, publishable }, { id }) => {
    const survivor = { ...party.fields, id };
    const all = [survivor, ...merged] as const;
    const mergedIds = Array.map(merged, (each) => each.id);
    const chosen = (choice: Option.Option<Party.PartyId>) =>
      Option.getOrElse(
        Array.findFirst(all, (each) => Option.contains(choice, each.id)),
        () => survivor,
      );
    const extensions = Array.reduce(
      [chosen(Option.fromUndefinedOr(choices.extensions)), ...all].toReversed(),
      survivor.extensions,
      (taken, each) => ({ ...taken, ...each.extensions }),
    );
    return Effect.succeed(
      Decision.accept(
        Type.patch(party, {
          details: chosen(Option.fromUndefinedOr(choices.details)).details,
          displayName: chosen(Option.fromUndefinedOr(choices.displayName ?? choices.details))
            .displayName,
          roles: Array.dedupe(Array.flatMap(all, ({ roles }) => roles)),
          identifiers: Array.dedupe(Array.flatMap(all, ({ identifiers }) => identifiers)),
          addresses: settleAddresses(mergeAddresses(all)),
          contactMechanisms: settleContactMechanisms(
            Array.dedupeWith(
              Array.flatMap(all, ({ contactMechanisms }) => contactMechanisms),
              (left, right) => left.kind === right.kind && contactKey(left) === contactKey(right),
            ),
          ),
          relationships: repoint(
            Array.flatMap(all, ({ relationships }) => relationships),
            mergedIds,
            id,
          ).filter(({ partyId }) => partyId !== id),
          accounts: Array.dedupe(Array.flatMap(all, ({ accounts }) => accounts)),
          tags: Array.dedupe(Array.flatMap(all, ({ tags }) => tags)),
          extensions,
        }),
        [
          PartyEvent.Merged.happened({
            partyId: id,
            mergedIds,
            extensions: Record.filter(extensions, (_, namespace) =>
              publishable.includes(namespace),
            ),
          }),
        ],
      ),
    );
  })
  .handles(MergeInto, (party, { survivorId }) =>
    Effect.succeed(
      Decision.accept(
        Type.patch(party, {
          identifiers: [],
          addresses: [],
          contactMechanisms: [],
          relationships: [],
          accounts: [],
          mergedInto: Option.some(survivorId),
        }),
      ),
    ),
  )
  .handles(Repoint, (party, { mergedIds, survivorId }, { id }) => {
    const moved = Array.filter(party.fields.relationships, ({ partyId }) =>
      mergedIds.includes(partyId),
    );
    return Effect.succeed(
      Array.isReadonlyArrayNonEmpty(moved)
        ? Decision.accept(
            Type.patch(party, {
              relationships: repoint(party.fields.relationships, mergedIds, survivorId),
            }),
            Array.flatMap(moved, ({ kind, partyId }) => [
              PartyEvent.Unrelated.happened({ partyId: id, relatedId: partyId, kind }),
              PartyEvent.Related.happened({ partyId: id, relatedId: survivorId, kind }),
            ]),
          )
        : Decision.unchanged,
    );
  });
