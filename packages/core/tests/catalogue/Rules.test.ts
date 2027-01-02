/** What pricing, kits and the combinations of a product's axes decide, whoever stores them. */
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as Currency from "../../src/Currency.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import * as Rate from "../../src/Rate.ts";
import * as Audience from "../../src/catalogue/Audience.ts";
import * as Attribute from "../../src/catalogue/Attribute.ts";
import * as Category from "../../src/catalogue/Category.ts";
import * as DiscountRule from "../../src/catalogue/DiscountRule.ts";
import * as Kit from "../../src/catalogue/Kit.ts";
import * as PriceList from "../../src/catalogue/PriceList.ts";
import * as PriceListItem from "../../src/catalogue/PriceListItem.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as SupplierProduct from "../../src/catalogue/SupplierProduct.ts";
import * as Quote from "../../src/catalogue/Quote.ts";
import * as Unit from "../../src/catalogue/Unit.ts";
import { PartyId } from "../../src/party/Party.ts";
import { Engine, Kitting, Variants } from "../../src/catalogue/internal/rules.ts";
import { AUD, company, day, decimal, money, percent, quantity, show, unit } from "./fixtures.ts";

const none = Option.none();
const USD = Currency.make("USD");
const at = DateTime.makeUnsafe("2026-03-02T09:00:00Z");
const audit = new Audit.AuditFields({
  createdAt: at,
  createdBy: "ana",
  updatedAt: at,
  updatedBy: "ana",
  version: 1,
  archivedAt: none,
});

/** An id by the number of a thing, of any kind. */
const idOf = (count: number) => `0190a6e4-1c2d-7abc-8def-${String(count).padStart(12, "0")}`;
const variantOf = (count: number) => Product.VariantId.make(idOf(count));
const componentOf = (count: number) => Product.ComponentId.make(idOf(count));
const listOf = (count: number) => PriceList.PriceListId.make(idOf(count));
const everyone: Audience.Audience = { customerIds: [], groups: [], channels: [] };

const product = (count: number, name: string, more: Partial<Product.Product> = {}) =>
  new Product.Product({
    id: Product.ProductId.make(idOf(count)),
    name,
    description: none,
    translations: {},
    kind: more.kit === undefined ? "stocked" : "kit",
    status: "active",
    isSellable: true,
    isPurchasable: true,
    isManufacturable: false,
    categoryId: none,
    baseUnit: unit("EA"),
    packs: [],
    salesUnit: none,
    purchaseUnit: none,
    tracking: { mode: "none", hasExpiry: false },
    taxCategory: none,
    accountCategory: none,
    axes: [],
    variants: [
      new Product.Variant({
        id: variantOf(count),
        sku: none,
        options: [],
        barcodes: [],
        weight: none,
        dimensions: none,
        isRetired: false,
      }),
    ],
    kit: none,
    extensions: {},
    audit,
    ...more,
  });

const byVariant = (...products: ReadonlyArray<Product.Product>): Kitting.ByVariant =>
  HashMap.fromIterable(
    Array.flatMap(products, (each) => Array.map(each.variants, ({ id }) => [id, each] as const)),
  );

const list = (count: number, name: string, more: Partial<PriceList.PriceList> = {}) =>
  new PriceList.PriceList({
    id: listOf(count),
    companyId: company,
    name,
    currency: AUD,
    isTaxInclusive: false,
    validity: {},
    audience: everyone,
    priority: 0,
    base: none,
    audit,
    ...more,
  });

const item = (
  count: number,
  on: PriceList.PriceList,
  targetId: string,
  breaks: PriceListItem.Breaks,
  code = "EA",
) =>
  new PriceListItem.PriceListItem({
    id: PriceListItem.PriceListItemId.make(idOf(count)),
    priceListId: on.id,
    targetKind: "variant",
    targetId,
    unit: unit(code),
    breaks,
    audit,
  });

const fixed = (price: string, from = "0"): PriceListItem.Break => ({
  from: decimal(from),
  pricing: { _tag: "Fixed", price: money(price) },
});

const rule = (count: number, name: string, more: Partial<DiscountRule.DiscountRule> = {}) =>
  new DiscountRule.DiscountRule({
    id: DiscountRule.DiscountRuleId.make(idOf(count)),
    companyId: company,
    name,
    level: "line",
    effect: { _tag: "Percentage", percentage: percent("10") },
    targets: {},
    audience: everyone,
    validity: {},
    minimumQuantity: none,
    minimumAmount: none,
    cap: none,
    isStackable: false,
    priority: count,
    audit,
    ...more,
  });

