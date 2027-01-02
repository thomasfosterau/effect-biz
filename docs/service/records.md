# Orders, returns and other records

A [ticket](tickets.md) is often about something: an order, a shipment, the unit with this serial number. It holds a reference to each, whichever module keeps it, and staff can start a return or a replacement from it.

## Example

```ts
import { Effect } from "effect";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";

const order = { type: "SalesOrder", id: "0190a6e4-1c2d-7abc-8def-0123456789ab" };

// Says that a ticket is about an order, and finds every ticket about it.
export const about = Effect.fn(function* (id: Ticket.TicketId) {
  const tickets = yield* Tickets.Tickets;
  yield* tickets.linkRecord(id, { record: order });
  const { items } = yield* tickets.find({ record: order });
  return items;
});

console.log(typeof about); // function
```

## What a link is

**A reference** (`RecordRef`): the record's `type`, such as `SalesOrder`, `SalesReturn` or `ProductVariant`, and its `id`. `system` names another system that holds it, such as a shop's. The module knows nothing of what it refers to, and looks nothing up: whether there is such a record is for whoever links it.

**What was started from the ticket** is linked with `startedFrom`, the record it was made of. Such a link stays: `unlinkRecord` refuses it (`service.record-started`). Linking a record that is already there, or taking off one that is not, changes nothing.

`service.ticket.record-linked` and `.record-unlinked` say so, in the [audit trail](../core/records.md#the-audit-trail) of the record as well as the ticket's. Both commands ask for `ticket:link-record`.

## What a customer sees

**Nothing, until the host says what is theirs.** `CustomerTicket.records` leaves out every record that no check says the customer may see, so that a link made by mistake to another customer's order tells them nothing. A check is given the records of a page of tickets and answers with those that the current customer may see:

```ts
import { Array, Effect } from "effect";
import * as TicketRecords from "@thomasfosterau/effect-biz/service/TicketRecords";

// Anybody may see what is for sale.
const products: TicketRecords.Check = (records) =>
  Effect.succeed(Array.filter(records, ({ type }) => type === "ProductVariant"));

// Give it to the layer of whoever provides the tickets, with the checks of other modules.
export const records = TicketRecords.layer(Effect.succeed([products]));
```

The database package has [the one for sales orders and returns](../orm/service.md#orders-and-returns).

## Returns and replacements

The database package's [`SalesLink`](../orm/service.md#orders-and-returns) starts a return, or drafts an order that sends the goods again, from an order that is on the ticket. It does so as the caller, under sales' own permissions.

## APIs

`POST /tickets/{id}/link-record` and `/unlink-record`, and `GET /tickets?recordType=…&recordId=…`; over RPC, `tickets.ticket.link-record` and `tickets.ticket.unlink-record`, and `concerning.record` of `tickets.ticket.list`.
