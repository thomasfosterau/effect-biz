import { layer } from "@effect/vitest";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { day, money, percent, quantity, show } from "../../../core/tests/catalogue/fixtures.ts";
import { newProduct } from "../catalogue/fixtures.ts";
import { asLee, handleAll, newCustomer, takeEvents } from "../sales/fixtures.ts";
import * as InvoicingSubscriber from "../../src/invoicing/InvoicingSubscriber.ts";
import type { On } from "../databases.ts";
import * as Settling from "../settling.fixtures.ts";
import {
  inCompany,
  issuedTo,
  Project,
  refusalOf,
  servicesOn,
  withTax,
  workFor,
} from "./fixtures.ts";

const USD = Currency.make("USD");

/** What an invoice comes to: before tax, its tax and with it. */
const amountsOf = ({ tax }: Pick<Invoice.Invoice, "tax">) =>
  Option.map(tax, (each) => [show(each.net), show(each.tax), show(each.gross)]);

const numberOf = ({ number }: Invoice.Invoice) => Option.getOrElse(number, () => "none");

/** Whether two invoices say the same: `0` is `0.00`. */
const same = Schema.toEquivalence(Invoice.Invoice);

const idsOf = Array.map(({ id }: Invoice.Invoice) => id);

/** Every rule of stored invoices, on one database. */
export const invoicingSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`invoicing, ${name}`, (it) => {
    it.effect("drafts an invoice, changes it, and issues it as it then is", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const invoices = yield* Invoices.Invoices;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        // The company has no tax code yet: what it owes is not known, and the draft can be written.
        const draft = yield* invoices.create({
          customerId,
          customerReference: "PO 7",
          extensions: { [Project.namespace]: { code: "P1" } },
        });
        expect([draft.status, numberOf(draft), show(draft.total)]).toEqual([
          "draft",
          "none",
          "0 AUD",
        ]);
        const { id, tax, total } = yield* invoices.update(draft.id, { lines: [workFor("100")] }, 1);
        expect([Option.isNone(tax), show(total)]).toEqual([true, "100 AUD"]);
        expect(yield* refusalOf(invoices.issue(id))).toBe("tax.no-code");

        yield* withTax();
        const changed = yield* invoices.update(id, {
          lines: [
            workFor("50"),
            { ...workFor("0"), quantity: quantity("3"), unitPrice: money("10") },
          ],
          isTaxInclusive: true,
          customerReference: Option.none(),
          note: Option.some("Thank you"),
        });
        expect(amountsOf(changed)).toEqual(Option.some(["45.45 AUD", "4.55 AUD", "50 AUD"]));
        expect(yield* refusalOf(invoices.issue(id, {}, 1))).toBe("ConcurrencyConflict");

        const issued = yield* invoices.issue(id, {}, 3);
        expect([issued.status, numberOf(issued), issued.date, issued.dueOn]).toEqual([
          "issued",
          "INV-0001",
          day("1970-01-01"),
          day("1970-01-01"),
        ]);
        expect(Option.map(issued.issuer, ({ legalName }) => legalName)).toEqual(
          Option.some("Example Pty Ltd"),
        );
        expect(Option.map(issued.issued, ({ by }) => by)).toEqual(Option.some("ana"));
        expect(issued.extensions).toEqual(draft.extensions);
        expect(same(yield* invoices.get(id), issued)).toBe(true);
        expect(
          yield* Effect.forEach(
            [
              invoices.update(id, { note: Option.none() }),
              invoices.issue(id),
              invoices.archive(id),
            ],
            refusalOf,
            { concurrency: 1 },
          ),
        ).toEqual(["InvalidTransition", "InvalidTransition", "InvalidTransition"]);
      }).pipe(inCompany),
    );

    it.effect("settles the dimensions of its lines as it is issued", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const invoices = yield* Invoices.Invoices;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const { id } = yield* invoices.create({ customerId, lines: [workFor("100")] });
        const issue = invoices.issue(id, { date: day("2026-07-02") });
        expect(yield* refusalOf(Settling.refused(issue))).toBe("dimensions.required");
        const { result, asked } = yield* Settling.settled(issue);
        expect(asked).toMatchObject([
          {
            documentType: "invoicing.invoice",
            on: "2026-07-02",
            sources: { party: [{ entityKind: "Party", entityId: customerId }] },
          },
        ]);
        expect(Array.map(result.lines, ({ dimensions }) => dimensions)).toEqual([
          { "cost-centre": Settling.head },
        ]);
      }).pipe(inCompany),
    );

    it.effect("numbers what is issued without gaps, and never what was refused", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const invoices = yield* Invoices.Invoices;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const empty = yield* invoices.create({ customerId });
        expect(yield* refusalOf(invoices.issue(empty.id))).toBe("invoicing.no-lines");
        expect(numberOf(yield* issuedTo(customerId))).toBe("INV-0001");
        const early = yield* invoices.create({ customerId, lines: [workFor("100")] });
        expect(yield* refusalOf(invoices.issue(early.id, { date: day("1959-12-31") }))).toBe(
          "tax.no-rate",
        );
        const drafts = yield* Effect.replicateEffect(
          invoices.create({ customerId, lines: [workFor("1")] }),
          4,
          { concurrency: 1 },
        );
        const issued = yield* Effect.forEach(drafts, ({ id }) => invoices.issue(id), {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(Array.sort(Array.map(issued, numberOf), O.String)).toEqual([
          "INV-0002",
          "INV-0003",
          "INV-0004",
          "INV-0005",
        ]);
      }).pipe(inCompany),
    );

    it.effect("is taxed, due and converted as of its own day", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const codeId = yield* withTax();
        const codes = yield* TaxCodes.TaxCodes;
        yield* codes.update(codeId, {
          rates: [
            { from: day("1960-01-01"), percentage: percent("10") },
            { from: day("1970-02-01"), percentage: percent("12.5") },
          ],
        });
        const terms = yield* PaymentTerms.PaymentTerms;
        yield* terms.create({
          code: "HALVES",
          name: "Half now and half in 30 days",
          instalments: [
            { parts: 1, due: { _tag: "Days", days: 0 } },
            { parts: 1, due: { _tag: "Days", days: 30 } },
          ],
        });
        const customerId = yield* newCustomer("Buyer Inc", {
          currency: USD,
          paymentTerms: "HALVES",
        });
        const invoices = yield* Invoices.Invoices;
        const draft = yield* invoices.create({
          customerId,
          lines: [workFor("0.3", USD), workFor("100.01", USD)],
        });
        expect([draft.dueOn, show(draft.total), Option.isNone(draft.base)]).toEqual([
          day("1970-01-31"),
          "110.34 USD",
          true,
        ]);

        const issued = yield* invoices.issue(draft.id, { date: day("1970-02-01") });
        expect(amountsOf(issued)).toEqual(Option.some(["100.31 USD", "12.54 USD", "112.85 USD"]));
        expect(
          Array.map(issued.schedule.instalments, ({ dueOn, amount }) => [dueOn, show(amount)]),
        ).toEqual([
          ["1970-02-01", "56.43 USD"],
          ["1970-03-03", "56.42 USD"],
        ]);
        const base = yield* Effect.fromOption(issued.base);
        expect([show(base.net), show(base.tax), show(base.gross)]).toEqual([
          "150.47 AUD",
          "18.81 AUD",
          "169.28 AUD",
        ]);
        expect(Array.map(base.lines, ({ net }) => show(net))).toEqual(["0.45 AUD", "150.02 AUD"]);
        expect(yield* refusalOf(invoices.create({ customerId, lines: [workFor("1")] }))).toBe(
          "ValidationError",
        );
        const unrated = yield* invoices.create({
          customerId,
          currency: Currency.make("EUR"),
          lines: [workFor("1", Currency.make("EUR"))],
        });
        expect(yield* refusalOf(invoices.issue(unrated.id))).toBe("core.no-exchange-rate");
      }).pipe(inCompany),
    );

    it.effect("keeps what was issued as it was sent", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const invoices = yield* Invoices.Invoices;
        const parties = yield* Parties.Parties;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const draft = yield* invoices.create({ customerId, lines: [workFor("1")] });
        const sent = yield* issuedTo(customerId);
        yield* parties.update(customerId, {
          details: new Party.Organisation({ legalName: "Renamed Pty Ltd", tradingNames: [] }),
        });
        expect((yield* invoices.get(sent.id)).billTo.legalName).toBe("Buyer Pty Ltd");
        expect((yield* invoices.issue(draft.id)).billTo.legalName).toBe("Renamed Pty Ltd");
      }).pipe(inCompany),
    );

    it.effect("voids an invoice, which keeps its number", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const invoices = yield* Invoices.Invoices;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const draft = yield* invoices.create({ customerId });
        expect(yield* refusalOf(invoices.void(draft.id))).toBe("InvalidTransition");
        const { id } = yield* issuedTo(customerId);
        expect(yield* refusalOf(invoices.void(id, { on: day("1969-12-31") }))).toBe(
          "invoicing.void-before-date",
        );
        const voided = yield* invoices.void(id, { reason: "Billed twice" });
        expect([voided.status, numberOf(voided)]).toEqual(["voided", "INV-0001"]);
        expect(
          Option.map(voided.voided, ({ on, by, reason }) => [on, by, Option.getOrNull(reason)]),
        ).toEqual(Option.some(["1970-01-01", "ana", "Billed twice"]));
        expect(yield* refusalOf(invoices.void(id))).toBe("InvalidTransition");
        yield* invoices.archive(id);
        expect(idsOf((yield* invoices.find({})).items)).toEqual([draft.id]);
        yield* invoices.restore(id);
        expect(numberOf(yield* issuedTo(customerId))).toBe("INV-0002");

        const events = yield* takeEvents(InvoiceEvent);
        expect(
          Array.map(
            Array.filter(events, ({ aggregate }) => aggregate.id === id),
            ({ type }) => type,
          ),
        ).toEqual([
          "invoicing.invoice.created",
          "invoicing.invoice.issued",
          "invoicing.invoice.voided",
          "invoicing.invoice.archived",
          "invoicing.invoice.restored",
        ]);
      }).pipe(inCompany),
    );

    it.effect("bills what the catalogue has, though it is no longer sold", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const invoices = yield* Invoices.Invoices;
        const products = yield* Products.Products;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const mug = yield* newProduct("Mug", {
          sku: "MUG",
          taxCategory: "gst",
          accountCategory: "crockery",
        });
        yield* products.discontinue(mug.id);
        const source = {
          document: { entityKind: "SalesOrder", entityId: "0190a6e4-1c2d-7abc-8def-0000000000e1" },
          lineId: "1",
        };
        const mugs = {
          variantId: mug.variantId,
          quantity: quantity("3"),
          unitPrice: money("10"),
          source,
        };
        const { id, lines } = yield* invoices.create({
          customerId,
          lines: [
            mugs,
            { ...mugs, description: "Mugs, seconds", amount: money("24"), taxCategory: "free" },
          ],
        });
        expect(
          Array.map(lines, (line) => [
            line.description,
            Option.getOrNull(line.sku),
            show(line.amount),
            Option.getOrNull(line.taxCategory),
            Option.getOrNull(line.accountCategory),
          ]),
        ).toEqual([
          ["Mug", "MUG", "30 AUD", "gst", "crockery"],
          ["Mugs, seconds", "MUG", "24 AUD", "free", "crockery"],
        ]);
        expect(
          idsOf((yield* invoices.find({ sourceIds: [source.document.entityId] })).items),
        ).toEqual([id]);
        expect((yield* invoices.find({ sourceIds: [id] })).items).toEqual([]);
        const unknown = { ...mugs, variantId: Product.VariantId.make(id) };
        expect(yield* refusalOf(invoices.create({ customerId, lines: [unknown] }))).toBe(
          "NotFound",
        );
      }).pipe(inCompany),
    );

    it.effect("is found by its number, its customer and when it is due", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const invoices = yield* Invoices.Invoices;
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const other = yield* newCustomer("Other Pty Ltd");
        const first = yield* issuedTo(customerId);
        const second = yield* issuedTo(other, [workFor("5")], { date: day("1970-03-01") });
        const found = (query: Invoice.InvoiceQuery) =>
          Effect.map(invoices.find(query), ({ items }) => idsOf(items));
        expect(yield* found({ numbers: ["INV-0002"] })).toEqual([second.id]);
        expect(yield* found({ eq: { customerId, status: "issued" } })).toEqual([first.id]);
        expect(yield* found({ range: { dueOn: { lt: day("1970-02-01") } } })).toEqual([first.id]);
      }).pipe(inCompany),
    );

    it.effect("is written by someone who may not see the tax settings", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const customerId = yield* newCustomer("Buyer Pty Ltd", {});
        const codes = yield* TaxCodes.TaxCodes;
        expect(yield* asLee(refusalOf(codes.find({})))).toBe("Forbidden");
        expect(amountsOf(yield* asLee(issuedTo(customerId)))).toEqual(
          Option.some(["100 AUD", "10 AUD", "110 AUD"]),
        );
      }).pipe(inCompany),
    );

    it.effect("follows a customer who is merged, and bills an archived one no more", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* withTax();
        const invoices = yield* Invoices.Invoices;
        const parties = yield* Parties.Parties;
        const kept = yield* newCustomer("Kept Pty Ltd");
        const gone = yield* newCustomer("Gone Pty Ltd");
        const sent = yield* issuedTo(gone);
        yield* parties.merge(kept, [gone]);
        yield* handleAll(yield* InvoicingSubscriber.repointMerged);
        const { customerId, billTo, number } = yield* invoices.get(sent.id);
        expect([customerId, billTo.partyId, billTo.legalName]).toEqual([
          kept,
          kept,
          "Gone Pty Ltd",
        ]);
        expect(number).toEqual(sent.number);
        expect((yield* invoices.create({ customerId: gone })).customerId).toBe(kept);
        yield* parties.archive(kept);
        expect(yield* refusalOf(invoices.create({ customerId: kept }))).toBe(
          "invoicing.customer-archived",
        );
      }).pipe(inCompany),
    );
  });
