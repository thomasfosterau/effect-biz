# @thomasfosterau/effect-biz-cloudflare

**Disclaimer:** This is an experiment. Don't use it in production.

Makes PDFs of the printed documents of [`@thomasfosterau/effect-biz`](https://www.npmjs.com/package/@thomasfosterau/effect-biz), such as invoices, with [Cloudflare Browser Run](https://developers.cloudflare.com/browser-run/). It fills core's `PdfRenderer` port over `effect/http`, with no SDK, on Workers, Node and wherever `fetch` is.

Sends effect-biz's domain events to a [Cloudflare queue](https://developers.cloudflare.com/queues/), from a Worker or from anywhere else, and handles them in a Worker, once each: see [the guide to queues](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/cloudflare/queues.md).

## Install

```bash
pnpm add @thomasfosterau/effect-biz @thomasfosterau/effect-biz-cloudflare effect
```

`effect` is a peer (`^4.2.0`). Not on npm yet.

## Example

```typescript
import { Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import * as CloudflarePdf from "@thomasfosterau/effect-biz-cloudflare/CloudflarePdf";

export const layerPdfs = CloudflarePdf.layer({
  accountId: "0123456789abcdef0123456789abcdef",
  apiToken: Redacted.make("..."),
}).pipe(Layer.provide(FetchHttpClient.layer));
```

Provide it to effect-biz's `DocumentFiles`. See [the guide](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/cloudflare/README.md) for the token, the limits and what is sent.

## License

MIT © Thomas Foster
