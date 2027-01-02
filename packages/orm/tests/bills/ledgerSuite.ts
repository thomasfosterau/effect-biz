import * as LookUp from "../../src/LookUp.ts";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as LedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as InventoryLedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PaymentTermService from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { expect } from "vite-plus/test";
import * as Sales from "../sales/fixtures.ts";
import * as BillStorage from "../../src/bills/Bills.ts";
import * as BillsSubscriber from "../../src/bills/BillsSubscriber.ts";
import * as InventoryLink from "../../src/bills/InventoryLink.ts";
import * as PurchasingLink from "../../src/inventory/PurchasingLink.ts";
import * as SqlAccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Ledger from "../../src/ledger/Ledger.ts";
import * as PaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import * as Tax from "../../src/tax/Tax.ts";
import type { On } from "../databases.ts";
import {
  configure,
  inside,
  newWarehouse,
  numbered,
  outside,
  post,
  servicesOver,
  type What,
} from "../inventory/fixtures.ts";
import { storesIn } from "../inventory/sql.ts";
import {
  amountOf,
  at,
  boApproves,
  day,
  first,
  handleAll,
  hoursOf,
  lineFor,
  money,
  newProduct,
  newSupplier,
  percent,
  quantity,
  sentOrder,
} from "../purchasing/fixtures.ts";

const tower = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const shop = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a2");

/** All that each subscriber may do, as the guide says. */
const grants = Array.flatMap(
  [
    [
      LedgerLink.NAME,
      [
        Bills.actions.action("read"),
        Receiving.actions.action("match"),
        Products.actions.action("list"),
        AccountMappings.actions.action("read"),
        Journals.actions.action("record"),
      ],
    ],
    [
      InventoryLedgerLink.NAME,
      [
        Stock.actions.action("read"),
        AccountMappings.actions.action("read"),
        Journals.actions.action("record"),
      ],
    ],
  ] as const,
  ([name, actions]) =>
    Array.map(actions, (id) =>
      Auth.Policy.permit({
        id: `${name}-${id}`,
        principal: Auth.Policy.eq(Auth.System.ref(name)),
        action: Auth.Policy.eq(Auth.Entity.ref("Action", id)),
      }),
    ),
);

const needs = [...InventoryLedgerLink.needs, ...LedgerLink.needs, ...TaxAccounts.needs];

const servicesOn = <E>(database: On<E>["database"]) =>
  BillStorage.layer.pipe(
    Layer.provideMerge(
      Taxes.layer.pipe(Layer.provideMerge(Layer.merge(Tax.layer, PaymentTerms.layer))),
    ),
    Layer.provideMerge(SqlAccountMappings.layer.pipe(Layer.provideMerge(Ledger.layer))),
    Layer.provide(PostingNeeds.layer(needs)),
    Layer.provide(
      Layer.unwrap(
        Effect.map(
          Effect.all([LedgerLink.poster, InventoryLink.poster, InventoryLedgerLink.poster], {
            concurrency: 1,
          }),
          WaitingPostings.layer,
        ),
      ),
    ),
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [
          BillStorage.module,
          Tax.module,
          PaymentTerms.module,
          Ledger.module,
          SqlAccountMappings.module,
        ]),
        undefined,
        [
          Bills.actions,
          TaxCodes.actions,
          TaxSettings.actions,
          PaymentTermService.actions,
          Accounts.actions,
          AccountMappings.actions,
          Journals.actions,
          Balances.actions,
          Periods.actions,
        ],
        [...grants, ...LookUp.policies([BillStorage.lookUp, InventoryLink.lookUp])],
      ),
    ),
  );
const inCompany = Sales.inCompanyWith([...numbered, ["B", Bill.documentType]]);

const newAccount = (name: string, kind: Account.Kind) =>
  Accounts.Accounts.use((accounts) => accounts.create({ code: name, name, kind, isControl: true }));

