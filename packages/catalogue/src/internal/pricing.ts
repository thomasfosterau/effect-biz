/**
 * The pricing engine: a pure computation over what `../Pricing.ts` has read.
 * A price is kept exact, over a divisor, until it becomes a line's unit price.
 */
import type { BusinessRuleViolation } from "@thomasfosterau/effect-biz/BizError";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import type * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Audience from "../Audience.js";
import * as Category from "../Category.js";
import * as DiscountRule from "../DiscountRule.js";
import type * as Kit from "../Kit.js";
import type * as PriceList from "../PriceList.js";
import * as PriceListItem from "../PriceListItem.js";
import type * as Product from "../Product.js";
import type * as Quote from "../Quote.js";
import * as Unit from "../Unit.js";
import * as Validity from "../Validity.js";
import { partsOf, productIn, scaled } from "./kits.js";
import { violation } from "./products.js";
import type { ByVariant } from "./reads.js";

/** How prices are rounded. */
export interface Digits {
  /** How every price is rounded. */
  readonly mode: Rounding.RoundingMode;
  /** The fraction digits of a unit price, when its currency has fewer. */
  readonly unitPrice: number;
}

/** Everything a quote is worked out from. */
export interface Book {
  readonly request: Quote.Request;
  readonly buyer: Audience.Buyer;
  readonly units: Unit.Units;
  readonly tree: Category.Tree;
  readonly products: ByVariant;
  readonly lists: ReadonlyArray<PriceList.PriceList>;
  readonly items: ReadonlyArray<PriceListItem.PriceListItem>;
  readonly rules: ReadonlyArray<DiscountRule.DiscountRule>;
  /** What one of a variant's base unit costs, by currency. */
  readonly costs: HashMap.HashMap<
    Currency.CurrencyCode,
    HashMap.HashMap<Product.VariantId, Money.Money>
  >;
  /** The rates into the currency asked for, by the currency they are from. */
  readonly rates: HashMap.HashMap<Currency.CurrencyCode, ExchangeRate.ExchangeRate>;
  readonly digits: Digits;
}

type Refusable<A> = Result.Result<A, BusinessRuleViolation>;

/** A price as an exact quotient. */
interface Exact {
  readonly amount: BigDecimal.BigDecimal;
  readonly over: BigDecimal.BigDecimal;
}

/** A price found on a list. */
interface Found {
  readonly price: Exact;
  readonly itemId: PriceListItem.PriceListItemId;
  readonly steps: ReadonlyArray<Quote.Step>;
}

/** One of the quantity's unit, priced. */
interface Priced {
  readonly unitPrice: Money.Money;
  readonly isTaxInclusive: boolean;
  readonly listId: Option.Option<PriceList.PriceListId>;
  readonly itemId: Option.Option<PriceListItem.PriceListItemId>;
  readonly steps: ReadonlyArray<Quote.Step>;
}

/** What is being priced: a variant, its product and how much of it. */
interface Subject {
  readonly variantId: Product.VariantId;
  readonly product: Product.Product;
  readonly quantity: Quantity.Quantity;
}

const step = (kind: Quote.Step["kind"], text: string, id?: string): Quote.Step => ({
  kind,
  id: Option.fromUndefinedOr(id),
  text,
});

const shown = ({ amount, currency }: Money.Money) => `${BigDecimal.format(amount)} ${currency}`;

const percent = ({ value }: Percentage.Percentage) => `${BigDecimal.format(value)}%`;

const times = ({ amount, over }: Exact, factor: BigDecimal.BigDecimal): Exact => ({
  amount: BigDecimal.multiply(amount, factor),
  over,
});

/** What is left of a price when a percentage of it comes off. */
const less = (percentage: Percentage.Percentage) =>
  BigDecimal.subtract(Decimal.one, Percentage.toFactor(percentage));

const more = (percentage: Percentage.Percentage) =>
  BigDecimal.sum(Decimal.one, Percentage.toFactor(percentage));