const units = Unit.unitsOf([]);
const mug = product(1, "Mug", { packs: [{ unit: unit("XBX"), factor: decimal("6") }] });
const plate = product(2, "Plate");
const retail = list(11, "Retail");
const prices = [
  item(21, retail, variantOf(1), [fixed("10"), fixed("9", "12")]),
  item(22, retail, variantOf(2), [fixed("7")]),
];

type Line = Quote.LineRequest;
const line = (count: number, amount: string, more: Partial<Line> = {}, code = "EA"): Line => ({
  variantId: variantOf(count),
  quantity: quantity(amount, code),
  ...more,
});

/** Prices some lines from a book of two products on one price list, but for what a case changes. */
const quote = (
  [first, ...rest]: readonly [Line, ...ReadonlyArray<Line>],
  book: Partial<Engine.Book> = {},
  request: Partial<Quote.Request> = {},
) =>
  Engine.quoteOf({
    request: { currency: AUD, on: day("2026-07-15"), lines: [first, ...rest], ...request },
    buyer: { customerId: none, group: none, channel: none },
    units,
    tree: Category.treeOf([]),
    products: byVariant(mug, plate),
    lists: [retail],
    items: prices,
    rules: [],
    costs: HashMap.empty(),
    additions: HashMap.empty(),
    rates: HashMap.empty(),
    digits: { mode: "half-from-zero", unitPrice: 4 },
    ...book,
  });

/** What each line comes to, then the whole, or the rule that refused it. */
const totals = (result: ReturnType<typeof quote>) =>
  Result.match(result, {
    onSuccess: ({ lines, total }) => [...Array.map(lines, (each) => show(each.total)), show(total)],
    onFailure: ({ code }) => [code],
  });

/** A desk sold by the box of two, and the variant of it that was configured. */
const configured = variantOf(4);
const desk = product(3, "Desk", {
  packs: [{ unit: unit("XBX"), factor: decimal("2") }],
  variants: [
    product(3, "Desk").variants[0],
    new Product.Variant({
      id: configured,
      sku: none,
      options: [],
      configuration: Option.some("Top Oak"),
      barcodes: [],
      weight: none,
      dimensions: none,
      isRetired: false,
    }),
  ],
});
const oak = {
  text: "Top Oak",
  amounts: [money("20"), money("15", USD)],
};
const drawers = { text: "Drawers 3", amounts: [money("7.5")] };
const deskBook = {
  products: byVariant(desk),
  items: [item(25, retail, desk.id, [fixed("100")])],
  additions: HashMap.make([configured, [oak, drawers]]),
};

describe("a quote of a configured product", () => {
  it("adds what its options cost to its product's price, and says so", () => {
    const result = quote([line(4, "1"), line(4, "1", {}, "XBX"), line(3, "1")], deskBook);
    expect(totals(result)).toEqual(["127.5 AUD", "255 AUD", "100 AUD", "482.5 AUD"]);
    expect(
      Option.map(Result.getSuccess(result), ({ lines }) =>
        Array.map(Array.take(lines, 1), Quote.explain),
      ),
    ).toEqual(
      Option.some([
        "Retail is for everyone\nRetail: 100 AUD a EA\nTop Oak: 20 AUD a EA\nDrawers 3: 7.5 AUD a EA",
      ]),
    );
  });

  it("takes a list's adjustment and a discount off the whole of it", () => {
    const trade = list(12, "Trade", {
      base: Option.some({ priceListId: retail.id, adjustment: percent("-10") }),
    });
    expect(
      totals(
        quote([line(4, "1")], {
          ...deskBook,
          lists: [trade, list(11, "Retail", { priority: 1 })],
          rules: [rule(31, "Sale")],
        }),
      ),
    ).toEqual(["103.27 AUD", "103.27 AUD"]);
  });

  it("takes a price for the variant itself as the price of all of it", () => {
    const own = item(26, retail, configured, [fixed("90")]);
    expect(totals(quote([line(4, "1")], { ...deskBook, items: [...deskBook.items, own] }))).toEqual(
      ["90 AUD", "90 AUD"],
    );
  });

  it("prices one that is no variant yet by what is given for it", () => {
    const own = item(26, retail, configured, [fixed("90")]);
    const unsaved = line(4, "1", { additions: [oak] });
    expect(totals(quote([unsaved], { ...deskBook, items: [...deskBook.items, own] }))).toEqual([
      "120 AUD",
      "120 AUD",
    ]);
  });

  it("refuses what has no price, or less than none", () => {
    const abroad = list(13, "Abroad", { currency: USD });
    const price = item(27, abroad, desk.id, [
      { from: decimal("0"), pricing: { _tag: "Fixed", price: money("70", USD) } },
    ]);
    const refund = { text: "No top", amounts: [money("-101")] };
    expect(
      Array.flatMap(
        [
          quote([line(4, "1")], { ...deskBook, additions: HashMap.empty() }),
          quote(
            [line(4, "1")],
            { ...deskBook, lists: [abroad], items: [price] },
            { currency: USD },
          ),
          quote([line(4, "1")], { ...deskBook, additions: HashMap.make([configured, [refund]]) }),
        ],
        totals,
      ),
    ).toEqual([
      "catalogue.unknown-configuration",
      "catalogue.no-price",
      "catalogue.negative-price",
    ]);
  });
});