/** An account named for each purpose, tax of 10%, and a supplier whose goods come to Sydney. */
const newBooks = Effect.fnUntraced(function* () {
  const rules = yield* Effect.forEach(
    needs,
    ({ purpose, kinds }) =>
      Effect.map(
        newAccount(purpose.replace(/^.*\./, ""), Array.headNonEmpty(kinds)),
        ({ id: accountId }) => ({ purpose, accountId }),
      ),
    { concurrency: 1 },
  );
  yield* AccountMappings.AccountMappings.use((mappings) => mappings.set({ rules }));
  const { id } = yield* TaxCodes.TaxCodes.use((codes) =>
    codes.create({
      code: "GST-PAID",
      name: "GST on purchases",
      use: "purchases",
      kind: "taxable",
      rates: [{ from: day("1960-01-01"), percentage: percent("10") }],
    }),
  );
  yield* TaxSettings.TaxSettings.use((settings) =>
    settings.configure({ rules: [{ use: "purchases", taxCodeId: id }] }),
  );
  yield* Effect.forEach(
    [Bill.ENTITY, PurchaseOrder.ENTITY],
    (documentType) => boApproves(documentType, "1000000"),
    { concurrency: 1 },
  );
  yield* configure();

  return {
    sydney: yield* newWarehouse("SYD"),
    mug: yield* newProduct("Mug"),
    clay: yield* newSupplier("Clay Pty Ltd"),
  };
});

type Books = Effect.Success<ReturnType<typeof newBooks>>;

/** Sends an order for Sydney, whose prices the warehouse then knows. */
const order = Effect.fnUntraced(function* (
  { clay, sydney }: Books,
  lines: ReadonlyArray<PurchaseOrder.LineInput>,
  input: Partial<PurchaseOrder.CreateInput> = {},
) {
  const sent = yield* sentOrder(clay, lines, {
    deliverTo: { _tag: "Warehouse", warehouseId: sydney.id },
    ...input,
  });
  yield* handleAll(yield* PurchasingLink.expectOrders);

  return sent;
});

/** An order of mugs at a price. */
const orderOf = (books: Books, amount: string, price: string) =>
  order(books, [{ ...lineFor(books.mug, amount), unitPrice: money(price) }]);

/** Some of an order came to Sydney. */
const receive = Effect.fnUntraced(function* (
  { sydney, mug }: Books,
  { id, lines }: PurchaseOrder.PurchaseOrder,
  amount: string,
) {
  const receipts = yield* Receipts.Receipts;
  const receipt = yield* receipts.create({
    warehouseId: sydney.id,
    origin: { kind: "purchase-order", id },
    lines: [
      { sourceLineId: first(lines).id, variantId: mug.variantId, quantity: quantity(amount) },
    ],
  });
  return yield* receipts.post(receipt.id);
});

/** An approved bill, or credit note, for some of an order at a price. */
const bill = Effect.fnUntraced(function* (
  { clay }: Books,
  { id: orderId, lines, currency }: PurchaseOrder.PurchaseOrder,
  supplierNumber: string,
  amount: string,
  price: string,
  kind: Bill.Kind = "bill",
  input: Partial<Bill.CreateInput> = {},
) {
  const bills = yield* Bills.Bills;
  const { id } = yield* bills.create({
    kind,
    supplierId: clay,
    supplierNumber,
    currency,
    date: day("1970-01-01"),
    lines: [
      {
        order: { orderId, lineId: first(lines).id, part: "goods" },
        quantity: quantity(amount),
        unitPrice: money(price, currency),
      },
    ],
    ...input,
  });
  return yield* approve(id);
});

/** Submits a bill, which the policy has nobody look at. */
const approve = (id: Bill.BillId) => Bills.Bills.use((bills) => bills.submit(id));

const subscribers = Effect.all(
  [InventoryLedgerLink.postValuations, InventoryLink.clearReceipts, LedgerLink.postBills],
  { concurrency: 1 },
);

