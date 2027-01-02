/** What the commands on a request for quotation decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import * as Decimal from "../../Decimal.js";
import type * as DomainEvent from "../../DomainEvent.js";
import * as ExchangeRate from "../../ExchangeRate.js";
import * as Money from "../../Money.js";
import type * as Party from "../../party/Party.js";
import * as Quantity from "../../Quantity.js";
import * as RequestForQuotation from "../RequestForQuotation.js";
import * as RequestForQuotationEvent from "../RequestForQuotationEvent.js";
import { fine, totalOf } from "./amounts.js";
import { fieldsOf } from "../../internal/copying.js";
import type { Wanted } from "./orders.js";
import { type Decided, happened } from "../../internal/service.js";
import { violation } from "./service.js";

type Rfq = RequestForQuotation.RequestForQuotation;
type Line = RequestForQuotation.RfqLine;
type Quote = RequestForQuotation.SupplierQuote;

/** A request after a change that an event only names. */
export const changedRequest = (
  request: Rfq,
  changes: Partial<Rfq>,
  event: DomainEvent.DomainEvent<
    string,
    ReturnType<typeof RequestForQuotationEvent.payloadOf>,
    unknown
  >,
): Decided<Rfq> => {
  const next = new RequestForQuotation.RequestForQuotation({ ...fieldsOf(request), ...changes });
  return { next, events: [happened(event, RequestForQuotationEvent.payloadOf(next))] };
};

/** The line of a request with this id. */
export const requestLineOf = (
  { lines }: Pick<Rfq, "lines">,
  id: RequestForQuotation.LineId,
): Result.Result<Line, BizError.NotFound> =>
  Result.fromOption(
    Array.findFirst(lines, (line) => line.id === id),
    () => new BizError.NotFound({ entity: "RequestForQuotationLine", id }),
  );

/** Whether a quote holds no more on a day. */
const isExpired = ({ validUntil }: Quote, on: CalendarDate.CalendarDate) =>
  Option.exists(validUntil, (last) => last < on);

/** How much an order would be for: what is wanted, or the supplier's minimum. */
const orderedOf = ({ quantity }: Line, { minimumQuantity }: Quote): Quantity.Quantity =>
  new Quantity.Quantity({
    ...fieldsOf(quantity),
    amount: BigDecimal.max(
      quantity.amount,
      Option.getOrElse(minimumQuantity, () => Decimal.zero),
    ),
  });

/** A quote as it is compared, with its place among the suppliers of the product. */
interface Placed extends RequestForQuotation.RankedQuote {
  readonly place: number;
}

const last = Number.MAX_SAFE_INTEGER;

const byRank: O.Order<Placed> = O.combineAll([
  O.mapInput(O.Boolean, ({ isExpired: isOver }: Placed) => isOver),
  O.mapInput(BigDecimal.Order, ({ landedPrice }: Placed) => landedPrice.amount),
  O.mapInput(O.Number, ({ leadTimeDays }: Placed) => Option.getOrElse(leadTimeDays, () => last)),
  O.mapInput(O.Number, ({ place }: Placed) => place),
  O.mapInput(O.String, ({ quoteId }: Placed) => quoteId),
]);

/**
 * The quotes for a line, the best first: what one costs with its freight, then
 * how soon it comes, then whom the company turns to first. Those that hold no
 * more are last.
 */
export const ranked = (
  { quotes }: Rfq,
  line: Line,
  {
    on,
    rates,
    suppliers,
  }: {
    readonly on: CalendarDate.CalendarDate;
    /** The rate of each currency quoted in to the request's. */
    readonly rates: ReadonlyArray<ExchangeRate.ExchangeRate>;
    /** The product's suppliers, those to turn to first ahead. */
    readonly suppliers: ReadonlyArray<Party.PartyId>;
  },
): Result.Result<ReadonlyArray<RequestForQuotation.RankedQuote>, BizError.BusinessRuleViolation> =>
  Result.map(
    Result.all(
      Array.flatMap(
        Array.filter(quotes, ({ lineId }) => lineId === line.id),
        (quote: Quote) => {
          const { unitPrice, freight, supplierId, leadTimeDays } = quote;
          const { currency } = unitPrice;
          const quantity = orderedOf(line, quote);
          const total = totalOf(currency, [
            Money.multiply(unitPrice, quantity.amount),
            ...Option.toArray(freight),
          ]);
          const each = Money.make(
            Option.getOrElse(
              Decimal.divide(total.amount, quantity.amount, fine(12)),
              () => Decimal.zero,
            ),
            currency,
          );
          return Array.map(
            Option.toArray(Array.findFirst(rates, ({ from }) => from === currency)),
            (rate) =>
              Result.map(ExchangeRate.convert(each, rate, fine(6)), (landedPrice): Placed => ({
                quoteId: quote.id,
                supplierId,
                quantity,
                landedPrice,
                total,
                leadTimeDays,
                isExpired: isExpired(quote, on),
                place: Option.getOrElse(
                  Array.findFirstIndex(suppliers, (id) => id === supplierId),
                  () => last,
                ),
              })),
          );
        },
      ),
    ),
    (placed) => Array.map(Array.sort(placed, byRank), ({ place: _, ...quote }) => quote),
  );

