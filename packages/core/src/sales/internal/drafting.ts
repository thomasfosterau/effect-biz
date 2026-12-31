/** Prices the lines of a quotation or an order from the catalogue. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Address from "../../Address.js";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import * as Pricing from "../../catalogue/Pricing.js";
import type * as Product from "../../catalogue/Product.js";
import * as ProductRepository from "../../catalogue/ProductRepository.js";
import type * as Quote from "../../catalogue/Quote.js";
import type * as Company from "../../Company.js";
import type * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import * as ExchangeRate from "../../ExchangeRate.js";
import * as Money from "../../Money.js";
import type * as Party from "../../party/Party.js";
import * as Percentage from "../../Percentage.js";
import type * as Rounding from "../../Rounding.js";
import * as Tenancy from "../../Tenancy.js";
import * as Line from "../Line.js";
import * as SalesSettings from "../SalesSettings.js";
import * as TaxEstimates from "../TaxEstimates.js";
import { less, policyFor, rescaled, totalOf, totalsOf } from "./amounts.js";
import { everyPage } from "../../internal/service.js";
import { violation } from "./service.js";
import { fieldsOf } from "../../internal/copying.js";

/** Who set a price, and when. */
export interface Stamp {
  readonly by: string;
  readonly at: DateTime.Utc;
}

/** What a document says of how its lines are priced. */
export interface Terms {
  readonly customerId: Party.PartyId;
  readonly channel: Option.Option<string>;
  readonly currency: Currency.CurrencyCode;
  /** Whether prices include tax, when the document says; else as its price lists do. */
  readonly isTaxInclusive: Option.Option<boolean>;
  /** The day to price on. */
  readonly pricedOn: CalendarDate.CalendarDate;
  readonly discount: Option.Option<Line.Discount>;
  readonly shipTo: Option.Option<Address.Address>;
}

/** A line to price. Its `fixed` amounts, for `from` of it, stay in proportion. */
export interface Wanted {
  readonly id: Line.LineId;
  readonly variantId: Option.Option<Product.VariantId>;
  readonly description: string;
  readonly note: Line.Line["note"];
  readonly selections: Line.Line["selections"];
  readonly quantity: Line.Line["quantity"];
  readonly requestedOn: Line.Line["requestedOn"];
  readonly taxCategory: Option.Option<string>;
  readonly isDropship: boolean;
  /** The price set by hand. */
  readonly manual: Option.Option<{
    readonly unitPrice: Money.Money;
    readonly price: Line.ManualPrice;
  }>;
  readonly fixed: Option.Option<Line.Line>;
}

/** What is wanted by a line to add. */
export const wantedOf = (id: Line.LineId, input: Line.LineInput, { by, at }: Stamp): Wanted => ({
  id,
  variantId: Option.fromUndefinedOr(input.variantId),
  description: input.description ?? "",
  note: Option.fromUndefinedOr(input.note),
  selections: input.selections ?? [],
  quantity: input.quantity,
  requestedOn: Option.fromUndefinedOr(input.requestedOn),
  taxCategory: Option.fromUndefinedOr(input.taxCategory),
  isDropship: input.isDropship ?? false,
  manual: Option.map(Option.fromUndefinedOr(input.unitPrice), (unitPrice) => ({
    unitPrice,
    price: { reason: Option.fromUndefinedOr(input.priceReason), by, at },
  })),
  fixed: Option.none(),
});

/** What is wanted by a line as it is. */
export const keptOf = (line: Line.Line): Wanted => ({
  ...fieldsOf(line),
  isDropship: line.kind === "dropship",
  manual: Option.map(line.manualPrice, (price) => ({ unitPrice: line.unitPrice, price })),
  fixed: Option.liftPredicate(line, ({ isFixed }) => isFixed),
});

/** What is wanted by a line whose price was agreed on, whatever set it. */
export const agreedOf = (line: Line.Line): Wanted => ({
  ...keptOf(line),
  fixed: Option.some(line),
});

