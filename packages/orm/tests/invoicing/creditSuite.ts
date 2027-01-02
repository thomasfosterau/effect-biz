import { layer } from "@effect/vitest";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import type * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as CreditNoteEvent from "@thomasfosterau/effect-biz/invoicing/CreditNoteEvent";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { day, money, percent, quantity, show } from "../../../core/tests/catalogue/fixtures.ts";
import { asKim, handleAll, newCustomer, takeEvents } from "../../../core/tests/sales/fixtures.ts";
import * as InvoicingSubscriber from "../../src/invoicing/InvoicingSubscriber.ts";
import type { On } from "../databases.ts";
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

/** What a credit note comes to: before tax, its tax, with it, and that in the company's currency. */
const amountsOf = ({ tax, base }: CreditNote.CreditNote) =>
  Array.map([tax.net, tax.tax, tax.gross, base.gross], show);

const numberOf = ({ number }: CreditNote.CreditNote) => Option.getOrElse(number, () => "none");

/** What the credit notes of an invoice come to. */
const creditedOf = (id: Invoice.InvoiceId) =>
  Effect.map(
    Invoices.Invoices.use(({ get }) => get(id)),
    ({ credited }) => Option.match(credited, { onNone: () => "nothing", onSome: show }),
  );

/** The ids of an invoice's lines. */
const lineIdsOf = ({ lines }: Invoice.Invoice) => Array.map(lines, ({ id }) => id);

/** What a call came to, or was refused with. */
const outcomeOf = <E extends BizError.BizError, R>(
  call: Effect.Effect<CreditNote.CreditNote, E, R>,
) =>
  Effect.match(call, {
    onSuccess: numberOf,
    onFailure: (error) => ("code" in error ? error.code : error._tag),
  });

