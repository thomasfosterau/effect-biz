import { layer } from "@effect/vitest";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as AttributeImporter from "@thomasfosterau/effect-biz/catalogue/AttributeImporter";
import * as CategoryImporter from "@thomasfosterau/effect-biz/catalogue/CategoryImporter";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import type * as PriceListItem from "@thomasfosterau/effect-biz/catalogue/PriceListItem";
import * as PriceListImporter from "@thomasfosterau/effect-biz/catalogue/PriceListImporter";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProductImporter from "@thomasfosterau/effect-biz/catalogue/SupplierProductImporter";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as UnitImporter from "@thomasfosterau/effect-biz/catalogue/UnitImporter";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import type * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import * as SupplierCosts from "../../src/catalogue/SupplierCosts.ts";
import * as Hr from "../../src/hr/Hr.ts";
import * as Imports from "../../src/imports/Imports.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import { newProduct } from "../catalogue/fixtures.ts";
import type { Database, On } from "../databases.ts";
import * as HrFixtures from "../hr/fixtures.ts";
import { checked, imported, problemsOf } from "./fixtures.ts";

const modules = [
  Foundation.module,
  PartyDirectory.module,
  Hr.module,
  Catalogue.module,
  Imports.module,
];

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Imports.layer.pipe(
    Layer.provideMerge(
      Importer.layer(
        Effect.all(
          [
            PartyImporter.parties,
            UnitImporter.units,
            CategoryImporter.categories,
            AttributeImporter.attributes,
            ProductImporter.products,
            ProductImporter.variants,
            SupplierProductImporter.supplierProducts,
            PriceListImporter.priceLists,
            PriceListImporter.prices,
          ],
          { concurrency: 1 },
        ),
      ),
    ),
    Layer.provideMerge(BlobStore.layerMemory),
    Layer.provideMerge(
      Catalogue.layer({ rounding: "half-from-zero", otherCurrencies: "convert" }).pipe(
        Layer.provide([
          ExchangeRate.layer([]),
          InventoryUsage.layerNone,
          SupplierCosts.layer(new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 })),
        ]),
      ),
    ),
    Layer.provideMerge(
      Layer.effectDiscard(Effect.orDie(Migrator.run(modules))).pipe(
        Layer.provideMerge(HrFixtures.servicesOn(database)),
      ),
    ),
  );

const { inCompany } = HrFixtures;

const counted = (counts: Partial<ImportJob.Counts>) => ({
  created: 0,
  updated: 0,
  skipped: 0,
  failed: 0,
  ...counts,
});

const lines = (...given: ReadonlyArray<string>) => given.join("\n");

/** Brings a file in, and says what came of its rows. */
const run = (name: string, ...content: ReadonlyArray<string>) =>
  Effect.map(imported(lines(...content), { importer: name }), ({ counts }) => counts);

/** What a dry run of a file finds wrong. */
const wrong = (name: string, ...content: ReadonlyArray<string>) =>
  Effect.flatMap(checked(lines(...content), { importer: name }), ({ id }) => problemsOf(id));

/** The product of this name. */
const named = Effect.fnUntraced(function* (name: string) {
  const { items } = yield* Products.Products.use((service) => service.find({}));
  return yield* Effect.orDie(
    Effect.fromOption(Array.findFirst(items, (each) => each.name === name)),
  );
});

const orNone = Option.getOrElse(() => "");

/** What a product comes in: the options, SKU, barcodes and weight of each variant. */
const waysOf = (product: Product.Product) =>
  Array.map(product.variants, ({ options, sku, barcodes, weight, isRetired }) => [
    Array.join(
      Array.map(options, ({ value }) => value),
      "/",
    ),
    orNone(sku),
    Array.map(barcodes, ({ kind, value, unit }) => `${kind} ${unit ?? "-"} ${value}`),
    orNone(Option.map(weight, ({ amount, unit }) => `${BigDecimal.format(amount)} ${unit}`)),
    isRetired,
  ]);