const unitPricePolicy = ({ request: { currency }, digits }: Book) =>
  new Rounding.RoundingPolicy({
    mode: digits.mode,
    scale: Math.max(digits.unitPrice, Currency.minorUnits(currency)),
  });

const amountPolicy = ({ request: { currency }, digits }: Book) =>
  new Rounding.RoundingPolicy({ mode: digits.mode, scale: Currency.minorUnits(currency) });

/** Whether `quantity` is at least `least`, which is in a unit so many (`ratio`) of make one of the quantity's. */
const reaches = (
  { amount }: Quantity.Quantity,
  { numerator, denominator }: Unit.Ratio,
  least: BigDecimal.BigDecimal,
) =>
  BigDecimal.isGreaterThanOrEqualTo(
    BigDecimal.multiply(amount, numerator),
    BigDecimal.multiply(least, denominator),
  );

/** What an item may name to price something, the most particular first. */
const targetsOf = (
  { tree }: Pick<Book, "tree">,
  { variantId, product }: Pick<Subject, "variantId" | "product">,
): ReadonlyArray<string> => [
  variantId,
  product.id,
  ...Arr.flatMap(Option.toArray(product.categoryId), (id) => Category.pathOf(tree, id)),
];

/** Every id an item may name to price one of these products. */
export const everyTarget = (tree: Category.Tree, products: ByVariant): ReadonlyArray<string> =>
  Arr.dedupe(
    Arr.flatMap(Arr.fromIterable(HashMap.entries(products)), ([variantId, product]) =>
      targetsOf({ tree }, { variantId, product }),
    ),
  );

/** The price lists that hold for a request, those looked at first at the head. */
export const listsFor = ({
  request,
  buyer,
  lists,
}: Pick<Book, "request" | "buyer" | "lists">): ReadonlyArray<{
  readonly list: PriceList.PriceList;
  readonly standing: Audience.Standing;
}> => {
  const holding = Arr.getSomes(
    Arr.map(lists, (list) =>
      Validity.isWithin(list.validity, request.on) &&
      list.isTaxInclusive === (request.isTaxInclusive ?? list.isTaxInclusive)
        ? Option.map(Audience.standingOf(list.audience, buyer), (standing) => ({ list, standing }))
        : Option.none(),
    ),
  );
  return Arr.sortBy(
    O.mapInput(
      O.flip(O.Boolean),
      ({ list }: (typeof holding)[number]) => list.currency === request.currency,
    ),
    O.mapInput(Audience.Precedence, ({ standing }) => standing),
    O.mapInput(O.Number, ({ list }) => list.priority),
    O.mapInput(O.String, ({ list }) => list.id),
  )(holding);
};

/** A list and those it is based on, as far as they are among those given. */
export const withBases = (
  lists: ReadonlyArray<PriceList.PriceList>,
  { id, base }: Pick<PriceList.PriceList, "id" | "base">,
  seen: ReadonlyArray<PriceList.PriceListId> = [],
): ReadonlyArray<PriceList.PriceListId> => {
  if (Arr.contains(seen, id)) return seen;
  const path = [...seen, id];
  return Option.match(
    Option.flatMap(base, ({ priceListId }) =>
      Arr.findFirst(lists, (list) => list.id === priceListId),
    ),
    { onNone: () => path, onSome: (next) => withBases(lists, next, path) },
  );
};

/** The items of a list that name something, the most particular first, those in the quantity's own unit before others. */
const itemsFor = (book: Book, subject: Subject, listId: PriceList.PriceListId) => {
  const targets = targetsOf(book, subject);
  const naming = Arr.filter(
    book.items,
    ({ priceListId, targetId }) => priceListId === listId && targets.includes(targetId),
  );
  return Arr.sortBy(
    O.mapInput(O.Number, ({ targetId }: PriceListItem.PriceListItem) => targets.indexOf(targetId)),
    O.mapInput(O.flip(O.Boolean), ({ unit }) => unit === subject.quantity.unit),
    O.mapInput(O.String, ({ id }) => id),
  )(naming);
};

