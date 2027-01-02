import { expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { Customer, type Page, PaymentNetworkError } from "@thomasfosterau/effect-biz/Payments";

const customer = (id: string) =>
  new Customer.Customer({
    id,
    email: Option.none(),
    name: Option.none(),
    phone: Option.none(),
    description: Option.none(),
    metadata: {},
    created: 0,
    livemode: false,
  });

const down = new PaymentNetworkError({ message: "down" });

const pages = HashMap.make<ReadonlyArray<readonly [string, Page<Customer.Customer>]>>(
  ["first", { data: [customer("a"), customer("b")], hasMore: true, nextCursor: Option.some("b") }],
  ["b", { data: [], hasMore: true, nextCursor: Option.some("c") }],
  // A cursor beside `hasMore: false` names no page.
  ["c", { data: [customer("d")], hasMore: false, nextCursor: Option.some("d") }],
);

/** Customers in three pages, the second of them empty; `failing` is the cursor whose page fails. */
const paged = (asked: Ref.Ref<ReadonlyArray<Customer.ListParams>>, failing?: string) =>
  Effect.provideService(
    Customer.Customers,
    Customer.Customers.of({
      create: () => Effect.fail(down),
      retrieve: () => Effect.fail(down),
      update: () => Effect.fail(down),
      del: () => Effect.fail(down),
      list: (params = {}) => {
        const { startingAfter = "first" } = params;
        return Effect.andThen(
          Ref.update(asked, (before) => [...before, params]),
          startingAfter === failing
            ? Effect.fail(down)
            : Effect.orDie(Effect.fromOption(HashMap.get(pages, startingAfter))),
        );
      },
    }),
  );

it.effect("streams every page with the same params, until one has no more", () =>
  Effect.gen(function* () {
    const asked = yield* Ref.make<ReadonlyArray<Customer.ListParams>>([]);
    const found = yield* Customer.stream({ email: "a@example.com", limit: 2 }).pipe(
      Stream.runCollect,
      paged(asked),
    );
    expect(found.map(({ id }) => id)).toEqual(["a", "b", "d"]);
    expect(yield* Ref.get(asked)).toEqual([
      { email: "a@example.com", limit: 2 },
      { email: "a@example.com", limit: 2, startingAfter: "b" },
      { email: "a@example.com", limit: 2, startingAfter: "c" },
    ]);
  }),
);

it.effect("asks for no page whose items are not taken", () =>
  Effect.gen(function* () {
    const asked = yield* Ref.make<ReadonlyArray<Customer.ListParams>>([]);
    yield* Customer.stream().pipe(Stream.take(2), Stream.runDrain, paged(asked));
    expect(yield* Ref.get(asked)).toHaveLength(1);
  }),
);

it.effect("fails with a page's error, after the items before it", () =>
  Effect.gen(function* () {
    const asked = yield* Ref.make<ReadonlyArray<Customer.ListParams>>([]);
    const seen = yield* Ref.make<ReadonlyArray<string>>([]);
    const error = yield* Customer.stream().pipe(
      Stream.runForEach(({ id }) => Ref.update(seen, (before) => [...before, id])),
      paged(asked, "b"),
      Effect.flip,
    );
    expect(error).toBe(down);
    expect(yield* Ref.get(seen)).toEqual(["a", "b"]);
  }),
);
