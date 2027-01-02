/** What price lists, discount rules and pricing do, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AudienceSubscriber from "../../src/catalogue/AudienceSubscriber.ts";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import type * as DiscountRule from "@thomasfosterau/effect-biz/catalogue/DiscountRule";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import type * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import type * as PriceListItem from "@thomasfosterau/effect-biz/catalogue/PriceListItem";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import {
  as,
  AUD,
  company,
  day,
  decimal,
  handleAll,
  money,
  newProduct,
  newSupplier,
  percent,
  quantity,
  refusalsOf,
  show,
  unit,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";
import { PartyStores } from "../../src/party/internal/stores.ts";

const USD = Currency.make("USD");
const today = day("2026-07-15");

const newList = Effect.fnUntraced(function* (
  name: string,
  input: Partial<PriceList.CreateInput> = {},
) {
  const lists = yield* PriceLists.PriceLists;
  return yield* lists.create({ name, currency: AUD, isTaxInclusive: false, ...input });
});

type Prices = readonly [
  readonly [from: string, pricing: PriceListItem.Pricing],
  ...(readonly [from: string, pricing: PriceListItem.Pricing])[],
];

const fixed = (price: string, currency = AUD): PriceListItem.Pricing => ({
  _tag: "Fixed",
  price: money(price, currency),
});

const breaksOf = (prices: Prices) =>
  Array.map(prices, ([from, pricing]) => ({ from: decimal(from), pricing }));

/** Prices something on a list, by the each unless a unit is given. */
const priced = Effect.fnUntraced(function* (
  list: PriceList.PriceList,
  targetKind: PriceListItem.TargetKind,
  targetId: string,
  prices: Prices,
  code = "EA",
) {
  const items = yield* PriceListItems.PriceListItems;
  return yield* items.create({
    priceListId: list.id,
    targetKind,
    targetId,
    unit: unit(code),
    breaks: breaksOf(prices),
  });
});

const newRule = Effect.fnUntraced(function* (
  name: string,
  effect: DiscountRule.Effect,
  input: Partial<DiscountRule.CreateInput> = {},
) {
  const rules = yield* DiscountRules.DiscountRules;
  return yield* rules.create({ name, effect, level: "line", isStackable: true, ...input });
});

const off = (value: string): DiscountRule.Effect => ({
  _tag: "Percentage",
  percentage: percent(value),
});
const amountOff = (value: string): DiscountRule.Effect => ({
  _tag: "Amount",
  amount: money(value),
});

type Ask = Omit<Partial<Quote.Request>, "lines">;

const quote = Effect.fnUntraced(function* (
  lines: readonly [Quote.LineRequest, ...Quote.LineRequest[]],
  ask: Ask = {},
) {
  const pricing = yield* Pricing.Pricing;
  return yield* pricing.quote({ currency: AUD, on: today, ...ask, lines });
});

const line = (
  variantId: Product.VariantId,
  amount = "1",
  code = "EA",
  selections: Quote.LineRequest["selections"] = [],
): Quote.LineRequest => ({ variantId, quantity: quantity(amount, code), selections });

/** The unit price of one line, or what it is refused with. */
const unitPriceOf = (wanted: Quote.LineRequest, ask: Ask = {}) =>
  quote([wanted], ask).pipe(
    Effect.map(({ lines }) =>
      Array.join(
        Array.map(lines, ({ unitPrice }) => show(unitPrice)),
        ", ",
      ),
    ),
    Effect.catchTag("BusinessRuleViolation", ({ code }) => Effect.succeed(code)),
  );

const totalsOf = ({ lines }: Quote.Quote) => Array.map(lines, ({ total }) => show(total));

/** A mug that costs 10, on a list for everyone. */
const newMug = Effect.fnUntraced(function* (input: Partial<Product.CreateInput> = {}) {
  const mug = yield* newProduct("Mug", input);
  const retail = yield* newList("Retail", { priority: 5 });
  yield* priced(retail, "product", mug.id, [["0", fixed("10")]]);

  return { mug, retail };
});

/** A customer whose profile puts them in a group. */
const customerIn = Effect.fnUntraced(function* (group: string, partyId: Party.PartyId) {
  const { customers } = yield* PartyStores.provide(PartyStores.from("profiles"));
  yield* customers.insert(
    new Profile.CustomerProfile({
      id: Profile.profileIdOf(company, partyId),
      companyId: company,
      partyId,
      currency: Option.none(),
      creditLimit: Option.none(),
      onCreditHold: false,
      billingAddressId: Option.none(),
      shippingAddressId: Option.none(),
      salesRepId: Option.none(),
      group: Option.some(group),
      shouldShipComplete: Option.none(),
      invoicing: Option.none(),
      paymentTerms: Option.none(),
      taxTreatment: Option.none(),
      shippingMethod: Option.none(),
      accountCategory: Option.none(),
      audit: yield* Audit.created,
    }),
  );
});