const none: ReadonlyArray<Quote.Step> = [];

/** A list's price for something: its own, else that of the list it is based on, adjusted. */
const priceOn = (
  book: Book,
  subject: Subject,
  list: PriceList.PriceList,
  path: ReadonlyArray<PriceList.PriceListId> = [],
): Option.Option<Found> => {
  const { product, quantity, variantId } = subject;
  const base = Option.flatMap(list.base, ({ priceListId, adjustment }) =>
    priceListId === list.id || Arr.contains(path, priceListId)
      ? Option.none()
      : Option.flatMap(
          Arr.findFirst(
            book.lists,
            ({ id, validity }) =>
              id === priceListId && Validity.isWithin(validity, book.request.on),
          ),
          (found) =>
            Option.map(priceOn(book, subject, found, [...path, list.id]), (priced) => ({
              ...priced,
              adjustment,
            })),
        ),
  );
  const fromItem = (item: PriceListItem.PriceListItem): Option.Option<Found> =>
    Option.gen(function* () {
      const ratio = yield* Unit.ratio(book.units, quantity.unit, item.unit, product);
      const { from, pricing } = yield* PriceListItem.priceFor(item.breaks, (least) =>
        reaches(quantity, ratio, least),
      );
      const when = BigDecimal.isZero(from)
        ? ""
        : `, for ${BigDecimal.format(from)} ${item.unit} or more`;
      const { price, steps, text } = yield* Match.valueTags(pricing, {
        Fixed: ({ price: fixed }) =>
          Option.some({
            price: {
              amount: BigDecimal.multiply(fixed.amount, ratio.numerator),
              over: ratio.denominator,
            },
            steps: none,
            text: `${shown(fixed)} a ${item.unit}`,
          }),
        CostPlus: ({ markup }) =>
          Option.zipWith(
            Option.flatMap(HashMap.get(book.costs, list.currency), (known) =>
              HashMap.get(known, variantId),
            ),
            Unit.ratio(book.units, quantity.unit, product.baseUnit, product),
            (cost, based) => ({
              price: times(
                { amount: cost.amount, over: based.denominator },
                BigDecimal.multiply(based.numerator, more(markup)),
              ),
              steps: none,
              text: `a cost of ${shown(cost)} a ${product.baseUnit} plus ${percent(markup)}`,
            }),
          ),
        OffBase: ({ discount }) =>
          Option.map(base, (found) => ({
            price: times(found.price, less(discount)),
            steps: found.steps,
            text: `${percent(discount)} off that`,
          })),
      });
      return {
        price,
        itemId: item.id,
        steps: [...steps, step("item", `${list.name}: ${text}${when}`, item.id)],
      };
    });
  return Option.orElse(Arr.findFirst(itemsFor(book, subject, list.id), fromItem), () =>
    Option.map(base, ({ price, itemId, steps, adjustment }) => ({
      price: times(price, more(adjustment)),
      itemId,
      steps: [
        ...steps,
        step(
          "base",
          BigDecimal.isNegative(adjustment.value)
            ? `${list.name}: ${percent(new Percentage.Percentage({ value: BigDecimal.negate(adjustment.value) }))} less than that`
            : `${list.name}: ${percent(adjustment)} more than that`,
          list.id,
        ),
      ],
    })),
  );
};

const reasonOf = ({ buyer }: Book, { by, isForChannel }: Audience.Standing) => {
  const who = {
    customer: "this customer",
    group: `customers in the group ${Option.getOrElse(buyer.group, () => "")}`,
    everyone: "everyone",
  }[by];
  const where = Option.filter(buyer.channel, () => isForChannel);
  return `${who}${Option.match(where, { onNone: () => "", onSome: (channel) => ` on the channel ${channel}` })}`;
};

const rounded = (book: Book, { amount, over }: Exact) =>
  Money.make(
    // Nothing a price is divided by is ever zero.
    Option.getOrElse(Decimal.divide(amount, over, unitPricePolicy(book)), () => Decimal.zero),
    book.request.currency,
  );

