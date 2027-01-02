# Cloudflare

To send and receive domain events over Cloudflare Queues, see [Queues](queues.md).

`@thomasfosterau/effect-biz-cloudflare` makes PDFs of [printed documents](../templates/README.md#files) with [Cloudflare Browser Run](https://developers.cloudflare.com/browser-run/): a browser of Cloudflare's prints the page that the template made.

```ts
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import * as CloudflarePdf from "@thomasfosterau/effect-biz-cloudflare/CloudflarePdf";
import * as DocumentFiles from "@thomasfosterau/effect-biz/templates/DocumentFiles";

// Reads CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
const layerPdfs = CloudflarePdf.layerConfig({ paper: "letter" }).pipe(
  Layer.provide(FetchHttpClient.layer),
);

export const layerFiles = DocumentFiles.layer.pipe(Layer.provide(layerPdfs));

console.log(Layer.isLayer(layerFiles)); // true
```

Create the API token with the `Browser Run - Edit` permission and no other. `CloudflarePdf.layer` takes the account and the token themselves.

## Options

| Option | Default | What it is |
| --- | --- | --- |
| `paper` | `"a4"` | The paper of a page whose style has no `@page` size. The default templates have none. |
| `timeout` | 90 seconds | How long each attempt may take. |
| `retries` | 2 | Retries after Cloudflare is busy, down or unreachable. It waits as long as Cloudflare asks, up to 30 seconds. |

## What is sent

The whole page goes to Cloudflare, with the names, addresses and amounts on it. Cloudflare [says](https://developers.cloudflare.com/browser-run/faq/) that it keeps neither the page nor the PDF once it has answered. Its few seconds of cache are turned off here. The page's scripts are not run, and its logo is loaded from where it is.

To keep documents on your own servers, fill `PdfRenderer` with a browser of your own.

## When it fails

- **`Unavailable`**: Cloudflare is down, busy or slow, or refuses the token. The log has the status and the codes of its errors, and nothing of the page.
- **`templates.pdf-refused`**: Cloudflare will not take the page. The likeliest reason is its size, which may be 32 MiB with the logo when that is a `data:` URL.

Plans [limit](https://developers.cloudflare.com/browser-run/limits/) how often it may be asked: on the free one, once in 10 seconds and for 10 minutes of browser a day. Make PDFs in a subscriber or a workflow rather than while somebody waits, if you print many at once.