describe("a quote", () => {
  it("prices by the quantity, in any unit the product converts", () => {
    expect(totals(quote([line(1, "11"), line(1, "2", {}, "XBX"), line(2, "1")]))).toEqual([
      "110 AUD",
      "108 AUD",
      "7 AUD",
      "225 AUD",
    ]);
  });

  it("takes a price from the list a list is based on, and says so", () => {
    const wholesale = list(12, "Wholesale", {
      base: Option.some({ priceListId: retail.id, adjustment: percent("-30") }),
      audience: { ...everyone, groups: ["wholesale"] },
    });
    const result = quote([line(1, "1"), line(2, "2")], {
      lists: [retail, wholesale],
      buyer: { customerId: none, group: Option.some("wholesale"), channel: none },
      items: [
        ...prices,
        item(23, wholesale, variantOf(2), [
          { from: decimal("0"), pricing: { _tag: "OffBase", discount: percent("50") } },
        ]),
      ],
    });
    expect(totals(result)).toEqual(["7 AUD", "7 AUD", "14 AUD"]);
    expect(Option.map(Result.getSuccess(result), ({ lines }) => Array.map(lines, Quote.explain)))
      .toMatchInlineSnapshot(`
      {
        "_id": "Option",
        "_tag": "Some",
        "value": [
          "Wholesale is for customers in the group wholesale
      Retail: 10 AUD a EA
      Wholesale: 30% less than that",
          "Wholesale is for customers in the group wholesale
      Retail: 7 AUD a EA
      Wholesale: 50% off that",
        ],
      }
    `);
  });

  it("prices by cost, and at the day's rate from another currency", () => {
    const abroad = list(13, "Abroad", { currency: USD });
    const result = quote([line(1, "2", {}, "XBX")], {
      lists: [abroad],
      items: [
        item(24, abroad, variantOf(1), [
          { from: decimal("0"), pricing: { _tag: "CostPlus", markup: percent("25") } },
        ]),
      ],
      costs: HashMap.make([USD, HashMap.make([variantOf(1), money("4", USD)])]),
      rates: HashMap.make([
        USD,
        new ExchangeRate.ExchangeRate({
          from: USD,
          to: AUD,
          rate: new Rate.Rate({ value: decimal("1.5") }),
          on: day("2026-07-01"),
          source: "RBA",
        }),
      ]),
    });
    expect(totals(result)).toEqual(["90 AUD", "90 AUD"]);
    expect(Option.map(Result.getSuccess(result), ({ lines }) => Array.map(lines, Quote.explain)))
      .toMatchInlineSnapshot(`
      {
        "_id": "Option",
        "_tag": "Some",
        "value": [
          "Abroad is for everyone
      Abroad: a cost of 4 USD a EA plus 25%
      1 USD is 1.5 AUD, by RBA on 2026-07-01",
        ],
      }
    `);
  });

  it("takes rules off in turn, and an order's rule off each line by its share", () => {
    const result = quote([line(1, "3"), line(2, "10")], {
      rules: [
        rule(31, "Mugs", {
          targets: { variantIds: [variantOf(1)] },
          effect: {
            _tag: "BuyGet",
            buy: decimal("2"),
            get: decimal("1"),
            discount: percent("100"),
          },
          isStackable: true,
        }),
        rule(32, "Many plates", {
          minimumQuantity: Option.some(decimal("10")),
          cap: Option.some(money("5")),
          isStackable: true,
        }),
        rule(33, "Never with others", { targets: { variantIds: [variantOf(1)] } }),
        rule(34, "Loyalty", {
          level: "order",
          effect: { _tag: "Amount", amount: money("17") },
          minimumAmount: Option.some(money("85")),
        }),
        rule(35, "Big spenders", { level: "order", minimumAmount: Option.some(money("86")) }),
        rule(36, "In dollars of another kind", {
          effect: { _tag: "Amount", amount: money("1", USD) },
        }),
      ],
    });
    expect(totals(result)).toEqual(["16 AUD", "52 AUD", "68 AUD"]);
    expect(
      Option.map(Result.getSuccess(result), ({ lines, discounts }) => [
        ...Array.map(lines, (each) => Array.map(each.discounts, ({ name }) => name)),
        Array.map(discounts, ({ name }) => name),
      ]),
    ).toEqual(Option.some([["Mugs"], ["Many plates"], ["Loyalty"]]));
  });

  it("prefers the price of the unit asked for, and a rule that may stand with others", () => {
    const result = quote([line(1, "6")], {
      buyer: { customerId: none, group: none, channel: Option.some("web") },
      lists: [list(15, "Web", { audience: { ...everyone, channels: ["web"] } })],
      items: [
        item(26, list(15, "Web"), variantOf(1), [fixed("54")], "XBX"),
        item(27, list(15, "Web"), variantOf(1), [fixed("10")]),
      ],
      rules: [
        rule(31, "First", { isStackable: true }),
        rule(32, "Second", { isStackable: true }),
        rule(33, "Alone"),
      ],
    });
    expect(totals(result)).toEqual(["48.6 AUD", "48.6 AUD"]);
    expect(
      Option.map(Result.getSuccess(result), ({ lines }) =>
        Array.map(lines, (each) => Quote.explain(each).split("\n")[0]),
      ),
    ).toEqual(Option.some(["Web is for everyone on the channel web"]));
  });

  it("refuses what has no price, or is not to be sold", () => {
    const taxed = list(14, "Taxed", { isTaxInclusive: true });
    const refused = (result: ReturnType<typeof quote>) => totals(result)[0];
    expect([
      refused(quote([line(3, "1")])),
      refused(quote([line(1, "1")], { items: [] })),
      refused(quote([line(1, "1", {}, "KGM")])),
      refused(
        quote([line(1, "1")], { products: byVariant(product(1, "Mug", { status: "draft" })) }),
      ),
      refused(
        quote([line(1, "1"), line(2, "1")], {
          lists: [retail, taxed],
          items: [
            item(21, retail, variantOf(1), [fixed("10")]),
            item(25, taxed, variantOf(2), [fixed("7")]),
          ],
        }),
      ),
      refused(quote([line(1, "1")], {}, { isTaxInclusive: true })),
    ]).toEqual([
      "catalogue.unknown-variant",
      "catalogue.no-price",
      "catalogue.undefined-conversion",
      "catalogue.not-sellable",
      "catalogue.mixed-tax",
      "catalogue.no-price",
    ]);
  });
});

