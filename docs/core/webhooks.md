# Incoming webhooks

How to act once on an event that a provider, such as a payments service, sends you by webhook. `WebhookInbox` does it, for any provider.

A provider sends an event again when it got no answer, and sometimes for no reason. Every copy is validly signed, and someone who captured one can send it too. So a handler must know which events it has acted on, and must record that in the same transaction as its writes:

```ts
import { Effect, Layer, Ref } from "effect";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as WebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";

const program = Effect.gen(function* () {
  const payments = yield* Ref.make(0);
  // In an application, a command that stages its writes.
  const recordPayment = Ref.update(payments, (count) => count + 1);

  // Call it once the delivery's signature is verified.
  const handle = (eventId: string) =>
    WebhookInbox.once({ provider: "stripe", eventId }, recordPayment);

  yield* handle("evt_1");
  yield* handle("evt_1"); // a repeat: does nothing
  yield* handle("evt_2");
  return yield* Ref.get(payments);
});

const layer = Layer.merge(WebhookInbox.layerMemory, UnitOfWork.layerMemory);
console.log(
  Effect.runSync(
    program.pipe(
      Effect.provide(layer),
      Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    ),
  ),
); // 2
```

`once` gives what the work made, as an `Option`: none for a repeat.

- **The mark commits with the work.** `once` opens the [unit of work](unit-of-work.md), and the commands you call inside join it.
- **Of two deliveries at once, one commits.** The other runs again from the start, and finds the mark.
- **Work that fails leaves no mark.** Answer the provider with an error, and its next attempt runs the work.
- **Answer a repeat with a success**, or the provider keeps sending it.
- **Only what goes through the unit of work happens once.** To send an email or call another service, record a [domain event](events.md) in the work, and do it in a subscriber.

## What you have to get right

- **Verify the signature first.** An id from an unsigned body would let anyone mark an event that is still to come, and you would then ignore the real one. Stripe's is [`Webhook.verify`](../stripe/webhooks.md).
- **Run it under the right tenant.** An event does not say whose it is. Take the tenant from the endpoint, or from the account whose secret signed the event. Marks are apart for each tenant.
- **Name two endpoints apart when both act on the same events**, such as `"stripe/billing"` and `"stripe/shop"`. Under one name, the first to act stops the other.
- **Don't count on order.** A provider may deliver an older event after a newer one. `once` only stops repeats.

## In your database

`@thomasfosterau/effect-biz-orm/WebhookInbox` keeps the marks in Postgres, SQLite or Cloudflare D1. Give its `module` to [`Migrator.run`](../sql/migrations.md) with your others, and provide its `layer` over your `SqlUnitOfWork`. It makes one table, `effect_biz_webhook_inbox`.

Delete old marks on a schedule, such as daily:

```ts
import { Effect } from "effect";
import * as WebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";

// Every tenant's marks that are older than this.
export const cleanUp = WebhookInbox.WebhookInbox.use((inbox) => inbox.purge("90 days"));

console.log(Effect.isEffect(cleanUp)); // true
```

An event that arrives after its mark is gone is acted on again. So keep marks for longer than the provider goes on retrying, and for longer than it lets someone send an old event again by hand. `SqlOutbox.purge` does not touch them.

## Another store

`Testing.webhookInboxContract()` has the cases that an implementation of the port must pass.
