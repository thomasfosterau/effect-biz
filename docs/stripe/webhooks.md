# Webhooks

Verifying and decoding Stripe webhook deliveries.

`Webhook.verify` is a Workers-safe WebCrypto verifier (HMAC-SHA256, constant-time compare, ±300 s tolerance by default, "now" from `Clock`) that needs neither the SDK nor any Node API. Pass the raw body bytes; nothing is decoded until the signature verifies, and every refusal is a `SignatureVerificationError` that never carries the secret. `decodeHandledEvent` narrows a verified event to the handled event types (`handledEventTypes`: `checkout.session.completed`, `customer.subscription.created` / `updated` / `deleted` and `invoice.payment_failed`), decoding the fields of its `data.object` a handler reads; any other type is `Option.none()`.

Stripe treats every non-2xx answer as a failed delivery and retries it for a limited period (see [Stripe's webhook docs](https://docs.stripe.com/webhooks)), so the status mostly tells the operator which side is at fault: a 400 for a bad delivery (an unreadable body, a signature refusal, a signed body that is not an event envelope), a 500 for breakage on this side (a handled event that fails to decode, say after a field moved in a new API version). A fix that ships after the retries stop needs the event resent from the Dashboard.

A valid delivery can arrive more than once, and every copy verifies. Stripe re-sends an event it got no 2xx for (and occasionally sends one twice anyway), and anyone who captured a delivery can replay it until its signing time leaves the tolerance window. Act on each event once with core's [`WebhookInbox`](../core/webhooks.md): it records `event.id` in the same transaction as the handler's writes, and a repeat is acknowledged without acting on it.

```typescript
import { Effect, Option, Redacted, Schema } from "effect";
import * as WebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";
import * as Webhook from "@thomasfosterau/effect-biz-stripe/Webhook";

class UnreadableBodyError extends Schema.TaggedError<
  UnreadableBodyError,
  { readonly brand: unique symbol }
>()("UnreadableBodyError", {}) {}

// Act on a handled event: its `type` narrows `data.object`.
const act = (event: Webhook.HandledEvent) => Effect.logInfo(`Handling ${event.type}`);

const status = (code: number) => Effect.succeed(new Response(null, { status: code }));

// Run it under the tenant whose Stripe account the endpoint is for.
const handle = Effect.fn("handleStripeWebhook")(
  function* (request: Request, secret: Redacted.Redacted<string>) {
    const payload = new Uint8Array(
      yield* Effect.tryPromise({
        try: () => request.arrayBuffer(),
        catch: () => new UnreadableBodyError(),
      }),
    );
    // `Headers.get` answers `null` for an absent header; `verify` takes a
    // missing header as the member left out.
    const signature = request.headers.get(Webhook.SIGNATURE_HEADER);
    const event = yield* signature === null
      ? Webhook.verify({ payload, secret })
      : Webhook.verify({ payload, secret, header: signature });
    return yield* Webhook.decodeHandledEvent(event).pipe(
      Effect.flatMap(
        Option.match({
          // Acknowledge every other type: refusing it makes Stripe retry it.
          onNone: () => Effect.void,
          onSome: (handled) =>
            WebhookInbox.once({ provider: "stripe", eventId: event.id }, act(handled)),
        }),
      ),
      Effect.andThen(status(200)),
      // Breakage on this side: log the id and type, never the payload.
      Effect.catchTag("SchemaError", () =>
        Effect.logError("Handled Stripe event failed to decode").pipe(
          Effect.annotateLogs({ id: event.id, type: event.type }),
          Effect.andThen(status(500)),
        ),
      ),
    );
  },
  Effect.catchTags({
    SignatureVerificationError: () => status(400), // bare: never say which check failed
    SchemaError: () => status(400), // signed, but not an event envelope
    UnreadableBodyError: () => status(400),
    ConcurrencyConflict: () => status(500), // not acted on: have it sent again
    Unavailable: () => status(500),
  }),
);
```

[`examples/webhooks.ts`](https://github.com/thomasfosterau/effect-biz/blob/trunk/packages/stripe/examples/webhooks.ts) is the full version: the secret read through `Config`, an exhaustive `Match` over the handled types, the in-memory `WebhookInbox`, and a demo that signs its own test deliveries with `Webhook.signatureHeader`.

The SDK-based `Webhook.constructEvent` / `constructEventAsync` remain as an optional alternative; they run on an SDK client you provide, `Layer.succeed(Webhook.StripeService, new Stripe(key))` (the verifier uses only the endpoint secret, never the key). They take the secret as a `Redacted`, check the timestamp exactly as `Webhook.verify` does, and refuse with the same messages, plus `SDK_REFUSED_MESSAGE` when the SDK fails for another reason (a signed body that is not JSON, for example). Only they can skip the timestamp check, with a `tolerance` of `"unchecked"`, which accepts a captured delivery forever: use it only to process stored deliveries offline.