/** A set of four mugs, and one of two plates or two mugs, and perhaps another plate. */
const set = product(4, "Set", {
  kit: Option.some({
    components: [
      {
        id: componentOf(41),
        choices: [{ variantId: variantOf(1), quantity: quantity("4") }],
        isOptional: false,
      },
      {
        id: componentOf(42),
        choices: [
          { variantId: variantOf(2), quantity: quantity("2") },
          { variantId: variantOf(1), quantity: quantity("2") },
        ],
        isOptional: false,
      },
      {
        id: componentOf(43),
        choices: [{ variantId: variantOf(2), quantity: quantity("1") }],
        isOptional: true,
      },
    ],
    pricing: { _tag: "Components", discount: percent("10") },
  }),
});

describe("a kit", () => {
  const products = byVariant(mug, plate, set);
  const chosen = [{ componentId: componentOf(42), variantId: variantOf(2) }];

  it("is picked as its components, as they were chosen", () => {
    const pick = (selections: Parameters<typeof Kitting.explode>[4]) =>
      Result.match(Kitting.explode(products, units, variantOf(4), quantity("3"), selections), {
        onSuccess: Array.map(({ variantId, quantity: each }) => [variantId, show(each)]),
        onFailure: ({ code }) => [code],
      });
    expect(pick(chosen)).toEqual([
      [variantOf(1), "12 EA"],
      [variantOf(2), "6 EA"],
    ]);
    expect(pick([...chosen, { componentId: componentOf(43) }])).toHaveLength(3);
    expect(pick([])).toEqual(["catalogue.choice-required"]);
    expect(pick([{ componentId: componentOf(42), variantId: variantOf(4) }])).toEqual([
      "catalogue.not-a-choice",
    ]);
  });

  it("costs what its components do together, each by the quantity of all the kits", () => {
    // Twelve mugs are 9 dollars each, and four are 10.
    const each = line(4, "1", { selections: chosen });
    expect(totals(quote([each, { ...each, quantity: quantity("3") }], { products }))).toEqual([
      "48.6 AUD",
      "135 AUD",
      "183.6 AUD",
    ]);
  });

  it("is never within itself", () => {
    const around = product(4, "Around", {
      kit: Option.some({
        components: [
          {
            id: componentOf(44),
            choices: [{ variantId: variantOf(4), quantity: quantity("1") }],
            isOptional: false,
          },
        ],
        pricing: { _tag: "Components", discount: percent("0") },
      }),
    });
    expect(totals(quote([line(4, "1")], { products: byVariant(around) }))).toEqual([
      "catalogue.kit-cycle",
    ]);
    expect(
      Result.isFailure(Kitting.explode(byVariant(around), units, variantOf(4), quantity("1"), [])),
    ).toBe(true);
  });
});

