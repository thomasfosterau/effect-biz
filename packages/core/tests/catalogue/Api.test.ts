/** What the HTTP and RPC surfaces do: one flow through each, over the same services. */
import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Attribute from "../../src/catalogue/Attribute.ts";
import { clients, host, HostApi, rpcs, sendRpc, signIn, user } from "./Api.fixtures.ts";
import {
  as,
  AUD,
  day,
  decimal,
  money,
  newSupplier,
  percent,
  quantity,
  show,
  stocked,
  unit,
} from "./fixtures.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

/** What JSON:API wraps around every resource, the same in every document. */
const ENVELOPE = HashSet.make("links", "jsonapi", "included", "relationships");

const isList = Schema.is(Schema.Array(Schema.Json));
const isRecord: (value: Schema.Json) => value is Schema.JsonObject = Schema.is(
  Schema.Record(Schema.String, Schema.Json),
);

/** A document without {@link ENVELOPE}, which would be nearly all of it. */
const withoutEnvelope = (value: Schema.Json): Schema.Json => {
  if (isList(value)) return Array.map(value, withoutEnvelope);
  return isRecord(value)
    ? Record.map(
        Record.filter(value, (_, key) => !HashSet.has(ENVELOPE, key)),
        withoutEnvelope,
      )
    : value;
};

const { paths, tags, components } = OpenApi.fromApi(HostApi);

const headers = {};
const at = (version: number) => ({ payload: { meta: { version } } });
const today = day("2026-07-15");
const rollInput = {
  code: unit("ROLL"),
  name: "Roll",
  category: "count",
  factor: decimal("1"),
  decimals: 0,
} as const;

/** Runs calls in order, and gives what each answers. */
const inOrder = <A, E, R>(calls: ReadonlyArray<Effect.Effect<A, E, R>>) =>
  Effect.all(calls, { concurrency: 1 });

describe("the contract", () => {
  it("is this OpenAPI document", () => {
    expect(withoutEnvelope(decodeJson(encodeJson({ paths, tags, components })))).toMatchSnapshot();
  });

  it("offers the same commands on both surfaces", () => {
    const http = Array.flatMap(Record.values(paths), ({ get, post, patch }) =>
      Array.map(
        Array.filter([get, post, patch], Predicate.isNotUndefined),
        ({ operationId }) => operationId,
      ),
    );
    // RPC has the one list; HTTP has a search for what does not fit its URL.
    expect(http.toSorted()).toEqual(
      [...rpcs.requests.keys(), "catalogue.product.search"].toSorted(),
    );
  });
});

