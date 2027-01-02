import * as Auth from "@thomasfosterau/effect-auth";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";
import * as Catalogue from "../src/catalogue/Catalogue.ts";
import * as LookUp from "../src/LookUp.ts";
import { as } from "../../core/tests/catalogue/fixtures.ts";
import { newProduct, newSupplier, servicesOver } from "./catalogue/fixtures.ts";
import { storesIn } from "./catalogue/sql.ts";
import { sqlite } from "./databases.ts";

const { eq, isType, permit } = Auth.Policy;
const user = (name: string) => eq(Auth.Entity.ref("User", name));

/** Ana does everything; Lee keeps suppliers' terms, and sees no party. */
const staff = [
  permit({ id: "ana-does-everything", principal: user("ana") }),
  permit({
    id: "lee-keeps-terms",
    principal: user("lee"),
    resource: isType(SupplierProducts.actions.entityType),
  }),
];

/** How a call ends for Lee. */
const ends = <A, E extends { readonly _tag: string }, R>(self: Effect.Effect<A, E, R>) =>
  as("lee")(Effect.match(self, { onSuccess: () => "done", onFailure: ({ _tag }) => _tag }));

/** What Lee gets for new terms, and for a look at the supplier. */
const asked = Effect.fn("asked")(function* () {
  const terms = yield* SupplierProducts.SupplierProducts;
  const parties = yield* Parties.Parties;
  const { variantId } = yield* as("ana")(newProduct("Bolt"));
  const supplierId = yield* as("ana")(newSupplier("Bolts Direct"));

  return [
    yield* ends(terms.create({ supplierId, variantId })),
    yield* ends(parties.get(supplierId)),
  ];
});

const stores = storesIn(sqlite.database);

layer(servicesOver(stores, [...staff, ...LookUp.policies([Catalogue.lookUp])]))(
  "a module that may look up another's records",
  (it) => {
    it.effect("asks no more of who uses it than their own command", () =>
      Effect.map(asked(), (results) => expect(results).toEqual(["done", "Forbidden"])),
    );
  },
);

layer(servicesOver(stores, staff))("a module that no policy lets look up another's", (it) => {
  it.effect("is unavailable, not forbidden to who uses it", () =>
    Effect.map(asked(), (results) => expect(results).toEqual(["Unavailable", "Forbidden"])),
  );
});