export const pricingSuite = <E>(storage: Storage<E>): void => {
  suite("pricing", storage, (test) => {
    test("asks what the options of a configured variant add, and refuses one that nobody knows", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { mug } = yield* newMug();
        const { variants } = yield* products.addConfigured(mug.id, { configuration: "Name Ana" });
        const { id } = yield* Effect.fromOption(Array.last(variants));
        expect(yield* unitPriceOf(line(id))).toBe("catalogue.unknown-configuration");
        const quoted = yield* quote([
          { ...line(mug.variantId), additions: [{ text: "Name Ana", amounts: [money("3")] }] },
          line(mug.variantId),
        ]);
        expect(totalsOf(quoted)).toEqual(["13 AUD", "10 AUD"]);
      }).pipe(as("ana")));

    test("prices by the most particular list that holds and has a price", () =>
      Effect.gen(function* () {
        const categories = yield* Categories.Categories;
        const home = yield* categories.create({ name: "Home" });
        const kitchen = yield* categories.create({ name: "Kitchen", parentId: home.id });
        const box = [{ unit: unit("XBX"), factor: decimal("12") }];
        const { id, variantId: mug } = yield* newProduct("Mug", {
          categoryId: kitchen.id,
          packs: box,
        });
        const { variantId: plate } = yield* newProduct("Plate", {
          categoryId: kitchen.id,
          packs: box,
        });
        const { variantId: rug } = yield* newProduct("Rug", { categoryId: home.id });
        const { variantId: gift } = yield* newProduct("Gift card");
        const [ace, bo, cy] = [
          yield* newSupplier("Ace"),
          yield* newSupplier("Bo"),
          yield* newSupplier("Cy"),
        ];
        yield* customerIn("wholesale", ace);
        yield* customerIn("wholesale", bo);

        const retail = yield* newList("Retail", { priority: 5 });
        yield* priced(retail, "product", id, [
          ["100", fixed("8")],
          ["0", fixed("10")],
          ["10", fixed("9")],
        ]);
        yield* priced(retail, "variant", plate, [["0", fixed("7")]]);
        yield* priced(retail, "variant", plate, [["0", fixed("60")]], "XBX");
        yield* priced(retail, "category", kitchen.id, [["0", fixed("4")]]);
        yield* priced(retail, "category", home.id, [["0", fixed("3")]]);
        const wholesale = yield* newList("Wholesale", {
          audience: { groups: ["wholesale"] },
          base: { priceListId: retail.id, adjustment: percent("-30") },
        });
        yield* priced(wholesale, "variant", plate, [
          ["5", { _tag: "OffBase", discount: percent("50") }],
        ]);
        const contract = yield* newList("Ace's contract", {
          audience: { customerIds: [ace] },
          validity: { from: day("2026-07-01"), until: day("2026-07-31") },
        });
        yield* priced(contract, "product", id, [["3", fixed("5")]]);
        const web = yield* newList("Web", { priority: 9, audience: { channels: ["web"] } });
        yield* priced(web, "product", id, [["0", fixed("9.5")]]);
        const august = yield* newList("August sale", { validity: { from: day("2026-08-01") } });
        yield* priced(august, "product", id, [["0", fixed("6")]]);

        const inAugust = { on: day("2026-08-01") };
        const cases: ReadonlyArray<
          readonly [why: string, line: Quote.LineRequest, ask: Ask, expected: string]
        > = [
          ["below the first break", line(mug, "9"), {}, "10 AUD"],
          ["at a break", line(mug, "10"), {}, "9 AUD"],
          ["at the highest break", line(mug, "500"), {}, "8 AUD"],
          ["breaks counted in the item's unit", line(mug, "1", "XBX"), {}, "108 AUD"],
          ["a variant before its category", line(plate), {}, "7 AUD"],
          ["an item in the unit bought first", line(plate, "1", "XBX"), {}, "60 AUD"],
          ["the nearest category's", line(rug), {}, "3 AUD"],
          ["what nothing prices", line(gift), {}, "catalogue.no-price"],
          ["a group's list, off its base", line(mug), { group: "wholesale" }, "7 AUD"],
          ["the base's own breaks", line(mug, "10"), { group: "wholesale" }, "6.3 AUD"],
          ["off the base, not adjusted", line(plate, "5"), { group: "wholesale" }, "3.5 AUD"],
          ["fewer than an item starts at", line(plate, "4"), { group: "wholesale" }, "4.9 AUD"],
          ["a group by the profile", line(mug), { customerId: bo }, "7 AUD"],
          ["a customer in no group", line(mug), { customerId: cy }, "10 AUD"],
          ["a customer before their group", line(mug, "3"), { customerId: ace }, "5 AUD"],
          ["the group, for too few", line(mug, "2"), { customerId: ace }, "7 AUD"],
          [
            "the group, once it has ended",
            line(mug, "3"),
            { customerId: ace, ...inAugust },
            "7 AUD",
          ],
          ["a channel before the rest", line(mug), { channel: "web" }, "9.5 AUD"],
          ["another channel", line(mug), { channel: "shop" }, "10 AUD"],
          ["a group before a channel", line(mug), { channel: "web", group: "wholesale" }, "7 AUD"],
          ["the lower priority, from its day", line(mug), inAugust, "6 AUD"],
        ];
        const answers = yield* Effect.forEach(
          cases,
          ([why, wanted, ask]) => Effect.map(unitPriceOf(wanted, ask), (answer) => [why, answer]),
          { concurrency: 1 },
        );
        expect(answers).toEqual(Array.map(cases, ([why, , , expected]) => [why, expected]));
      }).pipe(as("ana")));

    test("says how each price came about", () =>
      Effect.gen(function* () {
        const { mug, retail } = yield* newMug();
        yield* newList("Trade", {
          audience: { groups: ["trade"], channels: ["web"] },
          base: { priceListId: retail.id, adjustment: percent("-20") },
        });
        yield* newRule("July", off("50"), { cap: money("10") });
        yield* newRule("Loyalty", amountOff("1"), { level: "order", priority: 1 });
        const quoted = yield* quote([line(mug.variantId, "5")], { group: "trade", channel: "web" });
        expect(Array.map(quoted.lines, Quote.explain)).toEqual([
          Array.join(
            [
              "Trade is for customers in the group trade on the channel web",
              "Retail: 10 AUD a EA",
              "Trade: 20% less than that",
              "July: 50% off, but no more than 10 AUD, which is 10 AUD",
            ],
            "\n",
          ),
        ]);
        expect(Quote.explain(quoted)).toBe("Loyalty: 1 AUD off, which is 1 AUD");
        expect([show(quoted.subtotal), show(quoted.total)]).toEqual(["30 AUD", "29 AUD"]);
      }).pipe(as("ana")));

    test("prices by cost, and in another currency at the day's rate", () =>
      Effect.gen(function* () {
        const terms = yield* SupplierProducts.SupplierProducts;
        const { variantId, id } = yield* newProduct("Bolt", {
          packs: [{ unit: unit("XBX"), factor: decimal("8") }],
        });
        yield* terms.create({
          supplierId: yield* newSupplier("Bolts"),
          variantId,
          unit: unit("XBX"),
          prices: [{ price: money("1", USD), validity: {} }],
        });
        const list = yield* newList("Export", { currency: USD });
        yield* priced(list, "product", id, [
          ["0", { _tag: "CostPlus", markup: percent("10") }],
          ["100", fixed("0.1", USD)],
        ]);
        const inUsd = { currency: USD };
        expect(yield* unitPriceOf(line(variantId), inUsd)).toBe("0.1375 USD");
        expect(yield* unitPriceOf(line(variantId, "1", "XBX"), inUsd)).toBe("1.1 USD");
        expect(yield* unitPriceOf(line(variantId, "100"))).toBe("0.16 AUD");
        expect(yield* unitPriceOf(line(variantId, "100"), { on: day("2026-05-31") })).toBe(
          "catalogue.no-price",
        );
        // A list in the currency asked for comes first, however particular the other is.
        const local = yield* newList("Local", { priority: 9 });
        yield* priced(local, "product", id, [["0", fixed("0.2")]]);
        expect(yield* unitPriceOf(line(variantId, "100"))).toBe("0.2 AUD");
      }).pipe(as("ana")));

    test("takes discounts off a line in turn", () =>
      Effect.gen(function* () {
        const rules = yield* DiscountRules.DiscountRules;
        const categories = yield* Categories.Categories;
        const { id: categoryId } = yield* categories.create({ name: "Kitchen" });
        const { mug } = yield* newMug({
          categoryId,
          packs: [{ unit: unit("XBX"), factor: decimal("6") }],
        });
        /** What so many mugs at 10 come to under some rules, and which came off. */
        const under = (
          wanted: Quote.LineRequest,
          given: ReadonlyArray<readonly [DiscountRule.Effect, Partial<DiscountRule.CreateInput>]>,
        ) =>
          Effect.gen(function* () {
            const made = yield* Effect.forEach(
              given,
              ([effect, input], index) => newRule(`${index}`, effect, input),
              { concurrency: 1 },
            );
            const { lines } = yield* quote([wanted]);
            yield* Effect.forEach(made, ({ id }) => rules.archive(id), { concurrency: 1 });

            return Array.map(
              lines,
              ({ total, discounts }) =>
                `${show(total)} by ${Array.join(
                  Array.map(discounts, ({ name }) => name),
                  "+",
                )}`,
            )[0];
          });
        const buyTwoGetOne: DiscountRule.Effect = {
          _tag: "BuyGet",
          buy: decimal("2"),
          get: decimal("1"),
          discount: percent("100"),
        };
        const alone = { isStackable: false };
        const ten = line(mug.variantId, "10");
        const cases = [
          // One after the other, each off what is left.
          [
            ten,
            [
              [off("10"), {}],
              [amountOff("5"), {}],
            ],
            "85 AUD by 0+1",
          ],
          [
            ten,
            [
              [off("10"), { priority: 1 }],
              [amountOff("5"), {}],
            ],
            "85.5 AUD by 1+0",
          ],
          // One that does not stack comes off alone, or not at all.
          [
            ten,
            [
              [off("10"), alone],
              [off("50"), { priority: 1 }],
            ],
            "90 AUD by 0",
          ],
          [
            ten,
            [
              [off("50"), { priority: 1, ...alone }],
              [off("10"), {}],
            ],
            "90 AUD by 1",
          ],
          // One that takes nothing keeps no other away.
          [
            ten,
            [
              [off("0"), alone],
              [off("10"), {}],
            ],
            "90 AUD by 1",
          ],
          [ten, [[off("50"), { cap: money("20") }]], "80 AUD by 0"],
          [
            ten,
            [
              [amountOff("500"), {}],
              [off("10"), {}],
            ],
            "0 AUD by 0",
          ],
          [ten, [[buyTwoGetOne, {}]], "70 AUD by 0"],
          [line(mug.variantId, "2"), [[buyTwoGetOne, {}]], "20 AUD by "],
          [line(mug.variantId, "1", "XBX"), [[buyTwoGetOne, {}]], "40 AUD by 0"],
          [ten, [[off("10"), { minimumQuantity: decimal("11") }]], "100 AUD by "],
          [
            line(mug.variantId, "2", "XBX"),
            [[off("10"), { minimumQuantity: decimal("12") }]],
            "108 AUD by 0",
          ],
          [ten, [[off("10"), { minimumAmount: money("100") }]], "90 AUD by 0"],
          [ten, [[off("10"), { minimumAmount: money("100.01") }]], "100 AUD by "],
          [ten, [[off("10"), { cap: money("1", USD) }]], "100 AUD by "],
          [ten, [[off("10"), { targets: { categoryIds: [categoryId] } }]], "90 AUD by 0"],
          [ten, [[off("10"), { targets: { variantIds: [] } }]], "90 AUD by 0"],
          [ten, [[off("10"), { audience: { groups: ["trade"] } }]], "100 AUD by "],
          [ten, [[off("10"), { validity: { until: day("2026-07-14") } }]], "100 AUD by "],
          // 0.335 off, to the cent.
          [line(mug.variantId), [[off("3.35"), {}]], "9.66 AUD by 0"],
        ] satisfies ReadonlyArray<
          readonly [
            Quote.LineRequest,
            ReadonlyArray<readonly [DiscountRule.Effect, Partial<DiscountRule.CreateInput>]>,
            string,
          ]
        >;
        const answers = yield* Effect.forEach(cases, ([wanted, given]) => under(wanted, given), {
          concurrency: 1,
        });
        expect(answers).toEqual(Array.map(cases, ([, , expected]) => expected));
      }).pipe(as("ana")));

    test("shares what comes off an order out over the lines it is for", () =>
      Effect.gen(function* () {
        const { mug, retail } = yield* newMug();
        const { id, variantId: rug } = yield* newProduct("Rug");
        yield* priced(retail, "product", id, [["0", fixed("0.01")]]);
        yield* newRule("Order", amountOff("10"), {
          level: "order",
          targets: { productIds: [mug.id] },
          minimumAmount: money("30"),
        });
        yield* newRule("Tenth", off("10"), { level: "order", priority: 1 });
        const mugs = line(mug.variantId);
        const three = yield* quote([mugs, line(rug), mugs, mugs]);
        // 10 over three lines of 10, then a tenth of the 20.01 left.
        expect(totalsOf(three)).toEqual(["6 AUD", "0.01 AUD", "6 AUD", "6 AUD"]);
        expect(show(three.subtotal)).toBe("30.01 AUD");
        expect(show(three.total)).toBe("18.01 AUD");
        expect(Array.map(three.discounts, ({ amount }) => show(amount))).toEqual([
          "10 AUD",
          "2 AUD",
        ]);
        expect(totalsOf(yield* quote([mugs, mugs]))).toEqual(["9 AUD", "9 AUD"]);
      }).pipe(as("ana")));

    test("prices a kit as listed, or by its components", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { mug, retail } = yield* newMug();
        const { id: plateId, variantId: plate } = yield* newProduct("Plate");
        yield* priced(retail, "product", plateId, [
          ["0", fixed("5")],
          ["8", fixed("4")],
        ]);
        const part = (variantId: Product.VariantId, amount: string) => ({
          choices: [{ variantId, quantity: quantity(amount) }] as const,
        });
        const place = yield* newProduct("Place setting", {
          kit: {
            components: [part(mug.variantId, "1"), part(plate, "2")],
            pricing: { _tag: "Components", discount: percent("10") },
          },
          packs: [{ unit: unit("XBX"), factor: decimal("4") }],
        });
        const table = yield* newProduct("Table", {
          kit: {
            components: [
              part(place.variantId, "2"),
              { ...part(mug.variantId, "1"), isOptional: true },
            ],
            pricing: { _tag: "Components", discount: percent("0") },
          },
        });
        expect(yield* unitPriceOf(line(place.variantId, "3"))).toBe("18 AUD");
        // Four settings have eight plates between them, which are cheaper.
        expect(yield* unitPriceOf(line(place.variantId, "4"))).toBe("16.2 AUD");
        expect(yield* unitPriceOf(line(place.variantId, "1", "XBX"))).toBe("64.8 AUD");
        expect(yield* unitPriceOf(line(table.variantId))).toBe("36 AUD");
        const [, extra] = Array.flatMap(
          Option.toArray(table.product.kit),
          ({ components }) => components,
        );
        const withMug = extra === undefined ? [] : [{ componentId: extra.id }];
        expect(yield* unitPriceOf(line(table.variantId, "1", "EA", withMug))).toBe("46 AUD");
        yield* newRule("Kits", off("50"), { targets: { productIds: [place.id] } });
        expect(totalsOf(yield* quote([line(place.variantId), line(mug.variantId)]))).toEqual([
          "9 AUD",
          "10 AUD",
        ]);
        yield* products.update(place.id, {
          kit: {
            components: [part(mug.variantId, "1")],
            pricing: { _tag: "Listed" },
          },
        });
        expect(yield* unitPriceOf(line(place.variantId))).toBe("catalogue.no-price");
        yield* priced(retail, "product", place.id, [["0", fixed("12")]]);
        expect(yield* unitPriceOf(line(place.variantId))).toBe("12 AUD");
      }).pipe(as("ana")));

    test("refuses what it can't price", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { mug } = yield* newMug();
        const { id, variantId: book } = yield* newProduct("Book");
        const gross = yield* newList("With tax", { isTaxInclusive: true });
        yield* priced(gross, "product", id, [["0", fixed("11")]]);
        const { variantId: cup, id: cupId } = yield* newProduct("Cup");
        yield* products.update(cupId, { isSellable: false });
        expect(
          yield* refusalsOf([
            quote([line(mug.variantId), line(book)]),
            quote([line(book)], { isTaxInclusive: false }),
            quote([line(book)], { isTaxInclusive: true }),
            quote([line(cup)]),
            quote([line(mug.variantId, "1", "KGM")]),
            quote([line(mug.variantId, "0")]),
            quote([line(mug.variantId)], { customerId: Party.PartyId.make(company) }),
            as("lee")(quote([line(mug.variantId)])),
          ]),
        ).toEqual([
          "catalogue.mixed-tax",
          "catalogue.no-price",
          "Accepted",
          "catalogue.not-sellable",
          "catalogue.undefined-conversion",
          "ValidationError",
          "NotFound",
          "Forbidden",
        ]);
      }).pipe(as("ana")));
  });

  suite("price lists and discount rules", storage, (test) => {
    test("refuses what does not fit together", () =>
      Effect.gen(function* () {
        const lists = yield* PriceLists.PriceLists;
        const items = yield* PriceListItems.PriceListItems;
        const rules = yield* DiscountRules.DiscountRules;
        const { mug, retail } = yield* newMug();
        const on = (priceListId: PriceList.PriceListId) => ({
          priceListId,
          adjustment: percent("0"),
        });
        const second = yield* newList("Second", { base: on(retail.id) });
        const third = yield* newList("Third", { base: on(second.id) });
        const rule = yield* newRule("Rule", off("10"), { cap: money("5") });
        const offBase: PriceListItem.Pricing = { _tag: "OffBase", discount: percent("5") };
        const { items: found } = yield* items.find({ eq: { priceListId: retail.id } });
        const itemIds = Array.map(found, ({ id }) => id);
        expect(
          yield* refusalsOf([
            lists.update(retail.id, { base: Option.some(on(third.id)) }),
            lists.update(retail.id, { base: Option.some(on(retail.id)) }),
            newList("Dollars", { currency: USD, base: on(retail.id) }),
            newList("With tax", { isTaxInclusive: true, base: on(retail.id) }),
            priced(retail, "product", mug.id, [["0", fixed("1")]]),
            priced(retail, "product", mug.id, [["0", fixed("1")]], "DZN"),
            priced(retail, "variant", mug.variantId, [["0", fixed("1", USD)]]),
            priced(retail, "variant", mug.variantId, [["0", offBase]]),
            priced(second, "variant", mug.variantId, [["0", offBase]]),
            priced(retail, "variant", mug.id, [["0", fixed("1")]]),
            priced(retail, "variant", mug.variantId, [["0", fixed("1")]], "KGM"),
            priced(retail, "variant", mug.variantId, [
              ["1", fixed("1")],
              ["1.0", fixed("2")],
            ]),
            ...Array.map(itemIds, (id) =>
              items.update(id, { breaks: breaksOf([["0", fixed("1", USD)]]) }),
            ),
            rules.update(rule.id, { minimumAmount: Option.some(money("1", USD)) }),
            newRule("Order", off("1"), { level: "order", minimumQuantity: decimal("2") }),
            rules.update(rule.id, { cap: Option.none(), name: "Renamed" }, 1),
          ]),
        ).toEqual([
          "catalogue.price-list-cycle",
          "catalogue.price-list-cycle",
          "catalogue.base-differs",
          "catalogue.base-differs",
          "catalogue.item-exists",
          "Accepted",
          "catalogue.currency-differs",
          "catalogue.no-base-list",
          "Accepted",
          "NotFound",
          "catalogue.undefined-conversion",
          "ValidationError",
          "catalogue.currency-differs",
          "ValidationError",
          "ValidationError",
          "Accepted",
        ]);
      }).pipe(as("ana")));

    test("follows a customer that is merged", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const { mug } = yield* newMug();
        const [kept, merged, other] = [
          yield* newSupplier("Kept"),
          yield* newSupplier("Merged"),
          yield* newSupplier("Other"),
        ];
        const list = yield* newList("Theirs", { audience: { customerIds: [merged, kept, other] } });
        yield* priced(list, "product", mug.id, [["0", fixed("4")]]);
        const only = yield* newList("Merged's", { audience: { customerIds: [merged] } });
        yield* priced(only, "product", mug.id, [["0", fixed("3")]], "DZN");
        yield* newRule("Theirs", off("50"), { audience: { customerIds: [merged] } });
        yield* parties.merge(kept, [merged]);
        yield* handleAll(yield* AudienceSubscriber.repointMerged);
        const lists = yield* PriceLists.PriceLists;
        expect((yield* lists.get(list.id)).audience.customerIds).toEqual([kept, other]);
        const byEither = yield* Effect.forEach(
          [kept, merged],
          (customerId) => quote([line(mug.variantId)], { customerId }),
          { concurrency: 1 },
        );
        expect(Array.map(byEither, totalsOf)).toEqual([["2 AUD"], ["2 AUD"]]);
      }).pipe(as("ana")));
  });
};