const pricingOf = Match.type<PriceListItem.Pricing>().pipe(
  Match.tagsExhaustive({
    Fixed: ({ price }) => `${price.currency} ${BigDecimal.format(price.amount)}`,
    CostPlus: ({ markup }) => `cost + ${BigDecimal.format(markup.value)}%`,
    OffBase: ({ discount }) => `base - ${BigDecimal.format(discount.value)}%`,
  }),
);

/** Every price there is: what of, in which unit, and its breaks. */
const pricesOf = Effect.fnUntraced(function* () {
  const { items } = yield* PriceListItems.PriceListItems.use((service) => service.find({}));

  return Array.map(items, ({ targetKind, unit, breaks }) => [
    targetKind,
    unit,
    Array.map(breaks, ({ from, pricing }) => [BigDecimal.format(from), pricingOf(pricing)]),
  ]);
});

const products = lines(
  "id,name,sku,barcodes,packs,weight,weightUnit,category,attribute1,values1,skuPrefix",
  "P1,Coffee beans,COF-1,9312345678907; XBX=OLD-77,XBX=12,1.5,KGM,hot,,,",
  "P2,T-shirt,,,,,,,size,S; M,TS",
);

/** Brings in a supplier, a category, an attribute and two products. */
const stocked = Effect.fnUntraced(function* () {
  yield* run(
    PartyImporter.NAME,
    "id,legalName,roles",
    "C1,Acme Pty Ltd,customer",
    "S1,Roast Co,supplier",
  );
  yield* run(CategoryImporter.NAME, "id,name,parent", "hot,Hot drinks,drinks", "drinks,Drinks,");
  yield* run(AttributeImporter.NAME, "id,name,values", "size,Size,S=Small; M=Medium; L");
  yield* run(ProductImporter.NAME, products);
});

/** Brings in the variants of those, each under its SKU. */
const varied = Effect.fnUntraced(function* () {
  yield* stocked();
  return yield* run(
    ProductImporter.VARIANTS,
    "id,product,options,sku,isRetired",
    "COF-1,P1,,COF-1,",
    "TS-S,P2,S,TEE-S,",
    "TS-M,P2,M,,yes",
  );
});