/** What is wanted by a line with changes to it. */
export const changedOf = (
  line: Line.Line,
  { unitPrice, priceReason, description, ...rest }: Line.LineUpdate,
  { by, at }: Stamp,
): Result.Result<Wanted, BizError.ValidationError> => {
  const kept = keptOf(line);
  const isDescribed = Option.isNone(line.variantId);
  if (description !== undefined && !isDescribed) {
    return Result.fail(BizError.invalid(["description"], "The catalogue describes this line"));
  }
  const changed = {
    ...kept,
    ...rest,
    description: description ?? line.description,
  };
  if (unitPrice === undefined) {
    return priceReason === undefined
      ? Result.succeed(changed)
      : Result.fail(BizError.invalid(["priceReason"], "Give a reason with its price"));
  }
  if (Option.isNone(unitPrice)) {
    return isDescribed
      ? Result.fail(BizError.invalid(["unitPrice"], "No price list has a described line"))
      : Result.succeed({ ...changed, manual: Option.none(), fixed: Option.none() });
  }
  return isDescribed || priceReason !== undefined
    ? Result.succeed({
        ...changed,
        manual: Option.some({
          unitPrice: unitPrice.value,
          price: { reason: Option.fromUndefinedOr(priceReason), by, at },
        }),
        fixed: Option.none(),
      })
    : Result.fail(BizError.invalid(["priceReason"], "Say why it is not the listed price"));
};

/** What a document's lines came to. */
export interface Drafted {
  readonly lines: ReadonlyArray<Line.Line>;
  readonly isTaxInclusive: boolean;
  readonly totals: Line.Totals;
  /** How the discounts of the whole document came about. */
  readonly steps: ReadonlyArray<Quote.Step>;
}

const dependencies = Effect.all(
  {
    pricing: Effect.service(Pricing.Pricing),
    products: Effect.service(ProductRepository.ProductRepository),
    taxes: Effect.service(TaxEstimates.TaxEstimates),
    rates: Effect.service(ExchangeRate.ExchangeRates),
    settings: Effect.service(SalesSettings.SalesSettings),
  },
  { concurrency: 1 },
);

const kindOf = ({ kind }: Product.Product, isDropship: boolean): Line.Kind => {
  if (isDropship) return "dropship";
  return kind === "kit" || kind === "service" ? kind : "goods";
};

const amountOff = (
  { off }: Line.Discount,
  total: Money.Money,
  mode: Rounding.RoundingMode,
): Result.Result<Money.Money, BizError.ValidationError> =>
  Match.valueTags(off, {
    Percentage: ({ percentage }) =>
      Result.succeed(
        Money.make(
          Percentage.of(total.amount, percentage, policyFor(mode, total.currency)),
          total.currency,
        ),
      ),
    Amount: ({ amount }) =>
      amount.currency === total.currency &&
      BigDecimal.isLessThanOrEqualTo(amount.amount, total.amount)
        ? Result.succeed(amount)
        : Result.fail(
            BizError.invalid(["discount"], "More than the lines it is off, or another currency"),
          ),
  });

/** Takes a discount set by hand off the lines whose price is not kept. */
const discounted = (
  lines: ReadonlyArray<Line.Line>,
  isKept: (line: Line.Line) => boolean,
  discount: Option.Option<Line.Discount>,
  currency: Currency.CurrencyCode,
  mode: Rounding.RoundingMode,
): Result.Result<
  ReadonlyArray<Line.Line>,
  BizError.ValidationError | BizError.BusinessRuleViolation
> =>
  Result.gen(function* () {
    if (Option.isNone(discount)) return lines;
    const open = Array.map(lines, (line) => (isKept(line) ? Money.zero(currency) : line.total));
    const amount = yield* amountOff(discount.value, totalOf(currency, open), mode);
    if (Money.isZero(amount) || !Array.isReadonlyArrayNonEmpty(open)) return lines;
    const shares = yield* Money.allocate(
      amount,
      Array.map(open, (each) => each.amount),
      policyFor(mode, currency),
    );

    return Array.zipWith(lines, shares, (line, off) =>
      Money.isZero(off)
        ? line
        : new Line.Line({
            ...fieldsOf(line),
            orderDiscount: totalOf(currency, [line.orderDiscount, off]),
            total: less(line.total, off),
          }),
    );
  });

/** Whether a line's price is lower than staff may give without approval. */
const approvalOf = (
  line: Line.Line,
  largest: Option.Option<Percentage.Percentage>,
): Line.Approval => {
  if (Option.isNone(largest) || Option.isNone(line.variantId)) return "not-needed";
  // The least it may come to; nobody can tell without a listed price.
  const isLow = Option.match(line.listTotal, {
    onNone: () => true,
    onSome: (listed) =>
      BigDecimal.isLessThan(
        line.total.amount,
        BigDecimal.multiply(
          listed.amount,
          BigDecimal.subtract(Decimal.one, Percentage.toFactor(largest.value)),
        ),
      ),
  });
  return isLow ? "needed" : "not-needed";
};