describe("the combinations of axes", () => {
  const size = Attribute.AttributeId.make(idOf(51));
  const colour = Attribute.AttributeId.make(idOf(52));

  it("are each value of one with each of the others, once", () => {
    const made = Variants.combinations([
      { attributeId: size, values: ["S", "L", "S"] },
      { attributeId: colour, values: ["RED", "BLU"] },
    ]);
    expect(
      Array.map(made, (options) => Array.map(options, ({ value }) => value).join("-")),
    ).toEqual(["S-RED", "S-BLU", "L-RED", "L-BLU"]);
    expect(Variants.combinations([])).toEqual([[]]);
  });

  it("are the same in any order", () => {
    const small = { attributeId: size, value: "S" };
    const red = { attributeId: colour, value: "RED" };
    expect(Variants.hasOptions([small, red], [red, small])).toBe(true);
    expect(Variants.hasOptions([small, red], [small])).toBe(false);
    expect(Variants.hasOptions([small], [{ attributeId: size, value: "L" }])).toBe(false);
  });
});

describe("what holds for a quote", () => {
  const buyer: Audience.Buyer = { customerId: none, group: none, channel: none };

  it("is found in categories, which a rule or an item may name for all within them", () => {
    const [clothing, shirts, strays] = [
      Category.CategoryId.make(idOf(61)),
      Category.CategoryId.make(idOf(62)),
      Category.CategoryId.make(idOf(63)),
    ];
    const tree = Category.treeOf([
      { id: clothing, parentId: none },
      { id: shirts, parentId: Option.some(clothing) },
      { id: strays, parentId: Option.some(strays) },
    ]);
    expect(Category.pathOf(tree, shirts)).toEqual([shirts, clothing]);
    expect(Category.pathOf(tree, strays)).toEqual([strays]);

    const products = byVariant(product(1, "Shirt", { categoryId: Option.some(shirts) }), plate);
    expect(Engine.everyTarget(tree, products)).toEqual(
      expect.arrayContaining([variantOf(1), shirts, clothing, variantOf(2)]),
    );
    const byCategory = new PriceListItem.PriceListItem({
      id: PriceListItem.PriceListItemId.make(idOf(26)),
      priceListId: retail.id,
      targetKind: "category",
      targetId: clothing,
      unit: unit("EA"),
      breaks: [fixed("20")],
      audit,
    });
    const sale = rule(37, "Clothing", { targets: { categoryIds: [clothing] } });
    expect(
      totals(
        quote([line(1, "1"), line(2, "1")], {
          products,
          tree,
          items: [byCategory, item(22, retail, variantOf(2), [fixed("7")])],
          rules: [sale],
        }),
      ),
    ).toEqual(["18 AUD", "7 AUD", "25 AUD"]);
  });

  it("looks first at lists in the currency, then the most particular, then by priority", () => {
    const customer = PartyId.make(idOf(71));
    const lists = [
      list(15, "Everyone, later", { priority: 2 }),
      list(16, "Everyone", { priority: 1 }),
      list(17, "Wholesale online", {
        audience: Audience.make({ groups: ["wholesale"], channels: ["web"] }),
      }),
      list(18, "Wholesale", { audience: Audience.make({ groups: ["wholesale"] }) }),
      list(19, "Theirs", { audience: Audience.make({ customerIds: [customer] }) }),
      list(20, "Abroad", { currency: USD, audience: Audience.make({ customerIds: [customer] }) }),
      list(21, "In shops", { audience: Audience.make({ channels: ["shop"] }) }),
      list(22, "Ended", { validity: { until: day("2026-07-14") } }),
    ];
    const found = Engine.listsFor({
      request: { currency: AUD, on: day("2026-07-15"), lines: [line(1, "1")] },
      buyer: {
        customerId: Option.some(customer),
        group: Option.some("wholesale"),
        channel: Option.some("web"),
      },
      lists,
    });
    expect(Array.map(found, (each) => each.list.name)).toEqual([
      "Theirs",
      "Wholesale online",
      "Wholesale",
      "Everyone",
      "Everyone, later",
      "Abroad",
    ]);
    expect(Audience.standingOf(Audience.make({ groups: ["wholesale"] }), buyer)).toEqual(none);
  });

  it("follows a list to those it is based on, and stops where they come round again", () => {
    const based = (count: number, on: number) =>
      list(count, `List ${count}`, {
        base: Option.some({ priceListId: listOf(on), adjustment: percent("10") }),
      });
    const [first, second, third] = [based(81, 82), based(82, 83), list(83, "Last")];
    expect(Engine.withBases([first, second, third], first)).toEqual([
      first.id,
      second.id,
      third.id,
    ]);
    const around = based(83, 81);
    expect(Engine.withBases([first, second, around], first)).toHaveLength(3);
    expect(totals(quote([line(1, "1")], { lists: [first, second, around] }))).toEqual([
      "catalogue.no-price",
    ]);
  });

  it("charges what a list adds to the one it is based on", () => {
    const dearer = list(12, "Dearer", {
      base: Option.some({ priceListId: retail.id, adjustment: percent("10") }),
      priority: 0,
    });
    const result = quote([line(1, "1")], { lists: [list(11, "Retail", { priority: 1 }), dearer] });
    expect(totals(result)).toEqual(["11 AUD", "11 AUD"]);
  });
});

