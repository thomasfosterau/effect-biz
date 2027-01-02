# Reservations

A reservation sets stock aside for a line of a document, so that it is not promised twice. This module makes those of transfers itself, and [`SalesLink`](links.md) those of sales orders.

`Reservations.request` says all that a document needs, each time. Asking again for the same changes nothing. A line that asks for less, or is not named any more, gives up what it had, and whoever waits gets it. A line's `dimensions` go with what is promised to the move that takes it.

## Who gets what

What there is is set aside at once, and the rest waits: `isShort` finds these backorders. Each time stock arrives or is given up, it is shared out among those that wait.

`find` takes any field that is listed, and `wantedSince`: what is wanted on a day or later, or has no day and was made since.

Without an `AllocationStrategy` of the host's, whoever wants it soonest is first, and then whoever asked first. `AllocationStrategy.byPriority` goes by the document's `priority` instead. The lot that expires first is taken first, or with `firstIn` the oldest. A line may also ask for one lot or one location.

What is set aside is in particular places: a reservation's `allocations` say how much is where. Only locations that are `isPickable` count.

Stock that was made for a sales order goes to it first, whoever else waits: a line of `Stock.post` says so with `bringsFor`.

`allocate` shares out what there is again. It is only needed when nothing moved but who may have it changed, as when a location becomes pickable.

## When stock goes missing

A count or an adjustment that finds less takes it even when it was set aside. The reservations it was set aside for then wait for more.

## Events

`inventory.reservation.changed` says what is set aside for a line now, and `inventory.reservation.fulfilled` what left for it.
