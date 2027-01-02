import * as Party from "../../party/Party.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Queue from "../Queue.js";
import * as Ticket from "../Ticket.js";

/** The attributes a policy may read of a ticket. */
const Attributes = Schema.Struct({
  /** The party that asked; absent for a guest. */
  requester: Schema.optionalKey(Auth.Entity.EntityValue),
  /** The organisation it was asked for. */
  organisation: Schema.optionalKey(Auth.Entity.EntityValue),
  /** The staff account answering it. */
  assignee: Schema.optionalKey(Auth.Entity.EntityValue),
  /** The queue it is in. */
  queue: Schema.optionalKey(Auth.Entity.EntityValue),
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
  ...when(ticket.queueId, (id) => ({
    queue: Auth.Entity.entityValue(Auth.Entity.ref(Queue.ENTITY, id)),
  })),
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
 * Nor its queue, which no customer is told of.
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