/** A request with what a supplier quoted, in place of what they quoted for the same lines before. */
export const quoted = (
  request: Rfq,
  quotes: Array.NonEmptyReadonlyArray<Quote>,
): Result.Result<Decided<Rfq>, BizError.NotFound | BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const { supplierId } = Array.headNonEmpty(quotes);
    if (!Array.contains(request.supplierIds, supplierId)) {
      return yield* Result.fail(
        violation("not-invited", "The supplier was not asked", { supplierId }),
      );
    }
    const lines = yield* Result.all(
      Array.map(quotes, ({ lineId }) => requestLineOf(request, lineId)),
    );
    if (Array.some(lines, ({ award }) => Option.isSome(award))) {
      return yield* Result.fail(
        violation("already-awarded", "A line of it is on an order already"),
      );
    }

    const isReplaced = (old: Quote) =>
      old.supplierId === supplierId && Array.some(quotes, ({ lineId }) => lineId === old.lineId);
    const next = new RequestForQuotation.RequestForQuotation({
      ...fieldsOf(request),
      quotes: [...Array.filter(request.quotes, (old) => !isReplaced(old)), ...quotes],
    });
    return {
      next,
      events: [
        happened(RequestForQuotationEvent.Quoted, {
          ...RequestForQuotationEvent.payloadOf(next),
          supplierId,
        }),
      ],
    };
  });

/** A line and the quote that wins it. */
export interface Won {
  readonly line: Line;
  readonly quote: Quote;
}

/** What wins, less what won already: the quotes must hold on the day. */
export const winnersOf = (
  request: Rfq,
  { lines: wanted }: Pick<RequestForQuotation.AwardInput, "lines">,
  on: CalendarDate.CalendarDate,
): Result.Result<
  ReadonlyArray<Won>,
  BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError
> =>
  Result.gen(function* () {
    if (Array.dedupe(Array.map(wanted, ({ lineId }) => lineId)).length !== wanted.length) {
      return yield* Result.fail(BizError.invalid(["lines"], "A line has one winner"));
    }
    const won = yield* Result.all(
      Array.map(wanted, ({ lineId, quoteId }) =>
        Result.gen(function* () {
          const line = yield* requestLineOf(request, lineId);
          const quote = yield* Result.fromOption(
            Array.findFirst(
              request.quotes,
              (each) => each.id === quoteId && each.lineId === lineId,
            ),
            () => new BizError.NotFound({ entity: "SupplierQuote", id: quoteId }),
          );
          if (Option.exists(line.award, (award) => award.quoteId !== quoteId)) {
            return yield* Result.fail(
              violation("already-awarded", "Another quote won the line", { lineId }),
            );
          }

          return isExpired(quote, on) && Option.isNone(line.award)
            ? yield* Result.fail(violation("quote-expired", "The quote holds no more", { quoteId }))
            : { line, quote };
        }),
      ),
    );

    return Array.filter(won, ({ line }) => Option.isNone(line.award));
  });

/** Whether two lines won go on one order. */
const isTogether = (left: Won, right: Won) =>
  left.quote.supplierId === right.quote.supplierId &&
  left.quote.unitPrice.currency === right.quote.unitPrice.currency &&
  Equal.equals(left.line.deliverTo, right.line.deliverTo);

/** What was won, by the order it goes on. */
export const byOrder = (won: ReadonlyArray<Won>): ReadonlyArray<Array.NonEmptyReadonlyArray<Won>> =>
  Array.map(Array.dedupeWith(won, isTogether), (first) => [
    first,
    ...Array.filter(won, (each) => each !== first && isTogether(first, each)),
  ]);

/** What an order is to have for a line won. */
export const wantedOfQuote = (
  { line, quote }: Won,
  expectedOn: Option.Option<CalendarDate.CalendarDate>,
): Wanted => ({
  ...(Option.isSome(line.variantId)
    ? { variantId: line.variantId.value }
    : { description: line.description }),
  quantity: orderedOf(line, quote),
  unitPrice: quote.unitPrice,
  ...(Option.isSome(quote.freight) && { freight: quote.freight.value }),
  ...(Option.isSome(quote.note) && { note: quote.note.value }),
  ...(Option.isSome(expectedOn) && { expectedOn: expectedOn.value }),
  ...(Option.isSome(line.sales) && { sales: line.sales.value }),
  dimensions: line.dimensions,
  ...(Option.isSome(line.requisition) && { requisition: line.requisition.value }),
});