/** Every rule of stored credit notes, on one database. */
export const creditNoteSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`credit notes, ${name}`, (it) => {
    it.effect("credits an invoice in parts, by quantity and by amount, and then the rest", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const codeId = yield* withTax();
        const creditNotes = yield* CreditNotes.CreditNotes;
        const customerId = yield* newCustomer("Buyer Inc", { currency: USD });
        const invoice = yield* issuedTo(customerId, [
          { description: "Mugs", quantity: quantity("3"), unitPrice: money("0.335", USD) },
          workFor("100", USD),
        ]);
        const [mugs, work] = yield* Effect.fromOption(
          Option.all([Array.get(lineIdsOf(invoice), 0), Array.get(lineIdsOf(invoice), 1)]),
        );
        // What the tax code charges by now is nothing to an invoice that was sent before.
        yield* TaxCodes.TaxCodes.use((codes) =>
          codes.update(codeId, {
            rates: [{ from: day("1960-01-01"), percentage: percent("50") }],
          }),
        );

        const draft = yield* creditNotes.create({
          invoiceId: invoice.id,
          reason: "Broken",
          lines: [{ lineId: mugs, quantity: quantity("1") }],
        });
        // 1.01 for three is 0.34 for one.
        expect([draft.status, numberOf(draft), ...amountsOf(draft)]).toEqual([
          "draft",
          "none",
          "0.34 USD",
          "0.03 USD",
          "0.37 USD",
          "0.56 AUD",
        ]);
        expect(yield* creditedOf(invoice.id)).toBe("nothing");
        const both = yield* creditNotes.update(draft.id, {
          lines: [
            { lineId: mugs, quantity: quantity("1") },
            { lineId: work, amount: money("25", USD), description: "Finished late" },
          ],
        });
        expect(Array.map(both.lines, ({ description }) => description)).toEqual([
          "Mugs",
          "Finished late",
        ]);
        const first = yield* creditNotes.issue(draft.id, { date: day("1970-01-05") });
        expect([first.status, numberOf(first), first.date, first.invoiceNumber]).toEqual([
          "issued",
          "CN-0001",
          "1970-01-05",
          "INV-0001",
        ]);
        expect(amountsOf(first)).toEqual(["25.34 USD", "2.53 USD", "27.87 USD", "41.81 AUD"]);
        expect(yield* creditedOf(invoice.id)).toBe("27.87 USD");

        const rest = yield* creditedFor(invoice.id);
        expect(
          Array.map(rest.lines, (line) => [
            show(line.amount),
            Option.map(line.quantity, ({ unit }) => unit),
          ]),
        ).toEqual([
          ["0.67 USD", Option.some(quantity("1").unit)],
          ["75 USD", Option.none()],
        ]);
        expect(yield* creditedOf(invoice.id)).toBe(show(invoice.total));
        const baseOf = Option.map(invoice.base, ({ gross }) => show(gross));
        expect(baseOf).toEqual(Option.some("166.67 AUD"));
        expect(show(rest.base.gross)).toBe("124.86 AUD");
        expect(yield* outcomeOf(creditedFor(invoice.id))).toBe("invoicing.fully-credited");
      }).pipe(inCompany),
    );

    it.effect("never credits more than is left of the invoice", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const creditNotes = yield* CreditNotes.CreditNotes;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const invoice = yield* issuedTo(customerId, [
          { description: "Mugs", quantity: quantity("4"), unitPrice: money("10") },
        ]);
        const other = yield* issuedTo(customerId);
        const lineId = yield* Effect.fromOption(Array.head(lineIdsOf(invoice)));
        const foreign = yield* Effect.fromOption(Array.head(lineIdsOf(other)));
        const { id: invoiceId } = invoice;
        const drafting = (lines: CreditNote.Lines) =>
          outcomeOf(creditNotes.create({ invoiceId, lines }));
        expect(
          yield* Effect.forEach(
            [
              [{ lineId, amount: money("40.01") }],
              [{ lineId, quantity: quantity("5") }],
              [{ lineId, quantity: quantity("5"), amount: money("1") }],
              [{ lineId, quantity: quantity("1", "KGM") }],
              [{ lineId, amount: money("1", USD) }],
              [{ lineId, amount: money("0.001") }],
              [{ lineId: foreign }],
              [{ lineId }, { lineId }],
            ],
            drafting,
            { concurrency: 1 },
          ),
        ).toEqual([
          "invoicing.over-credited",
          "invoicing.over-credited",
          "invoicing.over-credited",
          "ValidationError",
          "ValidationError",
          "core.money-scale",
          "ValidationError",
          "ValidationError",
        ]);

        // Each could be issued by itself, and no two of them can.
        const drafts = yield* Effect.replicateEffect(
          creditNotes.create({ invoiceId, lines: [{ lineId, quantity: quantity("3") }] }),
          3,
          { concurrency: 1 },
        );
        const outcomes = yield* Effect.forEach(
          drafts,
          ({ id }) => outcomeOf(creditNotes.issue(id)),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(outcomes.toSorted()).toEqual([
          "CN-0001",
          "invoicing.over-credited",
          "invoicing.over-credited",
        ]);
        expect(yield* creditedOf(invoiceId)).toBe("33 AUD");
      }).pipe(inCompany),
    );

    it.effect("is taken back, and the invoice with it only after that", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const creditNotes = yield* CreditNotes.CreditNotes;
        const invoices = yield* Invoices.Invoices;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const draft = yield* invoices.create({ customerId, lines: [workFor("100")] });
        expect(yield* refusalOf(creditNotes.create({ invoiceId: draft.id }))).toBe(
          "InvalidTransition",
        );
        const { id: invoiceId } = yield* invoices.issue(draft.id, { date: day("1970-01-10") });
        const early = yield* creditNotes.create({ invoiceId });
        expect(early.date).toBe("1970-01-10");
        expect(yield* refusalOf(creditNotes.issue(early.id, { date: day("1970-01-09") }))).toBe(
          "invoicing.credit-before-invoice",
        );
        const empty = yield* creditNotes.create({ invoiceId, lines: [] });
        expect(yield* refusalOf(creditNotes.issue(empty.id))).toBe("invoicing.no-lines");

        const { id } = yield* creditNotes.issue(early.id, { date: day("1970-01-12") });
        expect(yield* refusalOf(invoices.void(invoiceId))).toBe("invoicing.credited");
        expect(
          yield* Effect.forEach(
            [
              creditNotes.update(id, { reason: Option.none() }),
              creditNotes.issue(id),
              creditNotes.archive(id),
              creditNotes.void(id, { on: day("1970-01-11") }),
            ],
            refusalOf,
            { concurrency: 1 },
          ),
        ).toEqual([
          "InvalidTransition",
          "InvalidTransition",
          "InvalidTransition",
          "invoicing.void-before-date",
        ]);
        const voided = yield* creditNotes.void(id, { reason: "Wrong invoice" });
        expect([voided.status, numberOf(voided)]).toEqual(["voided", "CN-0001"]);
        expect(yield* creditedOf(invoiceId)).toBe("nothing");

        // What was credited can be credited again, under a number of its own.
        const again = yield* creditedFor(invoiceId);
        expect([numberOf(again), show(again.total)]).toEqual(["CN-0002", "110 AUD"]);
        yield* creditNotes.void(again.id);
        expect((yield* invoices.void(invoiceId)).status).toBe("voided");
        expect(yield* refusalOf(creditNotes.issue(empty.id))).toBe("invoicing.no-lines");
        expect(yield* refusalOf(creditNotes.create({ invoiceId }))).toBe("InvalidTransition");

        yield* creditNotes.archive(id);
        yield* creditNotes.restore(id);
        const events = yield* takeEvents(CreditNoteEvent);
        expect(
          Array.map(
            Array.filter(events, ({ aggregate }) => aggregate.id === id),
            ({ type }) => type,
          ),
        ).toEqual(
          Array.map(
            ["created", "issued", "voided", "archived", "restored"],
            (event) => `invoicing.credit-note.${event}`,
          ),
        );
      }).pipe(inCompany),
    );

    it.effect("is found by its invoice, and follows a customer who is merged", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const creditNotes = yield* CreditNotes.CreditNotes;
        const kept = yield* newCustomer("Kept Pty Ltd");
        const gone = yield* newCustomer("Gone Pty Ltd");
        const invoice = yield* issuedTo(gone);
        const { id } = yield* creditedFor(invoice.id);
        yield* creditedFor((yield* issuedTo(kept)).id);
        const found = (query: CreditNote.CreditNoteQuery) =>
          Effect.map(creditNotes.find(query), ({ items }) => Array.map(items, (each) => each.id));
        expect(yield* found({ eq: { invoiceId: invoice.id } })).toEqual([id]);
        expect(yield* found({ numbers: ["CN-0001"] })).toEqual([id]);
        yield* Parties.Parties.use((parties) => parties.merge(kept, [gone]));
        yield* handleAll(yield* InvoicingSubscriber.repointMerged);
        const { customerId, billTo } = yield* creditNotes.get(id);
        expect([customerId, billTo.partyId, billTo.legalName]).toEqual([
          kept,
          kept,
          "Gone Pty Ltd",
        ]);
      }).pipe(inCompany),
    );

    it.effect("is not written by someone who may not see the invoice", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const creditNotes = yield* CreditNotes.CreditNotes;
        const { id: invoiceId } = yield* issuedTo(yield* newCustomer("Buyer Pty Ltd"));
        expect(yield* asKim(refusalOf(creditNotes.create({ invoiceId })))).toBe("Forbidden");
      }).pipe(inCompany),
    );
  });
