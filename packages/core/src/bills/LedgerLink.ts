/**
 * Supplier bills in the general ledger: a subscriber that records a journal
 * of each bill and credit note that is approved, takes it back when it is
 * voided, and posts the difference when goods were billed for more or less
 * than they came at.
 *
 * A bill's journal credits what the supplier is owed, and debits what was
 * charged and the tax on it; a credit note's is the opposite. The accounts are
 * those that the company's `AccountMappings` gives for these purposes:
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | `bills.payable` | what suppliers are owed |
 * | `inventory.goods-received` | goods kept in stock: what was credited to it when they came |
 * | `inventory.landed-cost` | the freight of such goods |
 * | `bills.price-variance` | what goods were billed for beyond what they came at |
 * | `bills.expense` | everything else, by its `accountCategory` |
 * | `tax.paid` | the tax of each code, as `tax/TaxAccounts` says |
 *
 * See {@link postBills} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Product from "../catalogue/Product.js";
import * as Products from "../catalogue/Products.js";
import * as Company from "../Company.js";
import * as DimensionSet from "../DimensionSet.js";
import { dateAt, everyPage } from "../internal/service.js";
import * as InventoryLedgerLink from "../inventory/LedgerLink.js";
import { postedThatDay } from "../ledger/internal/happening.js";
import * as AccountMapping from "../ledger/AccountMapping.js";
import * as AccountMappings from "../ledger/AccountMappings.js";
import * as JournalLines from "../ledger/JournalLines.js";
import * as JournalRecorder from "../ledger/JournalRecorder.js";
import * as WaitingPostings from "../ledger/WaitingPostings.js";
import * as Money from "../Money.js";
import * as PurchaseOrder from "../purchasing/PurchaseOrder.js";
import * as Receiving from "../purchasing/Receiving.js";
import * as Subscriber from "../Subscriber.js";
import * as TaxAccounts from "../tax/TaxAccounts.js";
import * as Tenancy from "../Tenancy.js";
import * as Bill from "./Bill.js";
import * as BillEvent from "./BillEvent.js";
import * as Bills from "./Bills.js";
import * as ClearingEvent from "./ClearingEvent.js";
import * as Rules from "./internal/rules.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "bills";

/** What bills post to accounts for, beside what inventory and tax do. */
export const purposes = {
  /** What suppliers are owed. Its rules may depend on the supplier's category. */
  payable: AccountMapping.Purpose.make(`${MODULE}.payable`),
  /** What goods were billed for beyond what they came at. */
  priceVariance: AccountMapping.Purpose.make(`${MODULE}.price-variance`),
  /** What is not kept in stock. Its rules may depend on the line's `accountCategory`, and the supplier's. */
  expense: AccountMapping.Purpose.make(`${MODULE}.expense`),
} as const;

/**
 * What bills need accounts for, for the host's `PostingNeeds.layer`, beside
 * `TaxAccounts.needs` and, for goods kept in stock, inventory's.
 */
export const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: MODULE, purpose: purposes.payable, kinds: ["liability"], isOptional: false },
  {
    module: MODULE,
    purpose: purposes.priceVariance,
    kinds: ["expense", "income"],
    isOptional: false,
  },
  { module: MODULE, purpose: purposes.expense, kinds: ["expense", "asset"], isOptional: false },
];

/** The subscriber's name, and that of the system principal it posts as. */
export const NAME = "bills.post-bills";

const negated = ({ amount, currency }: Money.Money) =>
  Money.make(BigDecimal.negate(amount), currency);

const categoryOf = (category: Option.Option<string>): AccountMapping.Facts =>
  AccountMapping.factOf("productCategory", category);

/** The products of some variants, archived ones too, by variant. */
const productsOf = Effect.fnUntraced(function* (variantIds: ReadonlyArray<Product.VariantId>) {
  if (!Array.isReadonlyArrayNonEmpty(variantIds)) return () => Option.none<Product.Product>();
  const products = yield* Products.Products;
  const found = yield* everyPage((page) =>
    products.find({ variantIds: Array.dedupe(variantIds), archived: "include" }, page),
  );

  return (wanted: Option.Option<Product.VariantId>) =>
    Option.flatMap(wanted, (variantId) =>
      Array.findFirst(found, ({ variants }) => Array.some(variants, ({ id }) => id === variantId)),
    );
});

