/**
 * What stock is worth, as it comes and goes: pure decisions over the layers
 * of one variant. Every value is rounded as it is worked out and the last of
 * a layer takes all that is left of it, so entries add up to what stock is
 * worth, to the cent.
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import * as Decimal from "../../Decimal.js";
import * as Rounding from "../../Rounding.js";
import type * as Settings from "../Settings.js";
import type * as StockCost from "../StockCost.js";
import { violation } from "./service.js";

/** What of a variant's stock cost its movements change. */
export type State = Pick<StockCost.StockCost, "method" | "layers" | "owed" | "standard" | "last">;

/** Rounds a value to the currency's minor units. */
export type Round = (value: BigDecimal.BigDecimal) => BigDecimal.BigDecimal;

/** The digits kept of what one of something costs, worked out from what all of it does. */
export const unitCostRounding = /* @__PURE__ */ new Rounding.RoundingPolicy({
  mode: "half-even",
  scale: 8,
});

type Outcome<A> = Result.Result<A, BizError.BusinessRuleViolation>;

/** What a variant is worth before anything of it moved. */
export const nothing = (method: Settings.Method): State => ({
  method,
  layers: [],
  owed: { quantity: Decimal.zero, value: Decimal.zero },
  standard: Option.none(),
  last: Option.none(),
});

/** The part of a value that a part of its quantity has; all of it for all of that. */
const share = (
  value: BigDecimal.BigDecimal,
  part: BigDecimal.BigDecimal,
  whole: BigDecimal.BigDecimal,
  round: Round,
): BigDecimal.BigDecimal =>
  BigDecimal.equals(part, whole)
    ? value
    : Option.match(BigDecimal.divide(BigDecimal.multiply(value, part), whole), {
        onNone: () => Decimal.zero,
        onSome: round,
      });

const standardOf = ({ standard }: State): Outcome<BigDecimal.BigDecimal> =>
  Result.fromOption(standard, () =>
    violation("standard-cost-unset", "It is valued at a standard cost, and has none"),
  );

const totalOf = (
  layers: ReadonlyArray<StockCost.Layer>,
  field: "quantity" | "value" | "received",
): BigDecimal.BigDecimal => BigDecimal.sumAll(Array.map(layers, (each) => each[field]));

/** Several layers as one. */
const merged = (layers: ReadonlyArray<StockCost.Layer>): ReadonlyArray<StockCost.Layer> =>
  Array.match(layers, {
    onEmpty: () => [],
    onNonEmpty: (all) =>
      all.length === 1
        ? all
        : [
            {
              moveId: Option.none(),
              receivedAt: Array.lastNonEmpty(all).receivedAt,
              received: totalOf(all, "quantity"),
              quantity: totalOf(all, "quantity"),
              value: totalOf(all, "value"),
            },
          ],
  });

/** What one of it is worth, as things are: what `standard` says, or what the last of it cost. */
export const currentCost = (state: State): Option.Option<BigDecimal.BigDecimal> => {
  if (state.method === "standard") return state.standard;
  const quantity = totalOf(state.layers, "quantity");
  return state.method === "average" && !BigDecimal.isZero(quantity)
    ? Decimal.divide(totalOf(state.layers, "value"), quantity, unitCostRounding)
    : state.last;
};

/** Something that comes in. */
export interface Arrival extends Pick<StockCost.Layer, "moveId" | "receivedAt" | "quantity"> {
  /** What one of it cost; what it is worth as things are when not known. */
  readonly unitCost: Option.Option<BigDecimal.BigDecimal>;
  /** What all of it cost, where that is what is known. */
  readonly paid?: BigDecimal.BigDecimal;
}

/** What something that came in did. */
export interface Received {
  readonly state: State;
  /** What it added to what stock is worth. */
  readonly value: BigDecimal.BigDecimal;
  /** What was paid beyond that. */
  readonly variance: BigDecimal.BigDecimal;
  /** What stock that had left already changes what stock is worth by, now that its cost is known. */
  readonly trueUp: BigDecimal.BigDecimal;
}

/** Layers with another among them, after those that came in no later than it. */
const placed = (
  layers: ReadonlyArray<StockCost.Layer>,
  layer: StockCost.Layer,
): ReadonlyArray<StockCost.Layer> => {
  const [earlier, later] = Array.span(layers, ({ receivedAt }) =>
    DateTime.isLessThanOrEqualTo(receivedAt, layer.receivedAt),
  );
  return [...earlier, layer, ...later];
};