/** The price of something on the first list that has one, in the currency asked for. */
const listed = (book: Book, subject: Subject): Refusable<Priced> => {
  const { currency } = book.request;
  const found = Arr.findFirst(listsFor(book), ({ list, standing }) =>
    Option.gen(function* () {
      const rate =
        list.currency === currency
          ? Option.none()
          : Option.some(yield* HashMap.get(book.rates, list.currency));
      const { price, itemId, steps } = yield* priceOn(book, subject, list);
      const unitPrice = rounded(
        book,
        Option.match(rate, {
          onNone: () => price,
          onSome: ({ rate: { value } }) => times(price, value),
        }),
      );
      return {
        unitPrice,
        isTaxInclusive: list.isTaxInclusive,
        listId: Option.some(list.id),
        itemId: Option.some(itemId),
        steps: [
          step("list", `${list.name} is for ${reasonOf(book, standing)}`, list.id),
          ...steps,
          ...Arr.map(Option.toArray(rate), ({ from, rate: { value }, on, source }) =>
            step(
              "exchange-rate",
              `1 ${from} is ${BigDecimal.format(value)} ${currency}, by ${source} on ${on}`,
            ),
          ),
        ],
      };
    }),
  );
  return Result.fromOption(found, () =>
    violation("no-price", `No price list has a price for ${subject.product.name} in ${currency}`, {
      variantId: subject.variantId,
      currency,
    }),
  );
};

/** The violation for prices with tax and without it in one quote. */
const mixedTax = () =>
  violation("mixed-tax", "Some of these prices include tax and some do not: ask for one or other");

/** What a component adds to one kit's price. */
interface ComponentPrice extends Pick<Priced, "isTaxInclusive" | "steps"> {
  readonly amount: BigDecimal.BigDecimal;
}

/** Fine enough to compare a quantity by. */
const fine = new Rounding.RoundingPolicy({ mode: "half-even", scale: 12 });

/** What one of a quantity's unit costs: by the price lists, or for some kits by their components. */
const priceOf = (
  book: Book,
  variantId: Product.VariantId,
  quantity: Quantity.Quantity,
  selections: ReadonlyArray<Kit.Selection>,
  path: ReadonlyArray<Product.ProductId> = [],
): Refusable<Priced> =>
  Result.gen(function* () {
    const product = yield* productIn(book.products, variantId);
    const { numerator, denominator } = yield* Result.fromOption(
      Unit.ratio(book.units, quantity.unit, product.baseUnit, product),
      () => Unit.undefinedConversion(quantity.unit, product.baseUnit),
    );
    const kit = Option.flatMap(product.kit, ({ components, pricing }) =>
      Match.valueTags(pricing, {
        Listed: () => Option.none(),
        Components: ({ discount: off }) => Option.some({ components, discount: off }),
      }),
    );
    if (Option.isNone(kit)) return yield* listed(book, { variantId, product, quantity });
    if (Arr.contains(path, product.id)) {
      return yield* Result.fail(violation("kit-cycle", "A kit is a component of itself"));
    }
    const { discount } = kit.value;
    const parts = yield* partsOf(kit.value, selections);
    const priced: ReadonlyArray<ComponentPrice> = yield* Result.all(
      Arr.map(parts, ({ componentId, choice }) =>
        Result.gen(function* () {
          // A component is priced by the quantity of all the kits together.
          const kits = Option.getOrElse(
            Decimal.divide(BigDecimal.multiply(quantity.amount, numerator), denominator, fine),
            () => quantity.amount,
          );
          const { unitPrice, isTaxInclusive, steps } = yield* priceOf(
            book,
            choice.variantId,
            scaled(choice.quantity, kits),
            selections,
            [...path, product.id],
          );
          const { name } = yield* productIn(book.products, choice.variantId);
          return {
            amount: BigDecimal.multiply(unitPrice.amount, choice.quantity.amount),
            isTaxInclusive,
            steps: [
              ...steps,
              step(
                "component",
                `${BigDecimal.format(choice.quantity.amount)} ${choice.quantity.unit} of ${name} at ${shown(unitPrice)}`,
                componentId,
              ),
            ],
          };
        }),
      ),
    );
    if (!Arr.isReadonlyArrayNonEmpty(priced)) {
      return yield* Result.fail(
        violation("no-price", `${product.name} has no component to price it by`, { variantId }),
      );
    }
    const { isTaxInclusive } = priced[0];
    if (Arr.some(priced, (each) => each.isTaxInclusive !== isTaxInclusive)) {
      return yield* Result.fail(mixedTax());
    }
    const all = BigDecimal.sumAll(Arr.map(priced, ({ amount }) => amount));
    return {
      unitPrice: rounded(book, {
        amount: Arr.reduce([numerator, less(discount)], all, BigDecimal.multiply),
        over: denominator,
      }),
      isTaxInclusive,
      listId: Option.none(),
      itemId: Option.none(),
      steps: [
        ...Arr.flatten(Arr.map(priced, ({ steps }) => steps)),
        step(
          "kit",
          `${product.name}: its components${BigDecimal.isZero(discount.value) ? "" : `, less ${percent(discount)}`}`,
          product.id,
        ),
      ],
    };
  });