/** What a bill comes to for each purpose, which adds up to zero. */
const partsOf = Effect.fnUntraced(function* ({
  kind,
  accountCategory: partyCategory,
  lines,
  tax,
  base,
}: Bill.Bill) {
  const supplier = AccountMapping.factOf("partyCategory", partyCategory);
  const receiving = yield* Receiving.Receiving;
  const orders = yield* Effect.forEach(
    Rules.orderIdsOf(lines),
    (orderId) => receiving.matchData(orderId),
    { concurrency: 1 },
  );
  const productOf = yield* productsOf(
    Array.flatMap(lines, ({ variantId }) => Option.toArray(variantId)),
  );
  /** The purpose of a line, and what its account may depend on. */
  const useOf = ({ order, variantId, accountCategory, dimensions }: Bill.BillLine) => {
    const category = Option.flatMap(productOf(variantId), (product) => product.accountCategory);
    const stocked = Option.filter(order, ({ orderId, lineId }) =>
      Array.some(
        orders,
        (each) =>
          each.orderId === orderId &&
          Array.some(each.lines, (line) => line.lineId === lineId && line.kind === "goods"),
      ),
    );
    return Option.match(stocked, {
      onNone: () => ({
        purpose: purposes.expense,
        facts: { ...supplier, ...categoryOf(Option.orElse(accountCategory, () => category)) },
        dimensions,
      }),
      // Goods leave the account that they came to, whatever the line says, and came without dimensions.
      onSome: ({ part }) => ({
        purpose:
          part === "goods"
            ? InventoryLedgerLink.purposes.goodsReceived
            : InventoryLedgerLink.purposes.landedCost,
        facts: categoryOf(category),
        dimensions: DimensionSet.empty,
      }),
    });
  };

  const { rate } = base;
  const signed = (each: Money.Money) => (kind === "bill" ? each : negated(each));
  /** A debit of a bill, which a credit note credits. */
  const part = (
    {
      purpose,
      facts,
      dimensions = DimensionSet.empty,
    }: AccountMapping.ResolveInput & { readonly dimensions?: DimensionSet.DimensionSet },
    amount: Money.Money,
    original: Money.Money,
  ): JournalLines.Part => {
    return {
      purpose,
      facts: { ...facts, documentType: Bill.ENTITY },
      amount: signed(amount),
      dimensions,
      ...(rate.from !== rate.to && { original: { amount: signed(original), rate } }),
    };
  };
  return [
    part({ purpose: purposes.payable, facts: supplier }, negated(base.gross), negated(tax.gross)),
    ...Array.map(
      Array.zip(Array.zip(lines, tax.lines), base.lines),
      ([[line, original], { net }]) => part(useOf(line), net, original.net),
    ),
    ...Array.zipWith(tax.codes, base.codes, (original, { tax: amount }) =>
      part(TaxAccounts.accountOf({ code: original.code, use: "purchases" }), amount, original.tax),
    ),
  ];
});

const isPosted = (parts: ReadonlyArray<JournalLines.Part>) =>
  Array.some(parts, ({ amount: { amount } }) => !BigDecimal.isZero(amount));

const linesFor = (parts: ReadonlyArray<JournalLines.Part>) =>
  Effect.flatMap(
    AccountMappings.AccountMappings.use(({ mapping }) => mapping),
    ({ rules }) => Effect.fromResult(JournalLines.make(parts, rules)),
  );

/** The bill of an event, when anything of it is posted. */
const postedOf = Effect.fnUntraced(function* (id: Bill.BillId) {
  const parts = yield* Effect.flatMap(
    Bills.Bills.use(({ get }) => get(id)),
    partsOf,
  );

  return Option.liftPredicate(isPosted)(parts);
});

const keyOf = (id: Bill.BillId) => `bills.bill/${id}`;

const sourceOf = (id: Bill.BillId) => ({ entityKind: Bill.ENTITY, entityId: id });

/** What a journal is for: `"Supplier credit CRN-0001"`. */
const descriptionOf = ({ kind, number }: { readonly kind: Bill.Kind; readonly number: string }) =>
  `Supplier ${kind} ${number}`;