describe("a discount rule", () => {
  const order = {
    level: "order",
    effect: { _tag: "Percentage", percentage: percent("10") },
    minimumQuantity: none,
    minimumAmount: none,
    cap: none,
  } as const;
  const pathOf = (terms: Parameters<typeof DiscountRule.problemOf>[0]) =>
    Option.map(DiscountRule.problemOf(terms), ({ path }) => path);

  it("counts products on a line only, and has its amounts in one currency", () => {
    const few = Option.some(decimal("2"));
    expect(pathOf(order)).toEqual(none);
    expect(pathOf({ ...order, minimumQuantity: few })).toEqual(Option.some("minimumQuantity"));
    expect(pathOf({ ...order, level: "line", minimumQuantity: few })).toEqual(none);
    const five = { ...order, effect: { _tag: "Amount", amount: money("5") } } as const;
    expect(pathOf({ ...five, cap: Option.some(money("3")) })).toEqual(none);
    expect(pathOf({ ...five, minimumAmount: Option.some(money("3", USD)) })).toEqual(
      Option.some("cap"),
    );
  });
});

describe("a product", () => {
  it("is named in a language, or as it is where that has nothing", () => {
    const named = {
      name: "Mug",
      description: Option.some("Holds tea"),
      translations: { fr: { name: "Tasse" }, de: { description: "Für Tee" } },
    };
    expect(Product.localised(named, "fr")).toEqual({
      name: "Tasse",
      description: Option.some("Holds tea"),
    });
    expect(Product.localised(named, "de")).toEqual({
      name: "Mug",
      description: Option.some("Für Tee"),
    });
    expect(Product.localised(named, "it").name).toBe("Mug");
  });

  it("has its variants by id, and compares SKUs whatever their case", () => {
    expect(Option.isSome(Product.variantOf(mug, variantOf(1)))).toBe(true);
    expect(Option.isNone(Product.variantOf(mug, variantOf(2)))).toBe(true);
    expect(Product.skuKey(" Mug-1 ")).toBe(Product.skuKey("MUG-1"));
  });
});