/** The rules of a level that hold for a request, those taken off first at the head. */
const rulesFor = (
  { request, buyer, rules }: Book,
  level: DiscountRule.Level,
): ReadonlyArray<DiscountRule.DiscountRule> =>
  Arr.sortBy(
    O.mapInput(O.Number, ({ priority }: DiscountRule.DiscountRule) => priority),
    O.mapInput(O.String, ({ id }: DiscountRule.DiscountRule) => id),
  )(
    Arr.filter(
      rules,
      (rule) =>
        rule.level === level &&
        Validity.isWithin(rule.validity, request.on) &&
        Option.isSome(Audience.standingOf(rule.audience, buyer)) &&
        Arr.every(DiscountRule.currenciesOf(rule), (currency) => currency === request.currency),
    ),
  );

/** Whether a rule is for something. */
const isFor = (
  { targets: { variantIds = [], productIds = [], categoryIds = [] } }: DiscountRule.DiscountRule,
  targets: ReadonlyArray<string>,
) => {
  const named: ReadonlyArray<string> = [...variantIds, ...productIds, ...categoryIds];
  return Arr.isReadonlyArrayEmpty(named) || Arr.some(named, (id) => targets.includes(id));
};

const effectText = (effect: DiscountRule.Effect): string =>
  Match.valueTags(effect, {
    Percentage: ({ percentage }) => `${percent(percentage)} off`,
    Amount: ({ amount }) => `${shown(amount)} off`,
    BuyGet: ({ buy, get, discount }) =>
      `buy ${BigDecimal.format(buy)}, get ${BigDecimal.format(get)} at ${percent(discount)} off`,
  });

/** What a rule takes off so much, before its cap, as an exact quotient; `bought` is how much there is in the base unit. */
const offOf = (effect: DiscountRule.Effect, left: BigDecimal.BigDecimal, bought: Exact): Exact =>
  Match.valueTags(effect, {
    Percentage: ({ percentage }) => ({
      amount: BigDecimal.multiply(left, Percentage.toFactor(percentage)),
      over: Decimal.one,
    }),
    Amount: ({ amount }) => ({ amount: amount.amount, over: Decimal.one }),
    BuyGet: ({ buy, get, discount }) => {
      const sets = Option.getOrElse(
        Decimal.divide(
          bought.amount,
          BigDecimal.multiply(bought.over, BigDecimal.sum(buy, get)),
          new Rounding.RoundingPolicy({ mode: "floor", scale: 0 }),
        ),
        () => Decimal.zero,
      );
      return {
        amount: Arr.reduce(
          [sets, get, bought.over, Percentage.toFactor(discount)],
          left,
          BigDecimal.multiply,
        ),
        over: bought.amount,
      };
    },
  });