/** What prices a document's lines, over the layer's services. */
export const makeDrafting = Effect.map(
  dependencies,
  ({ pricing, products, taxes, rates, settings }) => {
    const productsOf = (wanted: ReadonlyArray<Wanted>) => {
      const variantIds = Array.dedupe(
        Array.getSomes(Array.map(wanted, ({ variantId }) => variantId)),
      );
      return Array.isReadonlyArrayNonEmpty(variantIds)
        ? everyPage((request) => products.find({ variantIds, archived: "include" }, request)).pipe(
            Effect.catchTag("ValidationError", Effect.die),
          )
        : Effect.succeed([]);
    };

    /** Estimates the tax on lines, and what they come to. */
    const settle = Effect.fnUntraced(function* (
      company: Company.Company,
      terms: Terms,
      isTaxInclusive: boolean,
      lines: ReadonlyArray<Line.Line>,
      /** The rate of the document's date, once it has one. */
      known: Option.Option<ExchangeRate.ExchangeRate>,
    ) {
      const { currency } = terms;
      const estimated = yield* taxes.estimate({
        companyId: company.id,
        customerId: terms.customerId,
        shipTo: terms.shipTo,
        currency,
        isTaxInclusive,
        on: terms.pricedOn,
        lines: Array.map(lines, ({ id, taxCategory, total }) => ({
          id,
          taxCategory,
          amount: total,
        })),
      });
      const taxed = Array.map(
        lines,
        (line) =>
          new Line.Line({
            ...fieldsOf(line),
            tax: Option.flatMap(estimated, (each) => HashMap.get(each, line.id)),
          }),
      );
      const request = { from: currency, to: company.baseCurrency, on: terms.pricedOn };
      const exchangeRate = yield* Option.match(
        Option.orElse(known, () => ExchangeRate.resolve([], request)),
        { onNone: () => rates.rate(request), onSome: Effect.succeed },
      );

      return {
        lines: taxed,
        totals: totalsOf(taxed, {
          currency,
          isTaxInclusive,
          exchangeRate,
          mode: company.rounding.mode,
        }),
      };
    });

    return {
      settle,
      productsOf,
      /** The lines priced at the terms, in the order they are given. */
      draft: Effect.fnUntraced(function* (
        company: Company.Company,
        terms: Terms,
        wanted: ReadonlyArray<Wanted>,
        agreedRate: Option.Option<ExchangeRate.ExchangeRate> = Option.none(),
      ) {
        if (wanted.length > Line.maxLines) {
          return yield* BizError.invalid(["lines"], `More than ${Line.maxLines} lines`);
        }
        const { currency } = terms;
        const { mode } = company.rounding;
        const open = Array.filter(wanted, ({ fixed }) => Option.isNone(fixed));
        const found = yield* productsOf(open);
        const productOf = (id: Product.VariantId) =>
          Effect.fromOption(
            Array.findFirst(found, ({ variants }) =>
              Array.some(variants, (each) => each.id === id),
            ),
            () => new BizError.NotFound({ entity: "Variant", id }),
          );
        const quote = (lines: Quote.Request["lines"], isTaxInclusive: Option.Option<boolean>) =>
          Tenancy.withCompany(
            pricing.quote({
              customerId: terms.customerId,
              currency,
              on: terms.pricedOn,
              lines,
              ...(Option.isSome(terms.channel) && { channel: terms.channel.value }),
              ...(Option.isSome(isTaxInclusive) && { isTaxInclusive: isTaxInclusive.value }),
            }),
            company.id,
          );
        const listed = Array.flatMap(open, ({ id, variantId, manual, quantity, selections }) =>
          Option.isSome(variantId) && Option.isNone(manual)
            ? [{ id, line: { variantId: variantId.value, quantity, selections } }]
            : [],
        );
        const quoted = Array.isReadonlyArrayNonEmpty(listed)
          ? Option.some(
              yield* quote(
                Array.map(listed, ({ line }) => line),
                terms.isTaxInclusive,
              ),
            )
          : Option.none();
        const isTaxInclusive = Option.getOrElse(
          Option.orElse(
            Option.map(quoted, (each) => each.isTaxInclusive),
            () => terms.isTaxInclusive,
          ),
          () => false,
        );
        const priced = HashMap.fromIterable(
          Array.zip(
            Array.map(listed, ({ id }) => id),
            Option.match(quoted, { onNone: () => [], onSome: ({ lines }) => lines }),
          ),
        );
        const lineOf = Effect.fnUntraced(function* (each: Wanted) {
          const { id, note, requestedOn, quantity, selections } = each;
          if (Option.isSome(each.fixed)) {
            const { value: fixed } = each.fixed;
            if (quantity.unit !== fixed.quantity.unit) {
              return yield* violation("price-fixed", "The price agreed on is for another unit", {
                lineId: id,
              });
            }
            return new Line.Line({
              ...fieldsOf(fixed),
              ...rescaled(fixed, fixed.quantity.amount, quantity.amount, mode),
              note,
              requestedOn,
              quantity,
            });
          }
          const zero = Money.zero(currency);
          const base = {
            id,
            note,
            requestedOn,
            quantity,
            selections,
            tax: Option.none(),
            approval: "not-needed" as const,
            isFixed: false,
          };
          const product = yield* Effect.transposeOption(Option.map(each.variantId, productOf));
          if (each.isDropship && Option.exists(product, ({ kind }) => kind === "service")) {
            return yield* BizError.invalid(["isDropship"], "A service is not shipped");
          }
          const known = Option.match(product, {
            onNone: () => ({
              kind: "service" as const,
              productId: Option.none(),
              sku: Option.none(),
              description: each.description,
              taxCategory: each.taxCategory,
            }),
            onSome: (sold) => ({
              kind: kindOf(sold, each.isDropship),
              productId: Option.some(sold.id),
              sku: Option.flatMap(
                Array.findFirst(sold.variants, (variant) =>
                  Option.contains(each.variantId, variant.id),
                ),
                ({ sku }) => sku,
              ),
              description: sold.name,
              taxCategory: sold.taxCategory,
            }),
          });
          if (Option.isSome(each.manual)) {
            const { unitPrice, price } = each.manual.value;
            if (unitPrice.currency !== currency) {
              return yield* BizError.invalid(["unitPrice"], `Not in ${currency}`);
            }
            // Asked for alone, so that a line no list prices leaves the others be.
            const reference = yield* Effect.transposeOption(
              Option.map(each.variantId, (variantId) =>
                quote([{ variantId, quantity, selections }], Option.some(isTaxInclusive)).pipe(
                  Effect.map(({ lines }) => Option.map(Array.head(lines), ({ total }) => total)),
                  Effect.catchTag("BusinessRuleViolation", (refused) =>
                    refused.code === "catalogue.no-price"
                      ? Effect.succeedNone
                      : Effect.fail(refused),
                  ),
                ),
              ),
            );
            const gross = Money.round(
              Money.multiply(unitPrice, quantity.amount),
              policyFor(mode, currency),
            );
            return new Line.Line({
              ...base,
              ...known,
              variantId: each.variantId,
              unitPrice,
              gross,
              discounts: [],
              orderDiscount: zero,
              total: gross,
              listTotal: Option.flatten(reference),
              manualPrice: Option.some(price),
              steps: [],
            });
          }
          const line = yield* Effect.orDie(Effect.fromOption(HashMap.get(priced, id)));

          return new Line.Line({
            ...base,
            ...known,
            variantId: each.variantId,
            unitPrice: line.unitPrice,
            gross: line.gross,
            discounts: line.discounts,
            orderDiscount: line.orderDiscount,
            total: line.total,
            listTotal: Option.some(line.total),
            manualPrice: Option.none(),
            steps: line.steps,
          });
        });
        const isKept = ({ id }: Line.Line) =>
          Array.some(wanted, (each) => each.id === id && Option.isSome(each.fixed));
        const lines = Array.map(
          yield* Effect.fromResult(
            discounted(
              yield* Effect.forEach(wanted, lineOf, { concurrency: 1 }),
              isKept,
              terms.discount,
              currency,
              mode,
            ),
          ),
          (line) =>
            isKept(line)
              ? line
              : new Line.Line({
                  ...fieldsOf(line),
                  approval: approvalOf(line, settings.largestDiscount),
                }),
        );
        const settled = yield* settle(company, terms, isTaxInclusive, lines, agreedRate);

        const drafted: Drafted = {
          ...settled,
          isTaxInclusive,
          steps: Option.match(quoted, { onNone: () => [], onSome: ({ steps }) => steps }),
        };
        return drafted;
      }),
    };
  },
);
