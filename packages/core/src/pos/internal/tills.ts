/** What happens to a shift. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import type * as Currency from "../../Currency.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import type * as CashMovement from "../CashMovement.js";
import type * as Register from "../Register.js";
import * as Shift from "../Shift.js";
import * as ShiftEvent from "../ShiftEvent.js";

type Fallible<A> = Result.Result<A, BizError.BusinessRuleViolation>;

/** A rule of this module that a command breaks. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `pos.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });

/** An amount, once it is known to be of a currency and made of its smallest coins. */
export const inCoins = (
  currency: Currency.CurrencyCode,
  money: Money.Money,
): Fallible<Money.Money> =>
  Result.flatMap(Money.add(Money.zero(currency), money), (same) =>
    Result.map(Money.toMinorUnits(same), () => same),
  );

/** A shift that begins with a float in the drawer. */
export const opened = (
  register: Pick<Register.Register, "id" | "companyId" | "storeId" | "shifts">,
  currency: Currency.CurrencyCode,
  { float }: Pick<Shift.OpenInput, "float">,
  { id, audit }: Pick<Shift.Shift, "id" | "audit">,
): Fallible<Decided<Shift.Shift>> =>
  Result.map(inCoins(currency, float), (given) => {
    const zero = Money.zero(currency);
    const next = new Shift.Shift({
      id,
      companyId: register.companyId,
      storeId: register.storeId,
      registerId: register.id,
      number: register.shifts + 1,
      currency,
      float: given,
      totals: {
        takings: [],
        salesTax: zero,
        refundedTax: zero,
        paidIn: zero,
        paidOut: zero,
        dropped: zero,
        noSales: 0,
      },
      status: "open",
      closing: Option.none(),
      audit,
    });
    return {
      next,
      events: [happened(ShiftEvent.Opened, { ...ShiftEvent.payloadOf(next), float: next.float })],
    };
  });

const withTotals = (shift: Shift.Shift, totals: Partial<Shift.Totals>) =>
  new Shift.Shift({ ...fieldsOf(shift), totals: { ...shift.totals, ...totals } });

const totalOf = {
  "paid-in": "paidIn",
  "paid-out": "paidOut",
  dropped: "dropped",
} as const satisfies Record<CashMovement.Direction, keyof Shift.Totals>;

/** A shift once cash went in or out of its drawer. */
export const moved = (
  shift: Shift.Shift,
  cashMovementId: CashMovement.CashMovementId,
  { kind, amount }: Pick<CashMovement.MoveInput, "kind" | "amount">,
): Fallible<Decided<Shift.Shift>> =>
  Result.gen(function* () {
    const given = yield* inCoins(shift.currency, amount);
    const total = totalOf[kind];
    const next = withTotals(shift, { [total]: yield* Money.add(shift.totals[total], given) });

    return {
      next,
      events: [
        happened(ShiftEvent.CashMoved, {
          ...ShiftEvent.payloadOf(next),
          cashMovementId,
          kind,
          amount: given,
        }),
      ],
    };
  });

/** A shift once its drawer was opened for no sale. */
export const drawerOpened = (
  shift: Shift.Shift,
  cashMovementId: CashMovement.CashMovementId,
): Decided<Shift.Shift> => {
  const next = withTotals(shift, { noSales: shift.totals.noSales + 1 });
  return {
    next,
    events: [happened(ShiftEvent.DrawerOpened, { ...ShiftEvent.payloadOf(next), cashMovementId })],
  };
};

/** What one sale took, or one refund gave back. */
export interface Taken {
  readonly way: "sales" | "refunds";
  /** What each tender came to, less any change: zero or more. */
  readonly tenders: ReadonlyArray<{ readonly tender: Shift.Tender; readonly amount: Money.Money }>;
  /** The tax in it. */
  readonly tax: Money.Money;
}

type Takings = Shift.Totals["takings"];

/** Takings with what one tender came to added. */
const withTender = (
  currency: Currency.CurrencyCode,
  way: Taken["way"],
  takings: Takings,
  { tender, amount }: Taken["tenders"][number],
): Fallible<Takings> => {
  const isIt = (taking: Shift.Taking) => taking.tender === tender;

  return Result.gen(function* () {
    const given = yield* inCoins(currency, amount);
    const taking = Option.getOrElse(Array.findFirst(takings, isIt), () => ({
      tender,
      sales: Money.zero(currency),
      refunds: Money.zero(currency),
    }));
    const next = { ...taking, [way]: yield* Money.add(taking[way], given) };

    return Array.some(takings, isIt)
      ? Array.map(takings, (each) => (isIt(each) ? next : each))
      : Array.append(takings, next);
  });
};

const taxOf = { sales: "salesTax", refunds: "refundedTax" } as const;

/** A shift once it took a sale or gave a refund, which has events of its own. */
export const took = (shift: Shift.Shift, { way, tenders, tax }: Taken): Fallible<Shift.Shift> =>
  Result.gen(function* () {
    const { currency, totals } = shift;
    const before: Fallible<Takings> = Result.succeed(totals.takings);
    const takings = yield* Array.reduce(tenders, before, (sofar, tender) =>
      Result.flatMap(sofar, (all) => withTender(currency, way, all, tender)),
    );
    const total = taxOf[way];
    const taxed = yield* Money.add(totals[total], yield* inCoins(currency, tax));

    return withTotals(shift, { takings, [total]: taxed });
  });

/** A shift that is over, once its drawer was counted. */
export const closed = (
  shift: Shift.Shift,
  { count, reason }: Shift.CloseInput,
  stamp: Audit.Stamp,
): Fallible<Decided<Shift.Shift>> =>
  Result.gen(function* () {
    const { currency } = shift;
    const counted = yield* inCoins(
      currency,
      Money.make(
        BigDecimal.sumAll(
          Array.map(count, ({ denomination, pieces }) =>
            BigDecimal.multiply(denomination, BigDecimal.fromBigInt(BigInt(pieces))),
          ),
        ),
        currency,
      ),
    );
    const expected = Shift.expectedCash(shift);
    const variance = yield* Money.subtract(counted, expected);
    // It says nothing of how much: who may not read the shift counts again without a hint.
    if (!Money.isZero(variance) && reason === undefined) {
      return yield* Result.fail(
        violation("unexplained-variance", "The count is not what was expected: say why", {
          shiftId: shift.id,
        }),
      );
    }
    const closing = { ...stamp, count, counted, expected, variance };
    const next = new Shift.Shift({
      ...fieldsOf(shift),
      status: "closed",
      closing: Option.some({ ...closing, reason: Option.fromUndefinedOr(reason) }),
    });

    return {
      next,
      events: [
        happened(ShiftEvent.Closed, {
          ...ShiftEvent.payloadOf(next),
          float: next.float,
          totals: next.totals,
          counted,
          expected,
          variance,
        }),
      ],
    };
  });
