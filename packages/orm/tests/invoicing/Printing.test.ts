/** Integration: what stored invoices and credit notes print, on SQLite. */
import { layer } from "@effect/vitest";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Document from "@thomasfosterau/effect-biz/Document";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import type * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import { money, percent, quantity } from "../../../core/tests/catalogue/fixtures.ts";
import { asKim, newCustomer } from "../../../core/tests/sales/fixtures.ts";
import { fieldsOf } from "../../../core/src/internal/copying.ts";
import { sqlite } from "../databases.ts";
import {
  creditedFor,
  inCompany,
  issuedTo,
  refusalOf,
  servicesOn,
  withTax,
  workFor,
} from "./fixtures.ts";

const USD = Currency.make("USD");

const services = InvoiceDocuments.layer.pipe(
  Layer.provide(Document.layerUnbranded),
  Layer.provideMerge(servicesOn(sqlite.database)),
);

/** What is written, or a dash where there is nothing. */
const textOf = (written: Option.Option<{ readonly text: string }>) =>
  Option.match(written, { onNone: () => "-", onSome: ({ text }) => text });

/** What of a document adds up. */
const sumsOf = ({ lines, taxes, totals, base }: InvoiceDocument.Shared) => ({
  lines: Array.map(lines, (line) => [
    line.description,
    textOf(line.quantity),
    textOf(line.unitPrice),
    Option.match(line.tax, {
      onNone: () => "-",
      onSome: ({ code, percentage, amount }) => `${code} ${percentage.text} ${amount.text}`,
    }),
    line.amount.text,
  ]),
  taxes: Array.map(taxes, ({ code, net, tax }) => [code, net.text, tax.text]),
  totals: [textOf(totals.net), textOf(totals.tax), totals.total.text],
  base: Option.match(base, {
    onNone: () => [],
    onSome: ({ rate, rateOn, net, tax, total }) =>
      Array.map([rate, rateOn, net, tax, total], ({ text }) => text),
  }),
});

