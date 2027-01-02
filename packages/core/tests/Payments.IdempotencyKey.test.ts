import { describe, expect, expectTypeOf } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HashSet from "effect/HashSet";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import {
  IdempotencyKey,
  Customer,
  CheckoutSession,
  PaymentIntent,
  Price,
  Product,
  Refund,
  Subscription,
  BillingPortal,
  PaymentInvalidRequestError,
} from "@thomasfosterau/effect-biz/Payments";

const decodes = Schema.is(IdempotencyKey.IdempotencyKey);

describe("IdempotencyKey", () => {
  it.effect("generates a valid, distinct key each time it runs", () =>
    Effect.gen(function* () {
      const keys = yield* Effect.forEach(Array.range(1, 50), () => IdempotencyKey.generate, {
        concurrency: 1,
      });
      Array.forEach(keys, (key) => {
        expect(key).toMatch(/^[0-9a-f-]{36}$/);
        expect(decodes(key)).toBe(true);
      });
      expect(HashSet.size(HashSet.fromIterable(keys))).toBe(50);
    }),
  );

  it.effect("draws the key from the SecureRandom in the context", () =>
    Effect.gen(function* () {
      const fixed = SecureRandom.make((size) => new Uint8Array(size).fill(0xab));
      const key = yield* Effect.provideService(
        IdempotencyKey.generate,
        SecureRandom.SecureRandom,
        fixed,
      );
      expect(key).toBe("abababab-abab-4bab-abab-abababababab");
    }),
  );

  it("accepts 1 to 64 characters of A-Z a-z 0-9 _ -", () => {
    Array.forEach(["a", "order_42", "Order-42", "x".repeat(64), "0123456789_-ABCxyz"], (ok) => {
      expect(decodes(ok)).toBe(true);
    });
  });

  it("rejects anything else", () => {
    Array.forEach(
      ["", "x".repeat(65), "has space", "slash/slash", "dot.dot", "naïve", "a\nb"],
      (bad) => {
        expect(decodes(bad)).toBe(false);
      },
    );
  });

  it.effect("validate passes none through, passes a good key, and refuses a bad one", () =>
    Effect.gen(function* () {
      expect(yield* IdempotencyKey.validate()).toEqual(Option.none());
      expect(yield* IdempotencyKey.validate("order-42")).toEqual(Option.some("order-42"));
      const bads = ["", "x".repeat(65), "bad key"];
      const errors = yield* Effect.forEach(
        bads,
        (bad) => Effect.flip(IdempotencyKey.validate(bad)),
        {
          concurrency: 1,
        },
      );
      Array.forEach(errors, (error) => {
        expect(error).toBeInstanceOf(PaymentInvalidRequestError);
        expect(error).toMatchObject({ param: Option.some("idempotencyKey") });
      });
      // The refused value is not echoed back (every message contains "").
      const echoed = Array.filter(
        Array.zip(bads, errors),
        ([bad, error]) => bad !== "" && error.message.includes(bad),
      );
      expect(echoed).toEqual([]);
    }),
  );

  it("make throws on a bad shape", () => {
    expect(() => IdempotencyKey.IdempotencyKey.make("bad key")).toThrow("Schema validation failed");
  });
});

describe("where the neutral key is accepted (type level)", () => {
  type Key = IdempotencyKey.IdempotencyKey;

  it("is an optional branded key on every create and confirm operation", () => {
    expectTypeOf<Required<Customer.CreateParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    expectTypeOf<Required<Product.CreateParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    expectTypeOf<Required<Price.CreateParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    expectTypeOf<Required<PaymentIntent.CreateParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    expectTypeOf<Required<PaymentIntent.ConfirmParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    expectTypeOf<Required<Subscription.CreateParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    expectTypeOf<Required<Refund.CreateParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    expectTypeOf<Required<CheckoutSession.CreateParams>["idempotencyKey"]>().toEqualTypeOf<Key>();
    // Optional: a call without a key compiles.
    expectTypeOf<{ email: string }>().toExtend<Customer.CreateParams>();
    expectTypeOf<Record<string, never>>().toExtend<PaymentIntent.ConfirmParams>();
  });

  it("is not a plain string", () => {
    expectTypeOf<string>().not.toExtend<IdempotencyKey.IdempotencyKey>();
    expectTypeOf<{ idempotencyKey: string }>().not.toExtend<Customer.CreateParams>();
  });

  it("is not accepted by the cancel operations", () => {
    // `Subscription.cancel` and `PaymentIntent.cancel` take the id and nothing else:
    // not every provider can honour a key there (PayPal, a former provider, could
    // not), and a dropped key is worse than none.
    expectTypeOf(Subscription.cancel).parameters.toEqualTypeOf<[id: string]>();
    expectTypeOf(PaymentIntent.cancel).parameters.toEqualTypeOf<[id: string]>();
    expectTypeOf<Subscription.Subscriptions["Service"]["cancel"]>().parameters.toEqualTypeOf<
      [id: string]
    >();
    expectTypeOf<PaymentIntent.PaymentIntents["Service"]["cancel"]>().parameters.toEqualTypeOf<
      [id: string]
    >();
  });

  it("is not accepted by updates, which are set-semantics and repeatable", () => {
    expectTypeOf<"idempotencyKey">().not.toExtend<keyof Customer.UpdateParams>();
    expectTypeOf<"idempotencyKey">().not.toExtend<keyof Product.UpdateParams>();
    expectTypeOf<"idempotencyKey">().not.toExtend<keyof Price.UpdateParams>();
    expectTypeOf<"idempotencyKey">().not.toExtend<keyof PaymentIntent.UpdateParams>();
    expectTypeOf<"idempotencyKey">().not.toExtend<keyof Subscription.UpdateParams>();
    expectTypeOf<"idempotencyKey">().not.toExtend<keyof Refund.UpdateParams>();
  });

  it("is not accepted by the billing portal, which is not a repeat-sensitive write", () => {
    expectTypeOf<"idempotencyKey">().not.toExtend<keyof BillingPortal.CreateParams>();
  });
});
