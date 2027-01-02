import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Choice from "@thomasfosterau/effect-biz/configurator/Choice";
import type * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import * as ConfigurationEvent from "@thomasfosterau/effect-biz/configurator/ConfigurationEvent";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import type * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import type * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import {
  AUD,
  day,
  decimal,
  money,
  quantity,
  show,
  unit,
} from "../../../core/tests/catalogue/fixtures.ts";
import { desk } from "../../../core/tests/configurator/fixtures.ts";
import { newProduct } from "../catalogue/fixtures.ts";
import type { On } from "../databases.ts";
import { inCompany, newCentre } from "../manufacturing/fixtures.ts";
import { refusalOf, takeEvents } from "../sales/fixtures.ts";
import { newDesk, newParts, servicesOn } from "./fixtures.ts";

const asKim = Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "kim"));
const pricing = { currency: AUD, on: day("2026-07-15") };

const glassDesk: Choice.Choices = [
  { group: "width", value: decimal("1800") },
  { group: "top", options: ["glass"] },
  { group: "legs", options: ["steel"] },
];

const componentsOf = (bill: Option.Option<BillOfMaterials.BillOfMaterials>) =>
  Array.flatMap(Option.toArray(bill), ({ components }) =>
    Array.map(components, (each) => show(each.quantity)),
  );

const totalOf = (quote: Option.Option<Quote.Quote>) =>
  Array.flatMap(Option.toArray(quote), ({ lines }) => Array.map(lines, ({ total }) => show(total)));

