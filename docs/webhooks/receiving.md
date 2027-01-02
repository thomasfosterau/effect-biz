# Receiving these webhooks

What to tell whoever runs a receiver of [the webhooks that you send](README.md). Nothing of it needs Effect, or this package: the webhooks follow [Standard Webhooks](https://www.standardwebhooks.com), which has libraries for most languages, and the events are [CloudEvents](https://cloudevents.io).

## What arrives

A `POST` with the event in JSON as its body:

```http
POST /biz HTTP/1.1
content-type: application/cloudevents+json; charset=UTF-8
webhook-id: 0190a6e4-1c2d-7abc-8def-0123456789ae
webhook-timestamp: 1798761600
webhook-signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=
```

| Header | What it is |
| --- | --- |
| `webhook-id` | The event's id. It is the same each time that the event is sent, a replay included. |
| `webhook-timestamp` | When this attempt was signed, in seconds since 1970. |
| `webhook-signature` | One signature or more, with spaces between them: there are two while a secret is being replaced. One that matches is enough. |

[The wire format](../core/events.md#the-wire-format) has the fields of the body. `type` ends in the version of the event's data, such as `sales.order.confirmed.v1`. Ignore fields and types that you don't know: more can be added.

## Check the signature

Do it before you read anything in the body, and on the bytes as they came: JSON that was parsed and written again has another signature. A library does this for you. By hand, on Node.js:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

// Whether a webhook is from whoever shares the secret, which starts with `whsec_`.
const isGenuine = (secret: string, headers: Headers, body: string): boolean => {
  const id = headers.get("webhook-id") ?? "";
  const timestamp = headers.get("webhook-timestamp") ?? "";
  // One that was signed long ago may be a copy that somebody kept.
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (id === "" || timestamp === "" || !(age <= 300)) return false;

  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();

  return (headers.get("webhook-signature") ?? "").split(" ").some((each) => {
    const [version, signature = ""] = each.split(",");
    const given = Buffer.from(signature, "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
};

// What the sender does, to try it with.
import { Effect, Redacted } from "effect";
import * as WebhookSignature from "@thomasfosterau/effect-biz/WebhookSignature";

const body = '{"type":"sales.order.confirmed.v1"}';
const secret = await Effect.runPromise(WebhookSignature.generateSecret);
const signed = await Effect.runPromise(
  WebhookSignature.sign({ id: "0190a6e4", body, secrets: [secret] }),
);

console.log(isGenuine(Redacted.value(secret), new Headers(signed), body)); // true
console.log(isGenuine(Redacted.value(secret), new Headers(signed), "{}")); // false
```

In an Effect application, [`WebhookSignature.verify`](../core/webhooks.md#check-the-signature) does the same.

Answer a webhook that fails the check with a 400, and don't say why.

## Answer

- **Answer with a 2xx status within 15 seconds.** Anything else is a failure, a redirect too, and the webhook is sent again. Store what came and answer, then do the work.
- **Act on each `webhook-id` once.** The same event can come more than once, such as when your answer was lost. Keep the ids that you have acted on, in the transaction that does the work, for as long as somebody may replay one. Answer a repeat with a 2xx status too. In an application on this package, [`WebhookInbox`](../core/webhooks.md) does that.
- **Don't rely on the order.** An event that failed comes after later ones. The body's `time` says when it happened. Where the order matters, read the record as it is now from the API.
- **Ask for a pause with `retry-after`** on a 429 or a 503, in seconds or as a date: a day at most.
- **Answer 410 to stop them.** The endpoint is then turned off.

A webhook that fails is tried ten times over about three days ([What fails](README.md#what-fails)). Turned on again, an endpoint gets what happens from then on. Whoever looks after the sending application can replay what it missed from the log.

## Replacing the secret

Both the old secret and the new one sign for a while, a day unless it was set otherwise. Change to the new one in that time: every webhook in between passes with either.
