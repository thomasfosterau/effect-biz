import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as CreditNotes from "../../src/invoicing/CreditNotes.ts";
import * as InvoiceDocuments from "../../src/invoicing/InvoiceDocuments.ts";
import * as Invoices from "../../src/invoicing/Invoices.ts";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-bills",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [Invoices.actions, CreditNotes.actions],
    }),
  }),
);

/** What prints a document reads it first, so that nobody prints what they may not read. */
const documents = Layer.effect(
  InvoiceDocuments.InvoiceDocuments,
  Effect.gen(function* () {
    const invoices = yield* Invoices.Invoices;
    const creditNotes = yield* CreditNotes.CreditNotes;
    const standIn = yield* implementationOf<InvoiceDocuments.Service>("InvoiceDocuments");

    return {
      invoice: (id, options) => Effect.andThen(invoices.get(id), standIn.invoice(id, options)),
      creditNote: (id, options) =>
        Effect.andThen(creditNotes.get(id), standIn.creditNote(id, options)),
    };
  }),
);

const provided = Layer.merge(
  Layer.effect(
    Invoices.Invoices,
    Effect.flatMap(implementationOf<Invoices.Implementation>("Invoices"), Invoices.make),
  ),
  Layer.effect(
    CreditNotes.CreditNotes,
    Effect.flatMap(implementationOf<CreditNotes.Implementation>("CreditNotes"), CreditNotes.make),
  ),
);

const services = documents.pipe(
  Layer.provideMerge(provided),
  Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)),
);

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("invoicing over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "invoice-documents.credit-note.document": "CreditNotes.get, InvoiceDocuments.creditNote",
          "invoice-documents.invoice.document": "Invoices.get, InvoiceDocuments.invoice",
          "invoicing.credit-note.archive": "CreditNotes.archive",
          "invoicing.credit-note.create": "CreditNotes.create",
          "invoicing.credit-note.get": "CreditNotes.get",
          "invoicing.credit-note.issue": "CreditNotes.issue",
          "invoicing.credit-note.list": "CreditNotes.find",
          "invoicing.credit-note.posting": "CreditNotes.posting",
          "invoicing.credit-note.restore": "CreditNotes.restore",
          "invoicing.credit-note.update": "CreditNotes.update",
          "invoicing.credit-note.void": "CreditNotes.void",
          "invoicing.invoice.archive": "Invoices.archive",
          "invoicing.invoice.create": "Invoices.create",
          "invoicing.invoice.get": "Invoices.get",
          "invoicing.invoice.issue": "Invoices.issue",
          "invoicing.invoice.list": "Invoices.find",
          "invoicing.invoice.posting": "Invoices.posting",
          "invoicing.invoice.record-paid": "Invoices.recordPaid",
          "invoicing.invoice.restore": "Invoices.restore",
          "invoicing.invoice.update": "Invoices.update",
          "invoicing.invoice.void": "Invoices.void",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );
});
