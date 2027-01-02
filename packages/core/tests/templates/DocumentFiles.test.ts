/** Unit: what a printed document's file is, and what is kept of it. */
import { it, layer } from "@effect/vitest";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as DocumentEvent from "@thomasfosterau/effect-biz/templates/DocumentEvent";
import * as DocumentFiles from "@thomasfosterau/effect-biz/templates/DocumentFiles";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
import * as PdfRenderer from "@thomasfosterau/effect-biz/templates/PdfRenderer";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { as } from "../catalogue/fixtures.ts";
import { outbox } from "../events.fixtures.ts";
import { recordsOver } from "../records.fixtures.ts";
import { companyId, invoice } from "./fixtures.ts";

const textOf = (content: Uint8Array) => new TextDecoder().decode(content);

/** What was announced of documents. */
const announced = Effect.fnUntraced(function* () {
  const box = yield* outbox;
  const claims = yield* box.claimBatch({
    owner: "test",
    subscriptions: [{ name: "test", types: [DocumentEvent.Rendered.type] }],
    limit: 10,
    leaseFor: "1 minute",
  });

  return Array.map(claims, ({ envelope }) => envelope);
});

const filesWith = (pdfs: Layer.Layer<PdfRenderer.PdfRenderer>) =>
  DocumentFiles.layer.pipe(
    Layer.provide([
      pdfs,
      DocumentTemplates.layer().pipe(Layer.provide(DocumentTemplates.layerNoCompanyTemplates)),
    ]),
    Layer.provideMerge(recordsOver(BlobStore.layerMemory)),
  );

/** Says what page it was given. */
const titled = Layer.succeed(PdfRenderer.PdfRenderer, {
  render: (page) => Effect.succeed(new TextEncoder().encode(/<title>.*<\/title>/u.exec(page)?.[0])),
});

layer(filesWith(titled), { buildPerTest: true })("a printed document's file", (it) => {
  it.effect("is kept on what was printed, and announced with its version", () =>
    Effect.gen(function* () {
      const files = yield* DocumentFiles.DocumentFiles;
      const attachments = yield* Attachments.Attachments;
      const document = yield* invoice({
        source: { entityKind: "Invoice", entityId: "inv-1", version: 7 },
      });
      const { id } = yield* files.keep(document, "pdf");

      const { items } = yield* attachments.list({ entityKind: "Invoice", entityId: "inv-1" });
      expect(
        Array.map(items, (kept) => [kept.id, Option.map(kept.file, ({ name }) => name)]),
      ).toEqual([[id, Option.some("Invoice DOC-0001.pdf")]]);
      expect(textOf(yield* attachments.content(id))).toBe("<title>Invoice DOC-0001</title>");
      const events = yield* announced();
      expect(Array.last(events)).toMatchObject(
        Option.some({
          type: "documents.document.rendered",
          payload: {
            attachmentId: id,
            contentType: "application/pdf",
            companyId,
            documentType: "invoice",
            locale: "en-AU",
            source: { entityKind: "Invoice", entityId: "inv-1", version: 7 },
          },
        }),
      );
    }).pipe(as("ana")),
  );

  it.effect("can be made and not kept, and has a name that a file can have", () =>
    Effect.gen(function* () {
      const files = yield* DocumentFiles.DocumentFiles;
      const attachments = yield* Attachments.Attachments;
      const numbered = yield* files.make(yield* invoice({ number: "2027/01\\7" }), "html");
      const untitled = yield* files.make(yield* invoice({ title: " ", number: null }), "html");
      const long = yield* files.make(yield* invoice({ title: "x".repeat(400) }), "pdf");

      expect([numbered.name, untitled.name, long.name.length]).toEqual([
        "Invoice 2027-01-7.html",
        "invoice.html",
        204,
      ]);
      expect(numbered.contentType).toBe("text/html; charset=utf-8");
      expect(textOf(numbered.content)).toContain("<!doctype html>");
      const { items } = yield* attachments.list({ entityKind: "Invoice", entityId: "1" });
      expect(items).toEqual([]);
    }).pipe(as("ana")),
  );
});

describe("a PDF that cannot be made", () => {
  it.effect.each([
    ["nothing makes them", PdfRenderer.layerNone, "BusinessRuleViolation"],
    [
      "the browser is down",
      Layer.succeed(PdfRenderer.PdfRenderer, {
        render: () => Effect.fail(new BizError.Unavailable({ service: "browser" })),
      }),
      "Unavailable",
    ],
  ] as const)("keeps and announces nothing when %s", ([, pdfs, tag]) =>
    Effect.gen(function* () {
      const services = yield* Layer.build(filesWith(pdfs));
      const [refused, kept, events] = yield* Effect.gen(function* () {
        const files = yield* DocumentFiles.DocumentFiles;
        const attachments = yield* Attachments.Attachments;
        const failure = yield* Effect.flip(files.keep(yield* invoice(), "pdf"));
        const { items } = yield* attachments.list({ entityKind: "Invoice", entityId: "1" });
        const pending = yield* announced();

        return [failure, items, pending] as const;
      }).pipe(as("ana"), Effect.provideContext(services));

      expect([refused._tag, kept, events]).toEqual([tag, [], []]);
    }),
  );
});