/** Takes something in. */
export const receive = (state: State, arrival: Arrival, round: Round): Outcome<Received> =>
  Result.gen(function* () {
    const { moveId, receivedAt, quantity } = arrival;
    const { owed } = state;
    const cost = yield* Result.fromOption(
      Option.orElse(arrival.unitCost, () => currentCost(state)),
      () => violation("cost-unknown", "Nothing says what it cost, and none has come in before"),
    );
    const paid = arrival.paid ?? round(BigDecimal.multiply(quantity, cost));
    const value =
      state.method === "standard"
        ? round(BigDecimal.multiply(quantity, yield* standardOf(state)))
        : paid;

    // The first of what comes in is what had left already.
    const covered = BigDecimal.min(owed.quantity, quantity);
    const provisional = BigDecimal.isZero(covered)
      ? Decimal.zero
      : share(owed.value, covered, owed.quantity, round);
    const actual = share(value, covered, quantity, round);
    const left = BigDecimal.subtract(quantity, covered);
    const layers = BigDecimal.isZero(left)
      ? state.layers
      : placed(state.layers, {
          moveId,
          receivedAt,
          received: quantity,
          quantity: left,
          value: BigDecimal.subtract(value, actual),
        });
    return {
      state: {
        ...state,
        layers: state.method === "fifo" ? layers : merged(layers),
        owed: {
          quantity: BigDecimal.subtract(owed.quantity, covered),
          value: BigDecimal.subtract(owed.value, provisional),
        },
        last: Option.some(cost),
      },
      value,
      variance: BigDecimal.subtract(paid, value),
      trueUp: BigDecimal.subtract(provisional, actual),
    };
  });

/** Something that was there from the start. */
export interface Opening extends Pick<Arrival, "moveId" | "receivedAt" | "quantity"> {
  /** What all of it is worth. */
  readonly value: BigDecimal.BigDecimal;
}

/** Takes in something that was there from the start, at what it is worth, whatever the method. */
export const open = (state: State, opening: Opening, round: Round): Outcome<Received> =>
  Result.gen(function* () {
    const { quantity, value } = opening;
    const each = Decimal.divide(value, quantity, unitCostRounding);
    const standard = Option.orElse(state.standard, () => each);
    const isOther =
      state.method === "standard" &&
      !Option.exists(standard, (cost) =>
        BigDecimal.equals(round(BigDecimal.multiply(quantity, cost)), value),
      );
    if (isOther) {
      return yield* Result.fail(
        violation("other-standard-cost", "Its standard cost says that it is worth something else"),
      );
    }
    const from = state.method === "standard" ? { ...state, standard } : state;
    return yield* receive(from, { ...opening, unitCost: each, paid: value }, round);
  });

/** What something that went out did. */
export interface Issued {
  readonly state: State;
  /** What it took from what stock is worth. */
  readonly value: BigDecimal.BigDecimal;
  /** Whether some of it had not come in, so that its cost may turn out otherwise. */
  readonly isProvisional: boolean;
}

/** Takes from the oldest layers on. */
const consume = (
  layers: ReadonlyArray<StockCost.Layer>,
  wanted: BigDecimal.BigDecimal,
  round: Round,
) =>
  Array.reduce(
    layers,
    {
      layers: Array.empty<StockCost.Layer>(),
      value: Decimal.zero,
      missing: wanted,
    },
    (taken, layer) => {
      const part = BigDecimal.min(layer.quantity, taken.missing);
      if (BigDecimal.isZero(part)) return { ...taken, layers: [...taken.layers, layer] };
      const value = share(layer.value, part, layer.quantity, round);
      const quantity = BigDecimal.subtract(layer.quantity, part);
      return {
        layers: BigDecimal.isZero(quantity)
          ? taken.layers
          : [
              ...taken.layers,
              { ...layer, quantity, value: BigDecimal.subtract(layer.value, value) },
            ],
        value: BigDecimal.sum(taken.value, value),
        missing: BigDecimal.subtract(taken.missing, part),
      };
    },
  );