/** One thing rules come off in turn, and what has so far. */
interface Taken {
  readonly left: BigDecimal.BigDecimal;
  readonly applied: ReadonlyArray<{
    readonly rule: DiscountRule.DiscountRule;
    readonly discount: Quote.Discount;
    readonly step: Quote.Step;
  }>;
}

/**
 * What one rule takes off what is left, rounded, capped and never more than
 * there is; `None` when it takes nothing, or may not come after those that
 * have.
 */
const take = (
  book: Book,
  rule: DiscountRule.DiscountRule,
  left: BigDecimal.BigDecimal,
  bought: Exact,
  before: ReadonlyArray<{ readonly rule: DiscountRule.DiscountRule }>,
): Option.Option<Taken["applied"][number]> => {
  const isAlone = Arr.isReadonlyArrayEmpty(before);
  if (!isAlone && !(rule.isStackable && Arr.every(before, (each) => each.rule.isStackable))) {
    return Option.none();
  }
  const { amount, over } = offOf(rule.effect, left, bought);
  const asked = Option.getOrElse(
    Decimal.divide(amount, over, amountPolicy(book)),
    () => Decimal.zero,
  );
  const capped = Option.filter(rule.cap, (cap) => BigDecimal.isLessThan(cap.amount, asked));
  const off = Money.make(
    BigDecimal.min(
      left,
      Option.match(capped, { onNone: () => asked, onSome: (cap) => cap.amount }),
    ),
    book.request.currency,
  );
  return Money.isZero(off)
    ? Option.none()
    : Option.some({
        rule,
        discount: { discountRuleId: rule.id, name: rule.name, amount: off },
        step: step(
          "discount",
          `${rule.name}: ${effectText(rule.effect)}${Option.isSome(capped) ? `, but no more than ${shown(capped.value)}` : ""}, which is ${shown(off)}`,
          rule.id,
        ),
      });
};

/** Whether enough is spent for a rule. */
const isSpent = ({ minimumAmount }: DiscountRule.DiscountRule, amount: BigDecimal.BigDecimal) =>
  Option.match(minimumAmount, {
    onNone: () => true,
    onSome: (least) => BigDecimal.isGreaterThanOrEqualTo(amount, least.amount),
  });

/** A line before the order's discounts. */
interface Drafted {
  readonly line: Omit<Quote.PricedLine, "orderDiscount" | "total">;
  readonly isTaxInclusive: boolean;
  readonly targets: ReadonlyArray<string>;
  readonly net: BigDecimal.BigDecimal;
}

const nothingBought: Exact = { amount: Decimal.one, over: Decimal.one };

