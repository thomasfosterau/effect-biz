import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as R from "effect/Record";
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
    Arr.map(
      R.values(Arr.groupBy(members, ({ group }) => group)),
      (group) =>
        Arr.findFirst(group, ({ id }) => Option.contains(wanted, id)).pipe(
          Option.orElse(() => Arr.findFirst(group, ({ isLeader }) => isLeader)),
          Option.getOrElse(() => Arr.headNonEmpty(group)),
        ).id,
    ),
  );

/** The addresses with exactly one default of each type. */
export const settleAddresses = (
  addresses: ReadonlyArray<Party.PartyAddress>,
  wanted: Option.Option<Party.PartyAddressId> = Option.none(),
): ReadonlyArray<Party.PartyAddress> => {
  const leaders = leadersOf(
    Arr.map(addresses, ({ id, type, isDefault }) => ({ id, group: type, isLeader: isDefault })),
    wanted,
  );
  return Arr.map(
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
    Arr.map(mechanisms, ({ id, kind, isPreferred }) => ({
      id,
      group: kind,
      isLeader: isPreferred,
    })),
    wanted,
  );
  return Arr.map(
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

/** The member with this id, or `NotFound` naming its kind. */
const member = <A extends { readonly id: string }>(
  members: ReadonlyArray<A>,
  kind: string,
  id: string,
): Effect.Effect<A, BizError.NotFound> =>
  Effect.fromOption(
    Arr.findFirst(members, (each) => each.id === id),
    () => new BizError.NotFound({ entity: kind, id }),
  );

/** The members with the one of `next`'s id replaced by it, in its place. */
const replace = <A extends { readonly id: string }>(
  members: ReadonlyArray<A>,
  next: A,
): ReadonlyArray<A> => Arr.map(members, (each) => (each.id === next.id ? next : each));

const without = <A extends { readonly id: string }>(
  members: ReadonlyArray<A>,
  id: string,
): ReadonlyArray<A> => Arr.filter(members, (each) => each.id !== id);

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

/** A party's aggregate, deciding every command of this package. */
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
      identifiers: Arr.dedupe(input.identifiers ?? current.identifiers),
      tags: Arr.dedupe(input.tags ?? current.tags),
      extensions: {
        ...Struct.omit(current.extensions, input.removeExtensions ?? []),
        ...input.extensions,
      },
    };
    const changed = Arr.filter(
      Struct.keys(next),
      (field) => !Eq.equals(next[field], current[field]),
    );
    return Effect.succeed(
      Arr.isReadonlyArrayNonEmpty(changed)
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
            Type.patch(party, { roles: Arr.filter(party.fields.roles, (each) => each !== role) }),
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
    const others = Arr.filter(
      party.fields.relationships,
      (each) => each.kind !== kind || each.partyId !== partyId,
    );
    return Effect.succeed(
      Arr.some(party.fields.relationships, Eq.equals(relationship))
        ? Decision.unchanged
        : Decision.accept(Type.patch(party, { relationships: [...others, relationship] }), [
            PartyEvent.Related.happened({ partyId: id, relatedId: partyId, kind }),
          ]),
    );
  })
  .handles(Unrelate, (party, { kind, partyId }, { id }) => {
    const others = Arr.filter(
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
      Arr.some(party.fields.accounts, Eq.equals(account))
        ? Decision.unchanged
        : Decision.accept(Type.patch(party, { accounts: [...party.fields.accounts, account] }), [
            PartyEvent.AccountLinked.happened({ partyId: id, account }),
          ]),
    );
  })
  .handles(UnlinkAccount, (party, { account }, { id }) =>
    Effect.succeed(
      Arr.some(party.fields.accounts, Eq.equals(account))
        ? Decision.accept(
            Type.patch(party, {
              accounts: Arr.filter(party.fields.accounts, (each) => !Eq.equals(each, account)),
            }),
            [PartyEvent.AccountUnlinked.happened({ partyId: id, account })],
          )
        : Decision.unchanged,
    ),
  );