/** Lets something go. */
export const issue = (
  state: State,
  quantity: BigDecimal.BigDecimal,
  round: Round,
): Outcome<Issued> =>
  Result.gen(function* () {
    const { layers, value, missing } = consume(state.layers, quantity, round);
    if (BigDecimal.isZero(missing)) {
      return { state: { ...state, layers }, value, isProvisional: false };
    }
    const cost = yield* Result.fromOption(currentCost(state), () =>
      violation("cost-unknown", "None of it has come in, so nothing says what it is worth"),
    );

    const owed = round(BigDecimal.multiply(missing, cost));
    return {
      state: {
        ...state,
        layers,
        owed: {
          quantity: BigDecimal.sum(state.owed.quantity, missing),
          value: BigDecimal.sum(state.owed.value, owed),
        },
      },
      value: BigDecimal.sum(value, owed),
      isProvisional: true,
    };
  });

/** What a change of how stock is valued did. */
export interface Revalued {
  readonly state: State;
  /** What it added to what stock is worth. */
  readonly change: BigDecimal.BigDecimal;
}

/** Values all there is at a standard cost, what is owed too. */
const atStandard = (state: State, standard: BigDecimal.BigDecimal, round: Round): Revalued => {
  const worth = (quantity: BigDecimal.BigDecimal) => round(BigDecimal.multiply(quantity, standard));
  const layers = Array.map(merged(state.layers), (layer) => ({
    ...layer,
    value: worth(layer.quantity),
  }));
  const owed = { quantity: state.owed.quantity, value: worth(state.owed.quantity) };
  return {
    state: { ...state, layers, owed, standard: Option.some(standard) },
    change: BigDecimal.subtract(
      BigDecimal.subtract(totalOf(layers, "value"), totalOf(state.layers, "value")),
      BigDecimal.subtract(owed.value, state.owed.value),
    ),
  };
};

/** Sets what one is to cost. Only stock that is valued so is worth another amount for it. */
export const setStandard = (
  state: State,
  standard: BigDecimal.BigDecimal,
  round: Round,
): Revalued =>
  state.method === "standard"
    ? atStandard(state, standard, round)
    : { state: { ...state, standard: Option.some(standard) }, change: Decimal.zero };

/**
 * Values stock by another method. Between `fifo` and `average` it stays worth
 * what it was: its layers become one, or the one there is becomes the first.
 * Under `standard` it is worth what its standard cost says.
 */
export const revalue = (state: State, method: Settings.Method, round: Round): Outcome<Revalued> => {
  if (method === state.method) return Result.succeed({ state, change: Decimal.zero });
  return method === "standard"
    ? Result.map(standardOf(state), (standard) => atStandard({ ...state, method }, standard, round))
    : Result.succeed({
        state: { ...state, method, layers: merged(state.layers) },
        change: Decimal.zero,
      });
};

/** What a landed cost did. */
export interface Landed {
  readonly state: State;
  /** What it added to what stock is worth. */
  readonly value: BigDecimal.BigDecimal;
  /** What of it is an expense, as the goods it was for are gone. */
  readonly variance: BigDecimal.BigDecimal;
}

/**
 * Adds a cost of getting goods here to what is left of them. What is of goods
 * that have gone is an expense, and so is all of it at a standard cost.
 */
export const land = (
  state: State,
  arrival: Pick<StockCost.Layer, "quantity" | "moveId">,
  cost: BigDecimal.BigDecimal,
  round: Round,
): Landed => {
  const isOf = (layer: StockCost.Layer) =>
    state.method === "average" ||
    (Option.isSome(layer.moveId) &&
      Option.isSome(arrival.moveId) &&
      layer.moveId.value === arrival.moveId.value);
  const layer = state.method === "standard" ? Option.none() : Array.findFirst(state.layers, isOf);
  if (Option.isNone(layer)) return { state, value: Decimal.zero, variance: cost };
  const left = BigDecimal.min(layer.value.quantity, arrival.quantity);
  const value = share(cost, left, arrival.quantity, round);
  return {
    state: {
      ...state,
      layers: Array.map(state.layers, (each) =>
        each === layer.value ? { ...each, value: BigDecimal.sum(each.value, value) } : each,
      ),
    },
    value,
    variance: BigDecimal.subtract(cost, value),
  };
};