layer(services, { buildPerTest: true })("printed invoices", (it) => {
  it.effect("prints an invoice in another currency, and the credit note for part of it", (ctx) =>
    Effect.gen(function* () {
      yield* sqlite.guard(ctx);
      yield* withTax();
      const documents = yield* InvoiceDocuments.InvoiceDocuments;
      const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
      const { id, lines, companyId } = yield* issuedTo(customerId, [
        { description: "Mugs", quantity: quantity("3"), unitPrice: money("0.335", USD) },
        workFor("100", USD),
      ]);
      const before = yield* documents.invoice(id, { locale: "en-US" });
      const { id: noteId } = yield* creditedFor(
        id,
        Array.map(Array.take(lines, 1), (line) => ({ lineId: line.id, quantity: quantity("1") })),
      );

      expect([before.title, before.number, before.notice]).toEqual([
        "Invoice",
        Option.some("INV-0001"),
        Option.none(),
      ]);
      expect(Option.map(before.recipient, ({ name }) => name)).toEqual(Option.some("Buyer Inc"));
      expect(sumsOf(before)).toMatchInlineSnapshot(`
        {
          "base": [
            "A$1.50",
            "January 1, 1960",
            "A$151.52",
            "A$15.15",
            "A$166.67",
          ],
          "lines": [
            [
              "Mugs",
              "3 EA",
              "$0.335",
              "GST 10% $0.10",
              "$1.01",
            ],
            [
              "Installation",
              "-",
              "-",
              "GST 10% $10.00",
              "$100.00",
            ],
          ],
          "taxes": [
            [
              "GST",
              "$101.01",
              "$10.10",
            ],
          ],
          "totals": [
            "$101.01",
            "$10.10",
            "$111.11",
          ],
        }
      `);
      // Neither its credit note nor the company's new name changes what was sent.
      const company = yield* Company.get(companyId);
      yield* Company.update(
        new Company.Company({ ...fieldsOf(company), legalName: "Renamed Pty Ltd" }),
      );
      const { source: _, ...sent } = before;
      const { source: __, ...again } = yield* documents.invoice(id, { locale: "en-US" });
      expect(again).toEqual(sent);

      const note = yield* documents.creditNote(noteId, { locale: "en-US" });
      expect([note.title, note.number, note.invoiceNumber]).toEqual([
        "Credit note",
        Option.some("CN-0001"),
        "INV-0001",
      ]);
      expect(sumsOf(note)).toMatchInlineSnapshot(`
        {
          "base": [
            "A$1.50",
            "January 1, 1960",
            "A$0.51",
            "A$0.05",
            "A$0.56",
          ],
          "lines": [
            [
              "Mugs",
              "1 EA",
              "$0.335",
              "GST 10% $0.03",
              "$0.34",
            ],
          ],
          "taxes": [
            [
              "GST",
              "$0.34",
              "$0.03",
            ],
          ],
          "totals": [
            "$0.34",
            "$0.03",
            "$0.37",
          ],
        }
      `);

      // Kim sees credit notes, and no invoice.
      const byKim = yield* documents.creditNote(noteId).pipe(asKim);
      expect(byKim.invoiceNumber).toBe("INV-0001");
      expect(yield* refusalOf(documents.invoice(id).pipe(asKim))).toBe("Forbidden");
    }).pipe(inCompany),
  );

  it.effect("prints each payment and what paying early takes off", (ctx) =>
    Effect.gen(function* () {
      yield* sqlite.guard(ctx);
      yield* withTax();
      const invoices = yield* Invoices.Invoices;
      const documents = yield* InvoiceDocuments.InvoiceDocuments;
      yield* PaymentTerms.PaymentTerms.use((terms) =>
        terms.create({
          code: "HALVES",
          name: "Half in ten days, half in thirty",
          instalments: [
            { parts: 1, due: { _tag: "Days", days: 10 } },
            { parts: 1, due: { _tag: "Days", days: 30 } },
          ],
          earlyPayment: { percentage: percent("2"), days: 5 },
        }),
      );
      const { id } = yield* invoices.create({
        customerId: yield* newCustomer("Buyer Inc"),
        lines: [workFor("100")],
        paymentTerms: "HALVES",
      });
      yield* invoices.issue(id);
      const printed = yield* documents.invoice(id);
      expect([
        printed.paymentTerms,
        printed.dueOn.text,
        Array.map(printed.instalments, ({ dueOn, amount }) => `${amount.text} ${dueOn.text}`),
        Option.map(printed.earlyPayment, ({ until, discount }) => `${discount.text} ${until.text}`),
        printed.base,
      ]).toMatchInlineSnapshot(`
        [
          {
            "_id": "Option",
            "_tag": "Some",
            "value": "HALVES",
          },
          "31 January 1970",
          [
            "$55.00 11 January 1970",
            "$55.00 31 January 1970",
          ],
          {
            "_id": "Option",
            "_tag": "Some",
            "value": "$2.20 6 January 1970",
          },
          {
            "_id": "Option",
            "_tag": "None",
          },
        ]
      `);
    }).pipe(inCompany),
  );

  it.effect("says that it is a draft, whose tax may not be known, or void", (ctx) =>
    Effect.gen(function* () {
      yield* sqlite.guard(ctx);
      const invoices = yield* Invoices.Invoices;
      const creditNotes = yield* CreditNotes.CreditNotes;
      const documents = yield* InvoiceDocuments.InvoiceDocuments;
      const customerId = yield* newCustomer("Buyer Inc");
      const untaxed = yield* invoices.create({ customerId, lines: [workFor("100")] });
      const draft = yield* documents.invoice(untaxed.id);
      expect([draft.notice, draft.number, sumsOf(draft).totals, draft.taxes]).toEqual([
        Option.some("Draft"),
        Option.none(),
        ["-", "-", "$100.00"],
        [],
      ]);

      yield* withTax();
      const { id: invoiceId } = yield* issuedTo(customerId);
      const { id: noteId } = yield* creditedFor(invoiceId);
      yield* creditNotes.void(noteId);
      yield* invoices.void(invoiceId);
      const notices = [
        (yield* documents.creditNote(noteId)).notice,
        (yield* documents.invoice(invoiceId)).notice,
      ];
      expect(notices).toEqual([Option.some("Void"), Option.some("Void")]);
    }).pipe(inCompany),
  );
});