/** Hands over whatever waits, and gives what each account has that is not zero. */
const settled = Effect.fnUntraced(function* () {
  const dispatcher = yield* Dispatcher.make(yield* subscribers, { maxAttempts: 1, concurrency: 1 });
  yield* dispatcher.drain;
  yield* Effect.forEach(
    yield* Outbox.Outbox.use(({ deadLetters }) => deadLetters),
    ({ error }) => Effect.die(error),
    { concurrency: 1, discard: true },
  );
  const { rows } = yield* Balances.Balances.use((balances) =>
    balances.trialBalance({ asAt: day("1970-12-31") }),
  );

  return Record.fromEntries(
    Array.filter(
      Array.map(
        rows,
        ({ code, debit, credit }) =>
          [code, amountOf({ amount: BigDecimal.subtract(debit.amount, credit.amount) })] as const,
      ),
      ([, amount]) => amount !== "0",
    ),
  );
});

/** A journal as text: `"Supplier bill B-0001 | payable -11 | expense 10 | paid 1"`. */
const written = Effect.fnUntraced(function* (journal: Option.Option<Journal.Journal>) {
  const { items: accounts } = yield* Accounts.Accounts.use(({ find }) => find({}));

  const { description, lines } = Option.getOrElse(journal, () =>
    expect.unreachable("There is no journal"),
  );
  return Array.join(
    [
      description,
      ...Array.map(lines, ({ accountId, side, amount }) => {
        const name = Option.map(
          Array.findFirst(accounts, ({ id }) => id === accountId),
          (each) => each.name,
        );
        return `${Option.getOrElse(name, () => accountId)} ${side === "debit" ? "" : "-"}${amountOf(amount)}`;
      }),
    ],
    " | ",
  );
});

const journalOf = (id: Bill.BillId) =>
  Journals.Journals.use(({ find }) => find({ keys: [`bills.bill/${id}`] })).pipe(
    Effect.map(({ items }) => Array.head(items)),
  );

/** What each account that tells its postings apart has of each value of a dimension. */
const spentBy = Effect.fnUntraced(function* (dimension: string) {
  const { rows } = yield* Balances.Balances.use(({ byDimension }) =>
    byDimension({ dimension, from: day("1970-01-01"), to: day("1970-12-31") }),
  );

  return Array.flatMap(rows, ({ name, valueId, debit, credit }) =>
    name === "expense" || name === "price-variance"
      ? [
          `${name} ${Option.getOrElse(valueId, () => "none")} ${amountOf({
            amount: BigDecimal.subtract(debit.amount, credit.amount),
          })}`,
        ]
      : [],
  );
});

