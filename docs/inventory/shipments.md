# Shipments

A shipment takes what is [set aside](reservations.md) for sales orders to a customer. The [module's example](README.md#example) ships one.

1. **`create`** drafts it, from one warehouse, for one order or several that go to one address (`inventory.different-recipients`). It has all that is set aside for them and in no other shipment, or the part that `lines` says. An order that ships complete is refused until all of it is set aside (`inventory.ships-complete`).
2. **`start`** gives it to pickers. This is optional.
3. **`pickList`** says what to pick, in the order of the locations' codes. Give it several shipments to pick them in one round.
4. **`pick`** says what was picked, by location and lot. Without lines, all of it was, from where it was set aside.
5. **`pack`** closes the packages. What was not picked is no longer part of the shipment: it stays promised to the order, and goes with the next one.
6. **`book`** books one of the services that `quote` lists, when the host has `Carriers`. This is optional too.
7. **`ship`** lets it leave. Now its stock is the customer's.
8. **`deliver`** says that it arrived.

`cancel` ends one that has not left. What it had stays set aside for the orders.

`deliveryNote` has what the note that goes with it says: the lines with their lots, and what is still to come of each.

## Carriers

`./inventory/Carriers` is the port to those who carry shipments: `quote`, `createLabel` and `track`. A label is asked for with the same `idempotencyKey` each time for one shipment, so that a booking that is tried again is made once.

## Where it goes

A shipment has the address it is created with, or the one that the host's `ShippingAddresses` gives. It keeps that address, so shipments hold personal data. No event does.

## Events

`inventory.shipment.created`, `.updated`, `.picking-started`, `.packed`, `.shipped`, `.delivered` and `.cancelled`. `.shipped` and `.delivered` say how much of which order's line.
