# Queues and routing

A queue is a team's share of a company's [tickets](tickets.md): Billing, or Support in French. Rules say which queue a new ticket goes to, and the queue says who gets it. A company that sets up neither has its tickets in no queue.

## Example

```ts
import { Effect, Option } from "effect";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";

const ana = { type: "User", id: "ana" };
const lee = { type: "User", id: "lee" };

export const setUp = Effect.gen(function* () {
  const queues = yield* Queues.Queues;
  const routing = yield* TicketRouting.TicketRouting;
  const support = yield* queues.create({
    name: "Support",
    members: [ana, lee],
    assignment: "in-turn",
  });
  const billing = yield* queues.create({ name: "Billing", members: [lee] });
  yield* routing.configure({
    rules: [
      { name: "About money", when: { categories: ["Billing", "Refunds"] }, queueId: billing.id },
    ],
    defaultQueueId: Option.some(support.id),
  });
});

console.log(Effect.isEffect(setUp)); // true
```

The provider's subscriber does the routing, so give it to the host's [dispatcher](../core/events.md). [The database package's](../orm/service.md#subscribers) is `TicketSubscriber.routeOpened`. Without it no ticket is routed.

## Who gets a ticket (`./Queue`)

`assignment` is how a queue gives its tickets out:

| `assignment` | A ticket goes to |
| --- | --- |
| `by-hand` (unless given) | nobody, until staff assign it |
| `in-turn` | the member after the one who had the last |
| `fewest-open` | the member with the fewest tickets that are not finished, in any queue; of several, the one whose turn comes first |

Two tickets that come at once go to two people. A queue with no members leaves its tickets with nobody. Being a member grants nothing: what an account may do is still for the host's policies.

## Which queue (`./RoutingRules`)

Rules are tried in order, and the first that a ticket fits decides. A rule may ask for:

- `categories`, to the letter;
- `channels` and `priorities`;
- `languages`: `"fr"` admits `"fr-CA"` too. A ticket has a `language` only when whoever opened it gave one;
- `customerGroups`: the `group` in the [customer profile](../party/parties.md) of the ticket's organisation with the company, or else in the requester's. A guest is in no group, whoever has their address.

Any value of a condition will do, and every condition given must hold. A ticket that fits no rule goes to `defaultQueueId`, or to no queue where there is none. `RoutingRules.queueFor` is the decision itself, a pure function, which a screen can use to try rules out.

`configure` replaces all the rules; send a rule's `id` back to keep it. `get` is `None` for a company that has set none.

**A ticket is routed once**, just after it was opened. Changing the rules moves no ticket, and a rule never undoes what staff did: a ticket they have put in a queue stays there, and whoever they gave it to keeps it.

## Moving a ticket

`Tickets.moveToQueue(id, queueId)` puts a ticket in another queue of its company. Whoever has it keeps it when they are a member there, or when it is resolved or closed; otherwise the new queue gives it out. `Tickets.find({ queue })` lists a queue's tickets.

## Archiving a queue

An archived queue takes no more tickets, and keeps those it has. One that a rule or the default names is refused (`service.queue-in-use`) until the rules name another.

## Who may do it

| Action | Asked by |
| --- | --- |
| `ticket-queue:create`, `ticket-queue:list` | `create`, `find`, on `TicketQueue::"*"` |
| `ticket-queue:read`, `:update`, `:archive`, `:restore` | `get`, `update`, `archive`, `restore`, on the queue |
| `ticket-routing:read`, `ticket-routing:configure` | `TicketRouting`, on `TicketRouting::"*"` |
| `ticket:move-to-queue` | `Tickets.moveToQueue`, on the ticket |

Add `Queues.actions` and `TicketRouting.actions` to the host's model. A policy may read a ticket's `queue`, but not one for `ticket:customer-read`.

Customers see nothing of this: neither their views of a ticket nor a guest's receipt says that there are queues.

## Events and APIs

`service.queue.created`, `.updated`, `.archived` and `.restored`, and `service.routing.configured`, carry ids. `service.ticket.queued` names the queue, the one before it and the rule, each by its id; `service.ticket.assigned` follows when somebody else got the ticket.

`HttpApi.QueueGroup` serves `/ticket-queues` and `/ticket-routing`, and `Rpc.QueueRpcs` the same with the prefix `ticket-queues.`. Moving a ticket is in the staff group. The staff list filters by `queueId`.