const lineOf = (
  book: Book,
  rules: ReadonlyArray<DiscountRule.DiscountRule>,
  { variantId, quantity, selections = [] }: Quote.LineRequest,
): Refusable<Drafted> =>
  Result.gen(function* () {
    const product = yield* productIn(book.products, variantId);
    const isRetired = Arr.some(product.variants, (each) => each.id === variantId && each.isRetired);
    if (product.status !== "active" || !product.isSellable || isRetired) {
      return yield* Result.fail(
        violation("not-sellable", `${product.name} is not to be sold`, { variantId }),
      );
    }
    const priced = yield* priceOf(book, variantId, quantity, selections);
    const { numerator, denominator } = yield* Result.fromOption(
      Unit.ratio(book.units, quantity.unit, product.baseUnit, product),
      () => Unit.undefinedConversion(quantity.unit, product.baseUnit),
    );
    const gross = Money.round(
      Money.multiply(priced.unitPrice, quantity.amount),
      amountPolicy(book),
    );
    const targets = targetsOf(book, { variantId, product });
    const bought = { amount: BigDecimal.multiply(quantity.amount, numerator), over: denominator };
    const holding = Arr.filter(
      rules,
      (rule) =>
        isFor(rule, targets) &&
        isSpent(rule, gross.amount) &&
        Option.match(rule.minimumQuantity, {
          onNone: () => true,
          onSome: (least) => reaches(quantity, { numerator, denominator }, least),
        }),
    );
    const start: Taken = { left: gross.amount, applied: [] };
    const { left, applied } = Arr.reduce(holding, start, (taken, rule) =>
      Option.match(take(book, rule, taken.left, bought, taken.applied), {
        onNone: () => taken,
        onSome: (one) => ({
          left: BigDecimal.subtract(taken.left, one.discount.amount.amount),
          applied: [...taken.applied, one],
        }),
      }),
    );
    return {
      line: {
        variantId,
        productId: product.id,
        quantity,
        unitPrice: priced.unitPrice,
        gross,
        discounts: Arr.map(applied, ({ discount }) => discount),
        taxCategory: product.taxCategory,
        priceListId: priced.listId,
        priceListItemId: priced.itemId,
        steps: [...priced.steps, ...Arr.map(applied, (each) => each.step)],
      },
      isTaxInclusive: priced.isTaxInclusive,
      targets,
      net: left,
    };
  });

/** What an order's rules take off its lines, each rule's amount shared out by what the lines it is for come to. */
const shareOut = (book: Book, drafted: ReadonlyArray<Drafted>) => {
  const start: Omit<Taken, "left"> & { readonly nets: ReadonlyArray<BigDecimal.BigDecimal> } = {
    nets: Arr.map(drafted, ({ net }) => net),
    applied: [],
  };
  return Arr.reduce(rulesFor(book, "order"), start, (taken, rule) => {
    const weigh = (nets: ReadonlyArray<BigDecimal.BigDecimal>) =>
      Arr.zipWith(drafted, nets, ({ targets }, net) => (isFor(rule, targets) ? net : Decimal.zero));
    const weights = weigh(taken.nets);
    return Option.getOrElse(
      Option.gen(function* () {
        const spent = BigDecimal.sumAll(weigh(start.nets));
        if (!isSpent(rule, spent) || !Arr.isReadonlyArrayNonEmpty(weights)) {
          return yield* Option.none();
        }
        const left = BigDecimal.sumAll(weights);
        const one = yield* take(book, rule, left, nothingBought, taken.applied);
        const shares = yield* Result.getSuccess(
          Money.allocate(one.discount.amount, weights, amountPolicy(book)),
        );
        return {
          nets: Arr.zipWith(taken.nets, shares, (net, { amount }) =>
            BigDecimal.subtract(net, amount),
          ),
          applied: [...taken.applied, one],
        };
      }),
      () => taken,
    );
  });
};

/** Prices everything asked for. */
export const quoteOf = (book: Book): Refusable<Quote.Quote> =>
  Result.gen(function* () {
    const { currency, lines } = book.request;
    const money = (amount: BigDecimal.BigDecimal) => Money.make(amount, currency);
    const rules = rulesFor(book, "line");
    const drafted = yield* Result.all(Arr.map(lines, (line) => lineOf(book, rules, line)));
    const isTaxInclusive = Arr.some(drafted, (each) => each.isTaxInclusive);
    if (isTaxInclusive && Arr.some(drafted, (each) => !each.isTaxInclusive)) {
      return yield* Result.fail(mixedTax());
    }
    const { nets, applied } = shareOut(book, drafted);
    return {
      currency,
      isTaxInclusive,
      lines: Arr.zipWith(drafted, nets, ({ line, net }, total) => ({
        ...line,
        orderDiscount: money(BigDecimal.subtract(net, total)),
        total: money(total),
      })),
      subtotal: money(BigDecimal.sumAll(Arr.map(drafted, ({ net }) => net))),
      discounts: Arr.map(applied, ({ discount }) => discount),
      total: money(BigDecimal.sumAll(nets)),
      steps: Arr.map(applied, (each) => each.step),
    };
  });
