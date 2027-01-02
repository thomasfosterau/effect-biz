# @thomasfosterau/effect-biz-cloudflare

Cloudflare's services as providers of effect-biz's ports. Today one: `CloudflarePdf`, core's `./templates/PdfRenderer` over [Browser Run](https://developers.cloudflare.com/browser-run/quick-actions/pdf-endpoint/). Guide: [`docs/cloudflare/`](../../docs/cloudflare/README.md).

## Boundary

Imports core's foundation and its `./templates/PdfRenderer` only, so that it needs no peer but `effect`. Calls Cloudflare through `effect/http`, with no SDK. Core never imports this package.

## Invariants

- **Nothing of a page is logged or put in an error**, nor the token or the account: only the status and the codes of Cloudflare's errors, whose messages may quote the page.
- **No script of a page is run, and Cloudflare keeps nothing**: `setJavaScriptEnabled: false` and `cacheTTL=0` are not options.
- **No test reaches Cloudflare.** The path is `/browser-run/pdf`; `/browser-rendering/pdf` is deprecated.
- **What is not a PDF is never returned**, whatever its status.
