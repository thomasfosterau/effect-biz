import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Ticket from "../Ticket.js";

/** The attributes a policy may read of a ticket. */
const Attributes = Schema.Struct({
  /** The party that asked; absent for a guest. */
  requester: Schema.optionalKey(Auth.Entity.EntityValue),
  /** The organisation it was asked for. */
  organisation: Schema.optionalKey(Auth.Entity.EntityValue),
  /** The staff account answering it. */
  assignee: Schema.optionalKey(Auth.Entity.EntityValue),
  status: Ticket.Status,
  channel: Ticket.Channel,
  priority: Ticket.Priority,
});

type Attributes = typeof Attributes.Type;

/** A ticket's declaration in the host's `AuthorizationModel`. */
export const declaration: Auth.AuthorizationModel.EntityTypeDecl = { attributes: Attributes };

/** A value under its attribute's name, or nothing when there is none. */
const when = <A, B>(value: Option.Option<A>, attributes: (value: A) => B) =>
  Option.match(value, { onNone: () => ({}), onSome: attributes });

const partyValue = (id: Party.PartyId) =>
  Auth.Entity.entityValue(Auth.Entity.ref(Party.ENTITY, id));

const attributesOf = (ticket: Ticket.Ticket): Attributes => ({
  ...when(Ticket.requesterPartyId(ticket.requester), (id) => ({ requester: partyValue(id) })),
  ...when(ticket.organisationId, (id) => ({ organisation: partyValue(id) })),
  ...when(ticket.assignee, (account) => ({ assignee: Auth.Entity.entityValue(account) })),
  status: ticket.status,
  channel: ticket.channel,
  priority: ticket.priority,
});

/** A ticket as effect-auth decides on it. */
export const entityOf = (ticket: Ticket.Ticket): Auth.Entity.Entity =>
  Auth.Entity.entity(Auth.Entity.ref(Ticket.ENTITY, ticket.id), {
    attributes: attributesOf(ticket),
  });

/**
 * What a list's policies may read of a ticket. Not its assignee: a scope
 * needs one entity type for each reference, and staff accounts may be of any.
 */
export const binding: Auth.ReadScope.Binding = {
  resourceType: Ticket.ENTITY,
  attributes: {
    requester: { entity: Party.ENTITY },
    organisation: { entity: Party.ENTITY },
    status: "Text",
    channel: "Text",
    priority: "Text",
  },
};

/** Whether a scope compiled against {@link binding} admits a ticket. */
export const admits = (scope: Auth.ReadScope.ReadScope, ticket: Ticket.Ticket): boolean =>
  Auth.ReadScope.matches(scope, {
    requester: Option.getOrNull(Ticket.requesterPartyId(ticket.requester)),
    organisation: Option.getOrNull(ticket.organisationId),
    status: ticket.status,
    channel: ticket.channel,
    priority: ticket.priority,
  });
