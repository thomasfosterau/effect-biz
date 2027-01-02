/**
 * The queue model: a team's share of the tickets, who is on the team, and how
 * a ticket that comes to it is given to one of them.
 *
 * A {@link Queue} is written only through `./Queues`. Which queue a new ticket
 * goes to is `./RoutingRules`' to say.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Party from "../party/Party.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a queue is: what errors, events and policies name. */
export const ENTITY = "TicketQueue";

/** The id of a queue. */
export const QueueId = Id.make("TicketQueueId");

/** The id of a queue. */
export type QueueId = typeof QueueId.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/**
 * Whom a ticket that comes to a queue is given to: nobody, until staff
 * choose (`by-hand`); each member in turn (`in-turn`); or the member with the
 * fewest tickets that are not finished, in any queue (`fewest-open`).
 */
export const Assignment = Schema.Literals(["by-hand", "in-turn", "fewest-open"]);

/** Whom a ticket that comes to a queue is given to. */
export type Assignment = typeof Assignment.Type;

const Members = Schema.Array(Party.Account).check(Schema.isMaxLength(500));

/** A team's share of a company's tickets. */
export class Queue extends Schema.Class<Queue, { readonly brand: unique symbol }>(
  "@effect-biz/service/Queue/Queue",
)({
  /** Its id. */
  id: QueueId,
  /** The company whose tickets it has. */
  companyId: Tenancy.CompanyId,
  /** What staff call it. */
  name: Name,
  /** The staff accounts that tickets are given to, in the order of their turns. */
  members: Members,
  /** Whom a ticket that comes to it is given to. */
  assignment: Assignment,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new queue is made of. */
export const CreateInput = Schema.Struct({
  /** What staff call it. */
  name: Name,
  /** The staff accounts that tickets are given to, in the order of their turns: nobody by default. */
  members: Schema.optionalKey(Members),
  /** Whom a ticket that comes to it is given to: `"by-hand"` by default. */
  assignment: Schema.optionalKey(Assignment),
});

/** What a new queue is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a queue; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What staff call it. */
  name: Schema.optionalKey(Name),
  /** All its members, in the order of their turns. Who is taken out keeps the tickets they have. */
  members: Schema.optionalKey(Members),
  /** Whom a ticket that comes to it is given to, from now on. */
  assignment: Schema.optionalKey(Assignment),
});

/** What to change of a queue. */
export type UpdateInput = typeof UpdateInput.Type;
