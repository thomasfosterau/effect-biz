# @thomasfosterau/effect-biz-cloudflare

Cloudflare's services as providers of effect-biz's ports, a file for each. `CloudflarePdf` is core's `./templates/PdfRenderer` over [Browser Run](https://developers.cloudflare.com/browser-run/quick-actions/pdf-endpoint/). `QueuePublisher` (over a Worker's binding) and `QueueHttpPublisher` (over Cloudflare's API) are core's `./EventPublisher`, and `QueueConsumer` runs core's `./EventConsumer`s over a batch of a Worker's `queue()`. Guide: [`docs/cloudflare/`](../../docs/cloudflare/README.md).

## Boundary

Imports core's foundation and the ports it fills, and no domain module, so that it needs no peer but `effect`. `CloudflarePdf` calls Cloudflare through `effect/http`, with no SDK. Only `QueueHttpPublisher` imports `@distilled.cloud/cloudflare`, so that a Worker's bundle has none of it, and no declaration names it. The types of a Worker's queue are declared here, as the few members that are used: `@cloudflare/workers-types` is not a dependency. Core never imports this package.

## Invariants

Of every file:

- **No test reaches Cloudflare**, and no secret is in an error, a log or a fixture.

Of `CloudflarePdf`:

- **Nothing of a page is logged or put in an error**, nor the token or the account: only the status and the codes of Cloudflare's errors, whose messages may quote the page.
- **No script of a page is run, and Cloudflare keeps nothing**: `setJavaScriptEnabled: false` and `cacheTTL=0` are not options.
- **The path is `/browser-run/pdf`**: `/browser-rendering/pdf` is deprecated.
- **What is not a PDF is never returned**, whatever its status.

Of the queues:

- **A message's body is the event's CloudEvents JSON**, sent as `json`. Changing it breaks receivers.
- **`EventRejected` only for what is in a message** (`internal/queueBatch.ts`): its size, or an error of Cloudflare's about the request. A refused batch is halved until the event at fault is alone, so the others are sent. A token, a queue not found, and anything unknown are `Unavailable`.
- **Nothing is retried here**: the dispatcher does that. Distilled's retries are off.
- **Errors and logs have codes and tags only**, as Cloudflare's messages may quote an event.
- **A message is never acknowledged unless every consumer is done with it.** One that can't be read is retried, which is the only way to the dead-letter queue.