/** Bringing in a catalogue, on one database. */
export const catalogueSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`imports of the catalogue, ${name}`, (it) => {
    it.effect("brings in units, categories, attributes and products, and runs again", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const head = "code,name,category,decimals";
        expect(yield* run(UnitImporter.NAME, head, "BAR,Barista tray,package,")).toEqual(
          counted({ created: 1 }),
        );
        expect(yield* run(UnitImporter.NAME, head, "BAR,Tray,package,2")).toEqual(
          counted({ updated: 1 }),
        );

        yield* stocked();
        const coffee = yield* named("Coffee beans");
        const shirt = yield* named("T-shirt");
        expect([coffee.status, coffee.baseUnit, Option.isSome(coffee.categoryId)]).toEqual([
          "active",
          "EA",
          true,
        ]);
        expect(waysOf(coffee)).toEqual([
          ["", "COF-1", ["gtin - 9312345678907", "internal XBX OLD-77"], "1.5 KGM", false],
        ]);
        expect(Array.map(waysOf(shirt), ([options]) => options)).toEqual(["S", "M"]);
        expect(yield* run(ProductImporter.NAME, products)).toEqual(counted({ skipped: 2 }));

        const columns = "id,name,kind,sku,attribute1,values1";
        expect(
          yield* wrong(
            ProductImporter.NAME,
            columns,
            "P1,Coffee,service,,,",
            "P2,T-shirt,,TEE,,",
            "P3,Mug,,MUG,size,S",
          ),
        ).toEqual([
          [2, "kind", "imports.invalid-value"],
          [3, "sku", "imports.invalid-value"],
          [4, "sku", "imports.invalid-value"],
        ]);

        // A value that an attribute has stays, and so does what the file has no column for.
        yield* run(AttributeImporter.NAME, "id,name,values", "size,Size,XL=Extra large; S=Tiny");
        const changed = yield* run(
          ProductImporter.NAME,
          "id,name,sku,attribute1,values1,isActive",
          "P1,Coffee,COF-2,,,no",
          "P2,T-shirt,,size,S; M; XL,",
        );
        expect(changed).toEqual(counted({ updated: 2 }));
        const after = yield* named("Coffee");
        expect([after.id, after.status]).toEqual([coffee.id, "discontinued"]);
        expect(waysOf(after)).toEqual([
          ["", "COF-2", ["gtin - 9312345678907", "internal XBX OLD-77"], "1.5 KGM", false],
        ]);
        const grown = yield* named("T-shirt");
        expect(Array.map(waysOf(grown), ([options]) => options)).toEqual(["S", "M", "XL"]);
      }).pipe(inCompany),
    );

    it.effect("finds the variant with a row's options, and refuses one that is not clear", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        expect(yield* varied()).toEqual(counted({ created: 3 }));
        const shirt = yield* named("T-shirt");
        expect(Array.map(waysOf(shirt), ([, sku, , , isRetired]) => [sku, isRetired])).toEqual([
          ["TEE-S", false],
          ["TS-M", true],
        ]);
        const refused = yield* wrong(
          ProductImporter.VARIANTS,
          "id,product,options",
          "new,P2,",
          "other,P2,L",
          "TS-S,P2,M",
          "lost,P9,",
        );
        expect(refused).toEqual([
          [2, "options", "imports.invalid-value"],
          [3, "options", "imports.invalid-value"],
          [4, "options", "imports.invalid-value"],
          [5, "product", "imports.unknown-reference"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("asks whether a product with a SKU or a barcode that is here is the same", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { id, product } = yield* newProduct("Beans", { sku: "cof-1" });
        const { id: jobId } = yield* checked(products.replace("hot", ""), {
          importer: ProductImporter.NAME,
        });
        expect(yield* problemsOf(jobId)).toEqual([
          [2, "", "imports.likely-match"],
          [3, "attribute1", "imports.unknown-reference"],
        ]);
        const jobs = yield* ImportJobs.ImportJobs;
        yield* jobs.choose(jobId, {
          choices: [{ line: 2, choice: { _tag: "Join", entityId: id } }],
        });
        yield* jobs.check(jobId);
        yield* jobs.commit(jobId, { skipFailed: true });
        const joined = yield* named("Coffee beans");
        expect([joined.id, joined.variants[0].id]).toEqual([id, product.variants[0].id]);
      }).pipe(inCompany),
    );

    it.effect("brings in suppliers' terms, and replaces the price for any quantity", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* varied();
        const service = yield* SupplierProducts.SupplierProducts;
        const head = "supplier,variant,unit,supplierSku,price,currency,leadTimeDays";
        const first = yield* run(SupplierProductImporter.NAME, head, "S1,COF-1,XBX,RC-9,120,AUD,5");
        expect(first).toEqual(counted({ created: 1 }));
        const { id: itemId } = yield* only(service.find({}));
        const [price] = (yield* service.get(itemId)).prices;
        yield* service.update(itemId, {
          prices: Array.flatMap(Array.fromNullishOr(price), (each) => [
            each,
            { ...each, minimumQuantity: BigDecimal.fromBigInt(10n) },
          ]),
        });
        yield* run(SupplierProductImporter.NAME, head, "S1,COF-1,XBX,,130,AUD,5");
        const after = yield* service.get(itemId);
        expect([after.unit, after.supplierSku, after.leadTimeDays]).toEqual([
          "XBX",
          Option.none(),
          Option.some(5),
        ]);
        expect(
          Array.map(after.prices, ({ price: each, minimumQuantity }) => [
            BigDecimal.format(each.amount),
            Option.map(Option.fromUndefinedOr(minimumQuantity), BigDecimal.format),
          ]),
        ).toEqual([
          ["120", Option.some("10")],
          ["130", Option.none()],
        ]);
      }).pipe(inCompany),
    );

    it.effect("finds customers by the old system's ids, and names those that are missing", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* varied();
        const head = "id,name,currency,isTaxInclusive,customer,groups,base,adjustment";
        const missing = yield* wrong(
          PriceListImporter.NAME,
          head,
          "acme,For Acme,AUD,no,C1,,retail,-10",
          "beta,For Beta,AUD,no,C2,,,",
          "retail,Retail,AUD,no,,,,",
        );
        expect(missing).toEqual([[3, "customer", "imports.unknown-reference"]]);
        yield* run(
          PriceListImporter.NAME,
          head,
          "acme,For Acme,AUD,no,C1,wholesale; trade,retail,-10",
          "retail,Retail,AUD,no,,,,",
        );
        const lists = yield* PriceLists.PriceLists;
        const { items } = yield* lists.find({});
        const acme = yield* Effect.orDie(
          Effect.fromOption(Array.findFirst(items, (each) => each.name === "For Acme")),
        );
        expect([acme.audience.customerIds.length, acme.audience.groups]).toEqual([
          1,
          ["wholesale", "trade"],
        ]);

        // A list keeps its currency, and whoever a file has no column for.
        const refused = yield* wrong(
          PriceListImporter.NAME,
          "id,name,currency,isTaxInclusive",
          "acme,Acme,USD,no",
        );
        expect(refused).toEqual([[2, "currency", "imports.invalid-value"]]);
        yield* run(PriceListImporter.NAME, "id,name,currency,isTaxInclusive", "acme,Acme,AUD,no");
        expect((yield* lists.get(acme.id)).audience).toEqual(acme.audience);
      }).pipe(inCompany),
    );

    it.effect("makes one price of a thing's rows, a break for each quantity", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* varied();
        yield* run(
          PriceListImporter.NAME,
          "id,name,currency,isTaxInclusive",
          "retail,Retail,AUD,no",
        );
        const head = "priceList,variant,product,category,unit,from,price,markup";
        const problems = yield* wrong(
          PriceListImporter.PRICES,
          head,
          "retail,COF-1,P1,,,,10,",
          "retail,COF-1,,,,,10,20",
          "retail,,,hot,,,,20",
          "retail,NOPE,,,,,10,",
          "trade,COF-1,,,,,10,",
        );
        expect(problems).toEqual([
          [2, "variant", "imports.invalid-value"],
          [3, "price", "imports.invalid-value"],
          [4, "unit", "imports.invalid-value"],
          [5, "variant", "imports.unknown-reference"],
          [6, "priceList", "imports.unknown-reference"],
        ]);
        const file = [
          "retail,COF-1,,,,,10,",
          "retail,COF-1,,,,24,9.5,",
          "retail,,P2,,,,,40",
          "retail,,,hot,EA,,,25",
        ];
        expect(yield* run(PriceListImporter.PRICES, head, ...file)).toEqual(
          counted({ created: 4 }),
        );
        const counts = yield* run(
          PriceListImporter.PRICES,
          head,
          "retail,COF-1,,,,24,9.25,",
          ...Array.drop(file, 2),
        );
        expect(counts).toEqual(counted({ updated: 1, skipped: 2 }));
        expect(yield* pricesOf()).toEqual(
          expect.arrayContaining([
            [
              "variant",
              "EA",
              [
                ["0", "AUD 10"],
                ["24", "AUD 9.25"],
              ],
            ],
            ["product", "EA", [["0", "cost + 40%"]]],
            ["category", "EA", [["0", "cost + 25%"]]],
          ]),
        );
      }).pipe(inCompany),
    );
  });

/** The only one that a service finds. */
const only = <A, E2, R>(
  found: Effect.Effect<{ readonly items: ReadonlyArray<A> }, E2, R>,
): Effect.Effect<A, E2, R> =>
  Effect.flatMap(found, ({ items }) => Effect.orDie(Effect.fromOption(Array.head(items))));