/** Every rule of stored configurable products and configurations, on one database. */
export const configuratorSuite = <E>({ name, database, guard }: On<E>): void => {
  layer(servicesOn(database), { buildPerTest: true })(`the configurator, ${name}`, (it) => {
    it.effect("keeps how a product is configured, and refuses what it can't be made by", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const products = yield* ConfigurableProducts.ConfigurableProducts;
        const { productId, parts, model } = yield* newDesk();
        const input = { productId, ...desk(parts) };
        const { groups } = input;
        const chair = yield* newProduct("Chair");
        const set = yield* newProduct("Set", {
          kit: {
            components: [{ choices: [{ variantId: chair.variantId, quantity: quantity("1") }] }],
            pricing: { _tag: "Listed" },
          },
        });
        const centres = yield* WorkCentres.WorkCentres;
        const old = yield* newCentre("OLD");
        yield* centres.archive(old);
        const from = (component: Partial<ConfigurableProduct.ComponentEffect>) =>
          products.update(model.id, {
            effects: {
              components: [
                {
                  variantId: parts.leg,
                  quantity: { _tag: "Value", value: decimal("1") },
                  unit: unit("EA"),
                  ...component,
                },
              ],
            },
          });
        const refusals = yield* Effect.forEach(
          [
            products.create(input),
            products.create({ ...input, productId: chair.id }),
            products.create({ ...input, productId: set.id }),
            products.update(model.id, { operations: [] }),
            products.update(model.id, { groups, operations: [{ code: "CUT", workCentreId: old }] }),
            products.update(model.id, {
              operations: Array.map(input.operations, (each) => ({ ...each, workCentreId: old })),
            }),
            from({ unit: unit("KGM") }),
            from({ variantId: Product.VariantId.make(productId) }),
            products.update(model.id, { skuPrefix: Option.none() }, 7),
          ],
          (call) => refusalOf(call),
          { concurrency: 1 },
        );
        expect(refusals).toEqual([
          "AlreadyExists",
          "configurator.not-manufacturable",
          "configurator.kit",
          "ValidationError",
          "ValidationError",
          "configurator.work-centre",
          "catalogue.undefined-conversion",
          "NotFound",
          "ConcurrencyConflict",
        ]);
        expect(Audit.isArchived(yield* products.archive(model.id))).toBe(true);
        const configurator = yield* Configurator.Configurator;
        expect(yield* refusalOf(configurator.check({ productId, choices: [] }))).toBe("NotFound");
        yield* products.restore(model.id);
        expect((yield* products.find({ eq: { productId } })).items).toHaveLength(1);
      }).pipe(inCompany),
    );

    it.effect("refuses choices with the reason for each, and keeps nothing", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const configurator = yield* Configurator.Configurator;
        const { productId } = yield* newDesk();
        const choices: Choice.Choices = [
          { group: "top", options: ["glass"] },
          { group: "extras", options: ["drawer"] },
        ];
        const checked = yield* configurator.check({ productId, choices, pricing });
        expect(checked.problems).toHaveLength(2);
        expect(checked.quote).toEqual(Option.none());
        const refused = yield* Effect.flip(configurator.configure({ productId, choices }));
        expect("issues" in refused && refused.issues).toMatchObject([
          { path: ["choices", "legs"], message: "A glass top needs steel legs" },
          { path: ["choices", "extras", "drawer"], message: "A drawer can't hang from glass" },
        ]);
        expect((yield* configurator.find({})).items).toEqual([]);
      }).pipe(inCompany),
    );

    it.effect("makes choices a variant with a price, a bill and a routing, once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const configurator = yield* Configurator.Configurator;
        const products = yield* Products.Products;
        const { productId } = yield* newDesk();
        const input = { productId, choices: glassDesk, pricing };
        // 300 for the desk, 200 for each of 1.08 square metres, and 80 for the legs.
        const before = yield* asKim(configurator.check(input));
        expect(totalOf(before.quote)).toEqual(["596 AUD"]);
        const made = yield* asKim(configurator.configure(input));
        expect(totalOf(made.quote)).toEqual(["596 AUD"]);
        expect(
          Array.flatMap(Option.toArray(made.quote), ({ lines }) =>
            Array.flatMap(lines, ({ steps }) =>
              Array.flatMap(steps, ({ kind, text }) => (kind === "option" ? [text] : [])),
            ),
          ),
        ).toEqual(["Top Glass: 216 AUD a EA", "Legs Steel: 80 AUD a EA"]);
        expect(made.configuration.description).toBe(
          "Width 1800 mm, Depth 600 mm, Top Glass, Legs Steel",
        );
        expect(componentsOf(made.billOfMaterials)).toEqual(["6 EA", "1.08 MTK"]);
        expect(Option.map(made.billOfMaterials, ({ status }) => status)).toEqual(
          Option.some("active"),
        );
        expect(
          Option.map(made.routing, ({ status, operations }) => [
            status,
            ...Array.map(operations, ({ code }) => code),
          ]),
        ).toEqual(Option.some(["active", "CUT", "POLISH", "ASSEMBLE"]));

        const again = yield* configurator.configure({
          productId,
          choices: [...Array.reverse(glassDesk), { group: "depth", value: decimal("600.0") }],
        });
        expect(again.configuration).toEqual(made.configuration);
        const { variants } = yield* products.get(productId);
        expect(Array.map(variants, ({ sku }) => Option.getOrElse(sku, () => "none"))).toEqual([
          "none",
          expect.stringMatching(/^DESK-[0-9A-F]{10}$/),
        ]);
        expect(Array.map(yield* takeEvents(ConfigurationEvent), ({ type }) => type)).toEqual([
          "configurator.configuration.created",
          "configurator.configuration.specified",
        ]);
      }).pipe(inCompany),
    );

    it.effect("gives two people who choose the same at once the same variant", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const configurator = yield* Configurator.Configurator;
        const { productId } = yield* newDesk();
        const both = yield* Effect.all(
          Array.makeBy(3, () => configurator.configure({ productId, choices: glassDesk })),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(
          Array.dedupe(Array.map(both, ({ configuration }) => configuration.variantId)),
        ).toHaveLength(1);
        expect((yield* configurator.find({})).items).toHaveLength(1);
      }).pipe(inCompany),
    );

    it.effect("follows a change of the model, and has the next revision take over", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const configurator = yield* Configurator.Configurator;
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const models = yield* ConfigurableProducts.ConfigurableProducts;
        const catalogue = yield* Pricing.Pricing;
        const { productId, parts, model } = yield* newDesk();
        const input = { productId, choices: glassDesk };
        const { configuration } = yield* configurator.configure(input);
        const priceOf = (variantId: Product.VariantId) =>
          catalogue.quote({ ...pricing, lines: [{ variantId, quantity: quantity("1") }] });

        // Options come to nothing now, and every desk is two steel legs, which take no work.
        yield* models.update(model.id, {
          groups: Array.map(desk(parts).groups, (group): ConfigurableProduct.Group =>
            Predicate.isTagged(group, "Number")
              ? group
              : {
                  ...group,
                  options: Array.map(group.options, ({ code, name: called }) => ({
                    code,
                    name: called,
                  })),
                },
          ),
          effects: {
            prices: [{ name: "Steel", amounts: [money("5")] }],
            components: [
              {
                variantId: parts.leg,
                quantity: { _tag: "Value", value: decimal("2") },
                unit: unit("EA"),
              },
            ],
          },
          operations: [],
        });
        expect(
          Array.map((yield* priceOf(configuration.variantId)).lines, ({ total }) => show(total)),
        ).toEqual(["305 AUD"]);
        const next = yield* configurator.configure(input);
        expect(next.configuration.variantId).toBe(configuration.variantId);
        expect(Option.map(next.billOfMaterials, ({ revision }) => revision)).toEqual(
          Option.some(2),
        );
        expect(componentsOf(next.billOfMaterials)).toEqual(["2 EA"]);
        expect(next.routing).toEqual(Option.none());
        const { items } = yield* bills.find({ eq: { variantId: configuration.variantId } });
        expect(items).toHaveLength(2);

        // Glass is not offered any more.
        yield* models.update(model.id, {
          rules: [{ _tag: "Excludes", group: "top", options: ["glass"], reason: "No more glass" }],
        });
        expect(yield* refusalOf(priceOf(configuration.variantId))).toBe(
          "configurator.no-longer-offered",
        );
        expect(yield* refusalOf(configurator.configure(input))).toBe("ValidationError");
      }).pipe(inCompany),
    );
  });

  layer(servicesOn(database, []), { buildPerTest: true })(
    `the configurator, ${name}, in a host that did not let it ask`,
    (it) => {
      it.effect("says that it can't work, not that the person may not", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const products = yield* ConfigurableProducts.ConfigurableProducts;
          const { productId, parts } = yield* newParts();
          expect(yield* refusalOf(products.create({ productId, ...desk(parts) }))).toBe(
            "Unavailable",
          );
        }).pipe(inCompany),
      );
    },
  );
};
