/** Integration: what is asked of Cloudflare, and what its answers become, over a stubbed `fetch`. */
import { it } from "@effect/vitest";
import * as PdfRenderer from "@thomasfosterau/effect-biz/templates/PdfRenderer";
import * as Array from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import {
  jsonResponse,
  reachableFrom,
  stubFetch,
  throwing,
  withTestClock,
} from "../../../tests/stubs.ts";
import * as CloudflarePdf from "../src/CloudflarePdf.ts";

const TOKEN = "SECRET-token";
const PAGE = "<p>SECRET page</p>";

const options = { accountId: "acc/1", apiToken: Redacted.make(TOKEN) };

const pdf = () => new Response("%PDF-1.7 made");

/** What Cloudflare says when it makes none, quoting the page. */
const refused = (status: number, headers?: Record<string, string>) =>
  jsonResponse(
    status,
    { success: false, errors: [{ code: 2001, message: `Cannot render ${PAGE}` }] },
    headers,
  );

const renderWith = (
  layer: ReturnType<typeof CloudflarePdf.layerConfig>,
  { http }: ReturnType<typeof stubFetch>,
) =>
  Effect.gen(function* () {
    const services = yield* Layer.build(layer.pipe(Layer.provide(http)));
    const render = PdfRenderer.PdfRenderer.use((pdfs) => pdfs.render(PAGE));

    return yield* withTestClock(render.pipe(Effect.provideContext(services)));
  });

const decodeBody = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

describe("a PDF from Cloudflare", () => {
  it.effect("is asked for once, with no script run and nothing cached", () =>
    Effect.gen(function* () {
      const stub = stubFetch(pdf);
      const made = yield* renderWith(CloudflarePdf.layer(options), stub);

      expect(new TextDecoder().decode(made)).toBe("%PDF-1.7 made");
      expect(stub.calls).toHaveLength(1);
      const [request] = stub.calls;
      expect([request?.method, request?.url.href, request?.headers.get("authorization")]).toEqual([
        "POST",
        "https://api.cloudflare.com/client/v4/accounts/acc%2F1/browser-run/pdf?cacheTTL=0",
        `Bearer ${TOKEN}`,
      ]);
      expect(yield* decodeBody(request?.body)).toEqual({
        html: PAGE,
        setJavaScriptEnabled: false,
        gotoOptions: { waitUntil: "load" },
        pdfOptions: {
          format: "a4",
          preferCSSPageSize: true,
          printBackground: true,
          tagged: true,
        },
      });
    }),
  );

  it.effect("is asked for again while Cloudflare is busy or unreachable", () =>
    Effect.gen(function* () {
      const answers = [
        () => refused(429, { "retry-after": "10" }),
        () => throwing(new Error("connection lost")),
        pdf,
      ];
      const stub = stubFetch((_, attempt) => (answers[attempt - 1] ?? pdf)());
      yield* renderWith(CloudflarePdf.layer(options), stub);
      expect(stub.calls).toHaveLength(3);
    }),
  );

  it.effect("is given up on when Cloudflare asks for a long wait", () =>
    Effect.gen(function* () {
      const stub = stubFetch(() => refused(429, { "retry-after": "3600" }));
      const failure = yield* Effect.flip(renderWith(CloudflarePdf.layer(options), stub));
      expect([failure._tag, stub.calls.length]).toEqual(["Unavailable", 1]);
    }),
  );

  it.effect.each([
    ["a page that is too large", () => refused(413), "BusinessRuleViolation", 1],
    ["a token it does not take", () => refused(403), "Unavailable", 1],
    ["an outage", () => refused(503), "Unavailable", 3],
    ["an answer that is no PDF", () => new Response("<html>"), "Unavailable", 1],
    ["no connection", () => throwing(new Error(`lost ${PAGE}`)), "Unavailable", 3],
  ] as const)("fails for %s, and says nothing of the page or the token", ([, answer, tag, asked]) =>
    Effect.gen(function* () {
      const logged: Array<string> = [];
      const logger = Logger.map(Logger.formatJson, (line) => {
        logged.push(line);
      });
      const stub = stubFetch(answer);
      const loggers = yield* Layer.build(Logger.layer([logger]));
      const failure = yield* Effect.flip(renderWith(CloudflarePdf.layer(options), stub)).pipe(
        Effect.provideContext(loggers),
      );

      expect([failure._tag, stub.calls.length, logged.length]).toEqual([tag, asked, 1]);
      const said = Array.appendAll(logged, reachableFrom(failure).strings);
      expect(Array.filter(said, (text) => text.includes("SECRET"))).toEqual([]);
    }),
  );

  it.effect("reads its account from the environment, and needs all of it", () =>
    Effect.gen(function* () {
      const inEnvironment = (values: Record<string, string>) =>
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(values));
      const stub = stubFetch(pdf);
      const layer = CloudflarePdf.layerConfig({ paper: "letter" });
      yield* renderWith(layer, stub).pipe(
        inEnvironment({ CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_API_TOKEN: TOKEN }),
      );
      const missing = yield* Effect.flip(
        renderWith(layer, stub).pipe(
          inEnvironment({ CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_API_TOKEN: "" }),
        ),
      );

      expect(Array.map(stub.calls, ({ url }) => url.pathname)).toEqual([
        "/client/v4/accounts/acc/browser-run/pdf",
      ]);
      expect(stub.calls[0]?.body).toContain('"format":"letter"');
      expect(missing._tag).toBe("ConfigError");
    }),
  );
});
