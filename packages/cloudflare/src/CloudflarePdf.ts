/**
 * Makes PDFs with Cloudflare's Browser Run, over `effect/http`: a browser of
 * Cloudflare's prints the page.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Config from "effect/Config";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as PdfRenderer from "@thomasfosterau/effect-biz/templates/PdfRenderer";

/** A size of paper that Cloudflare knows by name. */
export type Paper =
  | "a0"
  | "a1"
  | "a2"
  | "a3"
  | "a4"
  | "a5"
  | "a6"
  | "ledger"
  | "legal"
  | "letter"
  | "tabloid";

/** How PDFs are made, besides who asks. */
export interface PageOptions {
  /** The paper, for a page whose style names none: `"a4"` by default. */
  readonly paper?: Paper;
  /** How long each attempt may take: 90 seconds by default. */
  readonly timeout?: Duration.Input;
  /** Retries after Cloudflare is busy, down or unreachable: 2 by default. */
  readonly retries?: number;
}

/** Whose account makes the PDFs, and how. */
export interface Options extends PageOptions {
  /** The id of the Cloudflare account. */
  readonly accountId: string;
  /** An API token of it that may edit Browser Run, and nothing else. */
  readonly apiToken: Redacted.Redacted;
}

/** What an outage is said to be of. */
const SERVICE = "Cloudflare Browser Run";

/** The longest that Cloudflare may ask to be left alone for, and still be asked again. */
const longestWait: Duration.Input = "30 seconds";

/** The statuses that say the page itself will not do, whenever it is sent. */
const refusals = HashSet.make(400, 413);

/** How every PDF starts. */
const isPdf = (content: Uint8Array) =>
  new globalThis.TextDecoder().decode(content.subarray(0, 5)) === "%PDF-";

/** The codes of Cloudflare's errors. Its messages may quote the page, so they are not read. */
const Refusal = Schema.fromJsonString(
  Schema.Struct({ errors: Schema.Array(Schema.Struct({ code: Schema.Finite })) }),
);

const codesOf = ({ text }: HttpClientResponse.HttpClientResponse) =>
  Effect.orElseSucceed(
    Effect.map(Effect.flatMap(text, Schema.decodeUnknownEffect(Refusal)), ({ errors }) =>
      errors.map(({ code }) => code),
    ),
    () => [],
  );

const unavailable = new BizError.Unavailable({ service: SERVICE });

const failureOf = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
  const { status } = response;
  const codes = yield* codesOf(response);
  yield* Effect.logWarning("Cloudflare made no PDF").pipe(Effect.annotateLogs({ status, codes }));

  return yield* HashSet.has(refusals, status)
    ? new BizError.BusinessRuleViolation({
        code: "templates.pdf-refused",
        reason: "Cloudflare refused the page, which may be too large",
        details: Option.some({ status: String(status) }),
      })
    : unavailable;
});

const make = Effect.fnUntraced(function* ({
  accountId,
  apiToken,
  paper = "a4",
  timeout = "90 seconds",
  retries = 2,
}: Options) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.timeout(timeout),
    HttpClient.retryTransient({
      times: retries,
      schedule: Schedule.exponential("1 second").pipe(
        Schedule.while(HttpClient.retryAfterAtMost(longestWait)),
      ),
    }),
  );
  const request = HttpClientRequest.post(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/browser-run/pdf`,
  ).pipe(
    // Cloudflare else keeps the PDF for a few seconds, to answer the same request again.
    HttpClientRequest.setUrlParam("cacheTTL", "0"),
    HttpClientRequest.bearerToken(apiToken),
  );

  return PdfRenderer.PdfRenderer.of({
    render: Effect.fn("CloudflarePdf.render")(
      function* (html) {
        const response = yield* client.execute(
          HttpClientRequest.bodyJsonUnsafe(request, {
            html,
            setJavaScriptEnabled: false,
            // Not before the logo is there.
            gotoOptions: { waitUntil: "load" },
            pdfOptions: {
              format: paper,
              preferCSSPageSize: true,
              printBackground: true,
              tagged: true,
            },
          }),
        );
        if (response.status !== 200) return yield* failureOf(response);
        const content = new Uint8Array(yield* response.arrayBuffer);

        return isPdf(content) ? content : yield* failureOf(response);
      },
      Effect.catchTag("HttpClientError", ({ reason }) =>
        Effect.andThen(
          Effect.logWarning("Cloudflare was not reached").pipe(
            Effect.annotateLogs({ reason: reason._tag }),
          ),
          Effect.fail(unavailable),
        ),
      ),
    ),
  });
});

/**
 * core's `PdfRenderer` on a Cloudflare account. A page is sent to Cloudflare
 * with all that it says; its scripts are not run.
 *
 * Cloudflare down, busy or refusing the token is `Unavailable`. A page that
 * it will not take is a `BusinessRuleViolation`, `templates.pdf-refused`.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Redacted } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import * as CloudflarePdf from "@thomasfosterau/effect-biz-cloudflare/CloudflarePdf";
 * import * as PdfRenderer from "@thomasfosterau/effect-biz/templates/PdfRenderer";
 *
 * const layer = CloudflarePdf.layer({
 *   accountId: "0123456789abcdef0123456789abcdef",
 *   apiToken: Redacted.make("..."),
 * }).pipe(
 *   Layer.provide(FetchHttpClient.layer),
 *   // Stands in for Cloudflare here.
 *   Layer.provide(
 *     Layer.succeed(FetchHttpClient.Fetch, () => Promise.resolve(new Response("%PDF-1.7"))),
 *   ),
 * );
 *
 * const program = PdfRenderer.PdfRenderer.use((pdfs) => pdfs.render("<h1>Invoice</h1>"));
 * Effect.runPromise(Effect.provide(program, layer)).then((pdf) => console.log(pdf.length)); // 8
 * ```
 */
export const layer = (
  options: Options,
): Layer.Layer<PdfRenderer.PdfRenderer, never, HttpClient.HttpClient> =>
  Layer.effect(PdfRenderer.PdfRenderer, make(options));

const account = Config.all({
  accountId: Config.NonEmptyString("CLOUDFLARE_ACCOUNT_ID"),
  apiToken: Config.schema(Schema.Redacted(Schema.NonEmptyString), "CLOUDFLARE_API_TOKEN"),
});

/**
 * The same {@link layer}, with the account and its token read from
 * `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as it is built.
 */
export const layerConfig = (
  options: PageOptions = {},
): Layer.Layer<PdfRenderer.PdfRenderer, Config.ConfigError, HttpClient.HttpClient> =>
  Layer.unwrap(
    Effect.map(account, ({ accountId, apiToken }) => layer({ ...options, accountId, apiToken })),
  );