describe("a supplier's offer", () => {
  const terms = (count: number, more: Partial<SupplierProduct.SupplierProduct> = {}) =>
    new SupplierProduct.SupplierProduct({
      id: SupplierProduct.SupplierProductId.make(idOf(count)),
      supplierId: PartyId.make(idOf(90)),
      productId: mug.id,
      variantId: variantOf(1),
      supplierSku: none,
      description: none,
      unit: unit("XBX"),
      contents: none,
      minimumQuantity: none,
      multiple: none,
      leadTimeDays: none,
      prices: [
        { price: money("30"), validity: {} },
        { price: money("25"), validity: {}, minimumQuantity: decimal("10") },
        { price: money("1"), validity: { until: day("2026-07-14") } },
      ],
      lastPrice: none,
      isPreferred: false,
      priority: 0,
      audit,
      ...more,
    });
  const offered = (
    each: SupplierProduct.SupplierProduct,
    amount: string,
    { code = "EA", currency = AUD } = {},
  ) =>
    Result.match(
      SupplierProduct.offerOf(each, mug, units, {
        variantId: variantOf(1),
        quantity: quantity(amount, code),
        currency,
        on: day("2026-07-15"),
      }),
      {
        onFailure: ({ code: refusal }) => [refusal],
        onSuccess: Option.match({
          onNone: () => [],
          onSome: ({ quantity: ordered, total }) => [show(ordered), show(total)],
        }),
      },
    );

  it("covers what is wanted in whole units, their minimum and a multiple of theirs", () => {
    expect(offered(terms(91), "13")).toEqual(["3 XBX", "90 AUD"]);
    expect(offered(terms(91, { contents: Option.some(decimal("12")) }), "13")).toEqual([
      "2 XBX",
      "60 AUD",
    ]);
    const choosy = terms(91, {
      minimumQuantity: Option.some(decimal("5")),
      multiple: Option.some(decimal("4")),
    });
    expect(offered(choosy, "6")).toEqual(["8 XBX", "240 AUD"]);
    expect(offered(choosy, "60")).toEqual(["12 XBX", "300 AUD"]);
    expect(offered(terms(91), "1", { code: "KGM" })).toEqual(["catalogue.undefined-conversion"]);
  });

  it("falls back on what was last paid, in the same currency", () => {
    const last = { price: money("28", USD), on: day("2026-01-01") };
    const bought = terms(91, { lastPrice: Option.some(last) });
    expect(offered(bought, "6", { currency: USD })).toEqual(["1 XBX", "28 USD"]);
    expect(offered(terms(91), "6", { currency: USD })).toEqual([]);
  });

  it("is asked of the preferred supplier first, then by priority", () => {
    const ranked = Array.sort(
      [
        terms(94, { priority: 2 }),
        terms(93),
        terms(92),
        terms(95, { isPreferred: true, priority: 9 }),
      ],
      SupplierProduct.Rank,
    );
    expect(Array.map(ranked, ({ id }) => id)).toEqual([idOf(95), idOf(92), idOf(93), idOf(94)]);
  });
});

describe("what the lines of a kit need", () => {
  const component = (count: number, amount: string) => ({
    variantId: variantOf(count),
    quantity: quantity(amount),
  });

  it("is added up by variant, exactly", () => {
    const needs = Kit.needsOf([component(1, "0.1"), component(2, "3"), component(1, "0.2")]);
    expect(
      Array.map([1, 2, 3], (count) =>
        Option.map(HashMap.get(needs, variantOf(count)), BigDecimal.format),
      ),
    ).toEqual([Option.some("0.3"), Option.some("3"), Option.none()]);
  });
});