layer(host, { buildPerTest: true })("the catalogue over HTTP", (it) => {
  it.effect("keeps units, categories and attributes", () =>
    Effect.gen(function* () {
      const { catalogue } = (yield* clients).http;
      yield* signIn(user("ana"));
      const { data: roll } = yield* catalogue["unit.create"]({
        headers,
        payload: { data: { type: "units", attributes: rollInput } },
      });
      const taken = yield* Effect.flip(
        catalogue["unit.create"]({
          headers,
          payload: { data: { type: "units", attributes: rollInput } },
        }),
      );
      expect(taken._tag).toBe("AlreadyExists");
      const ofRoll = { params: { id: roll.id } };
      const steps = yield* inOrder([
        catalogue["unit.update"]({
          ...ofRoll,
          payload: {
            data: {
              type: "units",
              id: roll.id,
              attributes: { name: "Full roll" },
              meta: { version: 1 },
            },
          },
        }),
        catalogue["unit.archive"]({ ...ofRoll, ...at(2) }),
        catalogue["unit.restore"]({ ...ofRoll, ...at(3) }),
      ]);
      expect(Array.map(steps, ({ data }) => data.meta?.version)).toEqual([2, 3, 4]);
      const found = yield* catalogue["unit.list"]({ query: { searchText: "full" } });
      expect(Array.map(found.data, ({ attributes }) => attributes.code)).toEqual(["ROLL"]);
      const { units } = (yield* catalogue["unit.all"]({})).meta;
      expect(Array.map(units, ({ code }) => code)).toEqual(expect.arrayContaining(["ROLL", "KGM"]));
      const converted = yield* catalogue["unit.convert"]({
        payload: { meta: { quantity: quantity("2", "KGM"), to: unit("GRM") } },
      });
      expect(show(converted.meta.quantity)).toBe("2000 GRM");

      const { data: home } = yield* catalogue["category.create"]({
        headers,
        payload: { data: { type: "product-categories", attributes: { name: "Home" } } },
      });
      const cycle = yield* Effect.flip(
        catalogue["category.update"]({
          params: { id: home.id },
          payload: {
            data: {
              type: "product-categories",
              id: home.id,
              attributes: { parentId: Option.some(home.id) },
              meta: { version: 1 },
            },
          },
        }),
      );
      expect(cycle._tag).toBe("BusinessRuleViolation");

      const { data: size } = yield* catalogue["attribute.create"]({
        headers,
        payload: {
          data: {
            type: "product-attributes",
            attributes: { name: "Size", values: [{ code: "S", name: "Small" }] },
          },
        },
      });
      const mixed = yield* Effect.flip(
        catalogue["attribute.update"]({
          params: { id: size.id },
          payload: {
            data: {
              type: "product-attributes",
              id: Attribute.AttributeId.make(roll.id),
              attributes: { name: "Sizes" },
              meta: { version: 1 },
            },
          },
        }),
      );
      expect(mixed._tag).toBe("ValidationError");
    }).pipe(as("ana")),
  );

  it.effect("takes a product from its variants to a quote", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const { catalogue, pricing } = http;
      const supply = http["supplier-products"];
      yield* signIn(user("ana"));
      const { data: size } = yield* catalogue["attribute.create"]({
        headers,
        payload: {
          data: {
            type: "product-attributes",
            attributes: {
              name: "Size",
              values: [
                { code: "S", name: "Small" },
                { code: "L", name: "Large" },
              ],
            },
          },
        },
      });
      const { data: clothes } = yield* catalogue["category.create"]({
        headers,
        payload: { data: { type: "product-categories", attributes: { name: "Clothes" } } },
      });
      const { data: shirts } = yield* catalogue["category.create"]({
        headers,
        payload: {
          data: {
            type: "product-categories",
            attributes: { name: "Shirts", parentId: clothes.id },
          },
        },
      });
      const { data: tee } = yield* catalogue["product.create"]({
        headers,
        payload: {
          data: {
            type: "products",
            attributes: {
              name: "Tee",
              kind: "stocked",
              baseUnit: unit("EA"),
              skuPrefix: "TEE",
              categoryId: shirts.id,
              axes: [{ attributeId: size.id, values: ["S"] }],
            },
          },
        },
      });
      const params = { id: tee.id };
      const { data: wider } = yield* catalogue["product.generate-variants"]({
        params,
        payload: {
          meta: { axes: [{ attributeId: size.id, values: ["S", "L"] }], version: 1 },
        },
      });
      const large = yield* Effect.fromOption(Array.last(wider.attributes.variants));
      yield* catalogue["product.update-variant"]({
        params: { ...params, variantId: large.id },
        payload: { meta: { sku: Option.some("TEE-XL"), version: 2 } },
      });
      yield* catalogue["product.activate"]({ params, ...at(3) });

      const listed = yield* inOrder([
        catalogue["product.list"]({ query: { sku: "tee-xl" } }),
        catalogue["product.list"]({ query: { within: clothes.id } }),
        catalogue["product.list"]({ query: { filter: Filter.eq("status", "draft") } }),
        catalogue["product.list"]({ query: { barcode: "9300675024235" } }),
      ]);
      expect(Array.map(listed, ({ data }) => data.length)).toEqual([1, 1, 0, 0]);
      const searched = yield* catalogue["product.search"]({
        payload: {
          meta: {
            query: { search: "tee" },
            page: {},
            holding: { option: { attributeId: size.id, value: "L" } },
          },
        },
      });
      expect(Array.map(searched.data, ({ id }) => id)).toEqual([tee.id]);

      const { data: gift } = yield* catalogue["product.create"]({
        headers,
        payload: {
          data: {
            type: "products",
            attributes: {
              name: "Gift box",
              kind: "kit",
              baseUnit: unit("EA"),
              kit: {
                components: [{ choices: [{ variantId: large.id, quantity: quantity("2") }] }],
                pricing: { _tag: "Components", discount: percent("0") },
              },
            },
          },
        },
      });
      const boxed = yield* Effect.fromOption(Array.head(gift.attributes.variants));
      yield* catalogue["product.activate"]({ params: { id: gift.id }, ...at(1) });
      yield* stocked(large.id, "7");
      const exploded = yield* catalogue["product.explode-kit"]({
        payload: { meta: { variantId: boxed.id, quantity: quantity("3") } },
      });
      expect(Array.map(exploded.meta.lines, (line) => show(line.quantity))).toEqual(["6 EA"]);
      const { available } = (yield* catalogue["product.kit-availability"]({
        payload: { meta: { variantId: boxed.id } },
      })).meta;
      expect(available).toEqual(Option.some(decimal("3")));

      const supplierId = yield* newSupplier("Ace");
      const { data: terms } = yield* supply["supplier-product.create"]({
        headers,
        payload: {
          data: {
            type: "supplier-products",
            attributes: {
              supplierId,
              variantId: large.id,
              unit: unit("EA"),
              prices: [{ price: money("4"), validity: {} }],
            },
          },
        },
      });
      const offers = yield* supply["supplier-product.offers"]({
        payload: {
          meta: { variantId: large.id, quantity: quantity("5"), currency: AUD, on: today },
        },
      });
      expect(Array.map(offers.meta.offers, ({ total }) => show(total))).toEqual(["20 AUD"]);
      const sellers = yield* supply["supplier-product.for-variant"]({
        params: { id: large.id },
        query: {},
      });
      expect(Array.map(sellers.data, ({ id }) => id)).toEqual([terms.id]);

      const { data: retail } = yield* pricing["price-list.create"]({
        headers,
        payload: {
          data: {
            type: "price-lists",
            attributes: { name: "Retail", currency: AUD, isTaxInclusive: false },
          },
        },
      });
      yield* pricing["price-list-item.create"]({
        headers,
        payload: {
          data: {
            type: "price-list-items",
            attributes: {
              priceListId: retail.id,
              targetKind: "product",
              targetId: tee.id,
              unit: unit("EA"),
              breaks: [{ from: decimal("0"), pricing: { _tag: "Fixed", price: money("10") } }],
            },
          },
        },
      });
      yield* pricing["discount-rule.create"]({
        headers,
        payload: {
          data: {
            type: "discount-rules",
            attributes: {
              name: "Opening",
              level: "line",
              effect: { _tag: "Percentage", percentage: percent("10") },
              isStackable: true,
            },
          },
        },
      });
      const { meta } = yield* pricing.quote({
        payload: {
          meta: {
            currency: AUD,
            on: today,
            lines: [
              { variantId: large.id, quantity: quantity("2") },
              { variantId: boxed.id, quantity: quantity("1") },
            ],
          },
        },
      });
      expect(Array.map(meta.lines, ({ total }) => show(total))).toEqual(["18 AUD", "18 AUD"]);
      const nothing = yield* Effect.flip(
        pricing.quote({
          payload: {
            meta: {
              currency: AUD,
              on: today,
              isTaxInclusive: true,
              lines: [{ variantId: large.id, quantity: quantity("2") }],
            },
          },
        }),
      );
      expect(nothing).toMatchObject({ code: "catalogue.no-price" });
    }).pipe(as("ana")),
  );

  it.effect("refuses who may not, and a misspelt field", () =>
    Effect.gen(function* () {
      const { catalogue } = (yield* clients).http;
      yield* signIn(user("lee"));
      const denied = yield* Effect.flip(catalogue["product.list"]({ query: {} }));
      expect(denied._tag).toBe("Forbidden");
      yield* signIn(user("ana"));
      const send = (holding: Schema.JsonObject) =>
        sendRpc("catalogue.product.list", { query: {}, page: {}, holding });
      expect(yield* send({ skus: ["TEE"] })).toContain('"Success"');
      const refused = yield* send({ sku: ["TEE"] });
      expect(refused).toContain("sku");
      expect(refused).not.toContain('"Success"');
    }).pipe(as("ana")),
  );
});