/** Bills and the goods they are for, posted to the ledger, on one database. */
export const ledgerLinkSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`bills in the ledger, ${name}`, (it) => {
    it.effect("goods that came and were billed in parts leave nothing that is not billed", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const books = yield* newBooks();
        const sent = yield* orderOf(books, "10", "4");
        yield* receive(books, sent, "6");
        yield* bill(books, sent, "INV-1", "4", "5");
        expect(yield* settled()).toEqual({
          stock: "24",
          "goods-received": "-8",
          "price-variance": "4",
          paid: "2",
          payable: "-22",
        });
        yield* receive(books, sent, "4");
        yield* bill(books, sent, "INV-2", "6", "4");
        expect(yield* settled()).toEqual({
          stock: "40",
          "price-variance": "4",
          paid: "4.4",
          payable: "-48.4",
        });
      }).pipe(inCompany),
    );

    it.effect(
      "a bill ahead of the goods waits for them, and what rounding leaves does not",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const books = yield* newBooks();
          const sent = yield* orderOf(books, "10", "4");
          yield* bill(books, sent, "INV-1", "10", "4.5");
          expect((yield* settled())["goods-received"]).toBe("45");
          yield* receive(books, sent, "4");
          expect(yield* settled()).toMatchObject({ "goods-received": "27", "price-variance": "2" });
          yield* receive(books, sent, "6");
          const all = yield* settled();
          expect(all).toMatchObject({ stock: "40", "price-variance": "5" });
          expect(all).not.toHaveProperty("goods-received");

          const thirds = yield* orderOf(books, "3", "3.335");
          yield* receive(books, thirds, "3");
          yield* Effect.forEach(
            ["A-1", "A-2", "A-3"],
            (number) => bill(books, thirds, number, "1", "3.335"),
            { concurrency: 1 },
          );
          expect(yield* settled()).not.toHaveProperty("goods-received");
        }).pipe(inCompany),
    );

    it.effect("what is voided, or goes back and is credited, is taken back", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const books = yield* newBooks();
        const bills = yield* Bills.Bills;
        const sent = yield* orderOf(books, "10", "4");
        yield* receive(books, sent, "10");
        const { id } = yield* bill(books, sent, "INV-1", "10", "5");
        expect(yield* settled()).toMatchObject({ "price-variance": "10", payable: "-55" });
        yield* bills.void(id);
        expect(yield* settled()).toEqual({ stock: "40", "goods-received": "-40" });

        yield* bill(books, sent, "INV-2", "10", "4");
        const { variantId }: What = books.mug;
        yield* post(
          "return",
          [
            {
              variantId,
              quantity: quantity("10"),
              from: inside(books.sydney),
              to: outside("supplier"),
            },
          ],
          {
            source: { kind: PurchaseOrder.ENTITY, id: sent.id, lineId: first(sent.lines).id },
          },
        );
        expect(yield* settled()).toEqual({ "goods-received": "40", paid: "4", payable: "-44" });
        yield* bill(books, sent, "CR-1", "10", "4", "credit");
        expect(yield* settled()).toEqual({});
      }).pipe(inCompany),
    );

    it.effect("a supplier is owed on the account of what they were when they billed", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const books = yield* newBooks();
        const bills = yield* Bills.Bills;
        const profiles = yield* Profiles.Profiles;
        const companyId = yield* Tenancy.currentCompany;
        const when = { partyCategory: "related-party" };
        const related = yield* newAccount("related", "liability");
        const fees = yield* newAccount("related-fees", "expense");
        yield* AccountMappings.AccountMappings.use((mappings) =>
          mappings.set({
            rules: [
              { purpose: LedgerLink.purposes.payable, when, accountId: related.id },
              { purpose: LedgerLink.purposes.expense, when, accountId: fees.id },
            ],
          }),
        );
        yield* profiles.setSupplierProfile(companyId, books.clay, {
          accountCategory: "related-party",
        });
        const { id } = yield* bills.create({
          supplierId: books.clay,
          supplierNumber: "INV-1",
          date: day("1970-01-01"),
          lines: [{ description: "Advice", quantity: quantity("1"), unitPrice: money("10") }],
        });
        yield* approve(id);
        yield* profiles.setSupplierProfile(companyId, books.clay, {});
        expect(yield* settled()).toEqual({ "related-fees": "10", paid: "1", related: "-11" });
        yield* bills.void(id);
        expect(yield* settled()).toEqual({});
      }).pipe(inCompany),
    );

    it.effect("what is sent back on a return and credited leaves nothing not billed", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const books = yield* newBooks();
        const receiving = yield* Receiving.Receiving;
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const sent = yield* orderOf(books, "10", "4");
        yield* receive(books, sent, "10");
        yield* handleAll(yield* PurchasingLink.recordReceipts);
        yield* bill(books, sent, "INV-1", "10", "4");
        const { id, credit } = yield* returns.create({
          orderId: sent.id,
          lines: [{ lineId: first(sent.lines).id, quantity: quantity("3"), reason: "broken" }],
        });
        expect(amountOf(credit)).toBe("12");
        yield* returns.send(id);
        yield* handleAll(yield* BillsSubscriber.recordOrders);
        expect((yield* receiving.matchData(sent.id)).isOverBilled).toBe(true);
        expect(yield* settled()).toEqual({
          stock: "28",
          "goods-received": "12",
          paid: "4",
          payable: "-44",
        });
        const { mismatches } = yield* bill(books, sent, "CR-1", "3", "4", "credit", {
          returnId: id,
        });
        expect(mismatches).toEqual(Option.some([]));
        expect(yield* settled()).toEqual({ stock: "28", paid: "2.8", payable: "-30.8" });
        yield* handleAll(yield* BillsSubscriber.recordOrders);
        const match = yield* receiving.matchData(sent.id);
        expect([match.isOverBilled, amountOf({ amount: first(match.lines).toBill })]).toEqual([
          false,
          "0",
        ]);
        expect((yield* receiving.receivedNotBilled({})).items).toEqual([]);
        expect((yield* returns.get(id)).status).toBe("credited");
      }).pipe(inCompany),
    );

    it.effect("what is not kept in stock is an expense, and a foreign bill balances", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const USD = Currency.make("USD");
        const books = yield* newBooks();
        const bills = yield* Bills.Bills;
        const sent = yield* order(
          books,
          [
            { ...lineFor(books.mug, "10"), unitPrice: money("4", USD), freight: money("7", USD) },
            { ...hoursOf("2"), unitPrice: money("0.33", USD) },
          ],
          { currency: USD },
        );
        yield* receive(books, sent, "10");
        const linked = (index: number, part: Bill.Part, amount: string) => {
          const { id: lineId, quantity: ordered } = at(sent, index);
          return {
            order: { orderId: sent.id, lineId, part },
            quantity: quantity(amount, ordered.unit),
          };
        };
        const { id } = yield* bills.create({
          supplierId: books.clay,
          supplierNumber: "INV-1",
          currency: USD,
          date: day("1970-01-01"),
          lines: [
            linked(0, "goods", "10"),
            linked(0, "freight", "1"),
            linked(1, "goods", "2"),
            { ...hoursOf("1"), unitPrice: money("10", USD) },
          ],
        });
        const { number, base } = yield* approve(id);
        const all = yield* settled();
        expect(all).not.toHaveProperty("goods-received");
        expect(all).toMatchObject({
          stock: "60",
          "landed-cost": "10.5",
          payable: `-${amountOf(base.gross)}`,
          paid: amountOf(base.tax),
        });
        const journal = yield* journalOf(id);
        expect(yield* written(journal)).toBe(
          `Supplier bill ${number} | goods-received 60 | landed-cost 10.5 | expense 15.99 | paid 8.66 | payable -95.15`,
        );
      }).pipe(inCompany),
    );

    it.effect("what was spent keeps the dimensions of the order, or of the bill", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const books = yield* newBooks();
        const sent = yield* order(books, [
          { ...lineFor(books.mug, "10"), unitPrice: money("4"), dimensions: { project: tower } },
          { ...hoursOf("2"), unitPrice: money("30"), dimensions: { project: tower } },
        ]);
        yield* receive(books, sent, "10");
        yield* bill(books, sent, "INV-1", "10", "5");
        const { id: lineId, quantity: ordered } = at(sent, 1);
        const linked = {
          order: { orderId: sent.id, lineId, part: "goods" as const },
          quantity: ordered,
        };
        const { id } = yield* Bills.Bills.use(({ create }) =>
          create({
            supplierId: books.clay,
            supplierNumber: "INV-2",
            date: day("1970-01-01"),
            lines: [
              { ...linked, amount: money("45") },
              { ...linked, amount: money("15"), dimensions: { project: shop } },
              { ...hoursOf("1"), unitPrice: money("7") },
            ],
          }),
        );
        yield* approve(id);
        // What came and was billed leaves nothing, with dimensions or without.
        expect(yield* settled()).not.toHaveProperty("goods-received");
        expect(yield* spentBy("project")).toEqual([
          `expense ${tower} 45`,
          `expense ${shop} 15`,
          "expense none 7",
          `price-variance ${tower} 10`,
        ]);
      }).pipe(inCompany),
    );
  });
