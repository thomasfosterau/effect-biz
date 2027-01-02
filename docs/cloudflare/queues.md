# Cloudflare Queues

Sends [forwarded events](../core/events.md#forwarding) to a [Cloudflare queue](https://developers.cloudflare.com/queues/), and handles them in a Worker. A message's body is the event in [CloudEvents JSON](../core/events.md#the-wire-format).

| Module                 | What it is                                                       |
| ---------------------- | ---------------------------------------------------------------- |
| `./QueuePublisher`     | The publisher for a Worker, over its queue binding.              |
| `./QueueHttpPublisher` | The publisher for a host outside Workers, over Cloudflare's API. |
| `./QueueConsumer`      | What a Worker's `queue()` handler runs.                          |

## Sending

Give a route the publisher, and the dispatcher the route:

```ts
import { Effect, Schema } from "effect";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Forwarding from "@thomasfosterau/effect-biz/Forwarding";
import * as QueuePublisher from "@thomasfosterau/effect-biz-cloudflare/QueuePublisher";

const OrderConfirmed = DomainEvent.make(
  "sales.order.confirmed",
  Schema.Struct({ orderId: Schema.String }),
);

// `queue` is the Worker's binding: `env.EVENTS`.
const route = (queue: QueuePublisher.QueueBinding) =>
  Forwarding.make("forward.warehouse", {
    publisher: QueuePublisher.make(queue),
    events: [OrderConfirmed],
  });

const forward = Effect.runSync(route({ sendBatch: async () => {} }));
console.log(forward.types); // ["sales.order.confirmed"]
```

Outside Workers, the publisher is `QueueHttpPublisher.make({ accountId, queueId, apiToken })`, an effect that needs an `HttpClient`. Create the token with the `Queues Edit` permission and no other. `layerConfig({ queueId })` reads `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, and provides the publisher as the host's `EventPublisher`.

- **Batches.** A round's events are sent in batches of up to 100 messages and 256 KB, which are [Cloudflare's limits](https://developers.cloudflare.com/queues/platform/limits/).
- **Too large.** An event over 128 KB is a dead letter at once (`EventRejected`), and so is one that Cloudflare refuses for what is in it. The other events of its batch are sent. Keep payloads to ids, and let the receiver load the rest.
- **Anything else is sent again** by the dispatcher (`Unavailable`): an outage, a full or busy queue, and also a token that is refused or a queue that doesn't exist. The log has Cloudflare's code, or the error's tag, and nothing of the event.

## Receiving

```ts
import { Effect, Layer, Schema } from "effect";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventConsumer from "@thomasfosterau/effect-biz/EventConsumer";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as QueueConsumer from "@thomasfosterau/effect-biz-cloudflare/QueueConsumer";

const OrderConfirmed = DomainEvent.make(
  "sales.order.confirmed",
  Schema.Struct({ orderId: Schema.String }),
);

const pick = EventConsumer.make("warehouse.pick", [OrderConfirmed], (event) =>
  Effect.log(`Pick ${event.payload.orderId}`),
);

// In memory here. Use your database's: a Worker forgets its memory, and would handle repeats.
const layer = Layer.merge(Subscriber.layerInboxMemory, UnitOfWork.layerMemory);

export default {
  queue: (batch: QueueConsumer.QueueBatch) =>
    pick.pipe(
      Effect.flatMap((consumer) => QueueConsumer.receiveFromAnyTenant(batch, [consumer])),
      Effect.provide(layer),
      Effect.runPromise,
    ),
};
```

Each message is settled on its own:

| The event | The message |
| --- | --- |
| was handled, now or before, or is of no type that a consumer handles | acknowledged |
| failed in a consumer | retried after 5 seconds, then 10, doubling up to an hour (`retryDelay`) |
| can't be read, or is another tenant's | retried, until it ends in the dead-letter queue |

- **Give the queue a [dead-letter queue](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/).** Without one, Cloudflare deletes a message that has used up its `max_retries`, which is 3 by default.
- **Several consumers** can share a queue. A message comes back when one of them failed, and the others skip it, through the inbox.
- **Trust.** `receiveFromAnyTenant` believes the tenant that an event names, so use it only for a queue that nobody but your own system can write to. `receive` handles only the current tenant's events.
- **Order isn't promised** by Cloudflare. Where it matters, compare the events' `aggregate.version` with the last that you handled.