/** The two sides of what goods were billed for beside what they came at. */
const varianceOf = Effect.fnUntraced(function* (
  lines: Effect.Success<ReturnType<typeof ClearingEvent.Varied.decode>>["payload"]["lines"],
) {
  const productOf = yield* productsOf(
    Array.flatMap(lines, ({ variantId }) => Option.toArray(variantId)),
  );

  return Array.flatMap(
    lines,
    ({ variantId, amount, dimensions }): ReadonlyArray<JournalLines.Part> => {
      const facts = {
        ...categoryOf(Option.flatMap(productOf(variantId), (product) => product.accountCategory)),
        documentType: Bill.ENTITY,
      };
      return [
        { purpose: InventoryLedgerLink.purposes.goodsReceived, facts, amount },
        { purpose: purposes.priceVariance, facts, amount: negated(amount), dimensions },
      ];
    },
  );
});

/**
 * Records a journal of each bill and credit note on its own day, takes it back
 * on the day it is voided, and posts each difference from what goods came at.
 *
 * It posts as the system principal {@link NAME}, which the host's policies
 * let do `bill:read`, `purchase-receiving:match`, `product:list`,
 * `account-mapping:read` and `journal:record`. A purpose with no account fails
 * it (`ledger.account-mapping-missing`): map one, and have the outbox deliver
 * the event again.
 *
 * @example
 * ```ts
 * import * as Array from "effect/Array";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 * import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([LedgerLink.postBills]);
 *
 * // No period closes while one of its events waits.
 * export const waiting = Layer.unwrap(
 *   Effect.map(LedgerLink.poster, (poster) => WaitingPostings.layer([poster])),
 * );
 *
 * // `AccountMappings.readiness` says what has no account yet.
 * export const posting = PostingNeeds.layer(
 *   Array.appendAll(LedgerLink.needs, TaxAccounts.needs),
 * );
 * ```
 */
export const postBills: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | Bills.Bills
    | Receiving.Receiving
    | Products.Products
    | AccountMappings.AccountMappings
    | JournalRecorder.JournalRecorder
    | Company.CompanyRepository
  >
> = Subscriber.make(
  NAME,
  [BillEvent.Approved, BillEvent.Voided, ClearingEvent.Varied],
  Effect.fnUntraced(function* (event) {
    const { companyId } = event.payload;
    const recorder = yield* JournalRecorder.JournalRecorder;
    yield* Match.value(event).pipe(
      Match.discriminatorsExhaustive("type")({
        [BillEvent.Approved.type]: ({ payload }) =>
          Effect.gen(function* () {
            const parts = yield* postedOf(payload.billId);
            if (Option.isNone(parts)) return;
            yield* recorder.record({
              key: keyOf(payload.billId),
              source: sourceOf(payload.billId),
              date: payload.date,
              description: descriptionOf(payload),
              lines: yield* linesFor(parts.value),
            });
          }),
        [BillEvent.Voided.type]: ({ payload, occurredAt }) =>
          Effect.gen(function* () {
            if (!payload.wasApproved || Option.isNone(yield* postedOf(payload.billId))) return;
            const key = keyOf(payload.billId);
            yield* recorder.retract({
              key: `${key}/void`,
              retracts: key,
              source: sourceOf(payload.billId),
              date: yield* dateAt(yield* Company.get(companyId), occurredAt),
            });
          }),
        [ClearingEvent.Varied.type]: ({ payload: { orderId, date, lines }, eventId }) =>
          Effect.gen(function* () {
            yield* recorder.record({
              key: `bills.goods/${eventId}`,
              source: { entityKind: PurchaseOrder.ENTITY, entityId: orderId },
              date,
              description: "Goods billed for more or less than they came at",
              lines: yield* linesFor(yield* varianceOf(lines)),
            });
          }),
      }),
      Tenancy.withCompany(companyId),
    );
  }, Auth.System.provide(NAME)),
);

/**
 * The subscriber's place in the host's `WaitingPostings.layer`, so that no
 * period closes on a bill that is still to be posted in it.
 */
export const poster: Effect.Effect<WaitingPostings.Poster, never, Company.CompanyRepository> =
  Effect.map(Effect.service(Company.CompanyRepository), (companies) => ({
    name: NAME,
    events: [
      WaitingPostings.posted(BillEvent.Approved, ({ payload }) => Option.some(payload.date)),
      WaitingPostings.posted(ClearingEvent.Varied, ({ payload }) => Option.some(payload.date)),
      postedThatDay(companies, BillEvent.Voided),
    ],
  }));
