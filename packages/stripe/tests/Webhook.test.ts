import { describe, expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Webhook from "../src/Webhook.ts";
import { StripeService } from "../src/Webhook.ts";
import { SignatureVerificationError } from "@thomasfosterau/effect-biz/Payments";
import { Stripe } from "stripe";
import { DISTILLED_API_VERSION } from "../src/StripePayments.ts";
import { reachableFrom } from "./support.ts";

/** A test event's body: the event serialised as `JSON.stringify` does. */
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const mockStripe = new Stripe("sk_test_mock", {
  apiVersion: DISTILLED_API_VERSION,
});

const testLayer = Layer.succeed(StripeService, mockStripe);

// `excludeTestServices`: the SDK-based verifiers read the real wall clock, so the tests that
// sign with `Clock` (the default timestamp, "an hour ago") must share it, not `TestClock`.
layer(testLayer, { excludeTestServices: true })("Webhook", (it) => {
  describe("constructEvent", () => {
    it.effect("should construct event with valid signature", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
          data: { object: { id: "pi_test" } },
        });
        const secret = Redacted.make("whsec_test_secret");

        const program = Effect.fn("program")(function* () {
          // Generate test signature
          const signature = yield* Webhook.generateTestHeaderString(payload, secret);

          // Verify signature and construct event
          const event = yield* Webhook.constructEvent(payload, signature, secret);

          return event;
        });

        const result = yield* program();

        expect(result).toBeDefined();
        expect(result.type).toBe("payment_intent.succeeded");
      }),
    );

    it.effect("should fail with invalid signature", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
          data: { object: { id: "pi_test" } },
        });
        const secret = Redacted.make("whsec_test_secret");
        const invalidSignature = "t=1234567890,v1=invalid_signature";

        const program = Webhook.constructEvent(payload, invalidSignature, secret);

        const result = yield* program.pipe(Effect.flip);

        expect(result).toBeInstanceOf(SignatureVerificationError);
        expect(result._tag).toBe("SignatureVerificationError");
      }),
    );

    it.effect("should fail with wrong secret", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
          data: { object: { id: "pi_test" } },
        });
        const secret = Redacted.make("whsec_test_secret");
        const wrongSecret = Redacted.make("whsec_wrong_secret");

        const program = Effect.fn("program")(function* () {
          const signature = yield* Webhook.generateTestHeaderString(payload, secret);
          return yield* Webhook.constructEvent(payload, signature, wrongSecret);
        });

        const result = yield* program().pipe(Effect.flip);

        expect(result).toBeInstanceOf(SignatureVerificationError);
      }),
    );

    it.effect("should work with Buffer payload", () =>
      Effect.gen(function* () {
        const payloadString = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
          data: { object: { id: "pi_test" } },
        });
        const payload = Buffer.from(payloadString, "utf8");
        const secret = Redacted.make("whsec_test_secret");

        const program = Effect.fn("program")(function* () {
          const signature = yield* Webhook.generateTestHeaderString(payload, secret);
          const event = yield* Webhook.constructEvent(payload, signature, secret);

          return event;
        });

        const result = yield* program();

        expect(result).toBeDefined();
        expect(result.type).toBe("payment_intent.succeeded");
      }),
    );

    it.effect("should respect tolerance parameter", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
          data: { object: { id: "pi_test" } },
        });
        const secret = Redacted.make("whsec_test_secret");

        const program = Effect.fn("program")(function* () {
          const veryOldTimestamp = Math.floor((yield* Clock.currentTimeMillis) / 1000) - 3600; // 1 hour ago
          const signature = yield* Webhook.generateTestHeaderString(
            payload,
            secret,
            veryOldTimestamp,
          );

          // Should fail with default tolerance (300 seconds)
          const failedEffect = Effect.flip(Webhook.constructEvent(payload, signature, secret));
          const error = yield* failedEffect;
          expect(error).toBeInstanceOf(SignatureVerificationError);

          // Should succeed with large tolerance
          const event = yield* Webhook.constructEvent(
            payload,
            signature,
            secret,
            7200, // 2 hours
          );

          return event;
        });

        const result = yield* program();

        expect(result).toBeDefined();
        expect(result.type).toBe("payment_intent.succeeded");
      }),
    );
  });

  describe("constructEventAsync", () => {
    it.effect("should construct event with valid signature (async)", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
          data: { object: { id: "pi_test" } },
        });
        const secret = Redacted.make("whsec_test_secret");

        const program = Effect.fn("program")(function* () {
          const signature = yield* Webhook.generateTestHeaderStringAsync(payload, secret);
          const event = yield* Webhook.constructEventAsync(payload, signature, secret);

          return event;
        });

        const result = yield* program();

        expect(result).toBeDefined();
        expect(result.type).toBe("payment_intent.succeeded");
      }),
    );

    it.effect("should fail with invalid signature (async)", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
          data: { object: { id: "pi_test" } },
        });
        const secret = Redacted.make("whsec_test_secret");
        const invalidSignature = "t=1234567890,v1=invalid_signature";

        const program = Webhook.constructEventAsync(payload, invalidSignature, secret);

        const result = yield* program.pipe(Effect.flip);

        expect(result).toBeInstanceOf(SignatureVerificationError);
      }),
    );
  });

  // Both SDK-based paths read a tolerance as `verify` does; the SDK itself
  // would skip the timestamp check for every one of the refused values.
  describe.each([
    { name: "constructEvent", construct: Webhook.constructEvent },
    { name: "constructEventAsync", construct: Webhook.constructEventAsync },
  ])("$name timestamp check", ({ construct }) => {
    const payload = toJson({ id: "evt_test", type: "payment_intent.succeeded" });
    const secret = Redacted.make("whsec_test_secret");
    const nowSeconds = Effect.map(Clock.currentTimeMillis, (millis) => Math.floor(millis / 1000));
    const signedAt = (offset: number) =>
      Effect.gen(function* () {
        const timestamp = (yield* nowSeconds) + offset;
        return yield* Webhook.generateTestHeaderString(payload, secret, timestamp);
      });
    const refusal = (offset: number, tolerance?: number | "unchecked") =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          construct(payload, yield* signedAt(offset), secret, tolerance),
        );

        return error.message;
      });

    it.effect.each([Number.NaN, Infinity, -Infinity, -1])(
      "refuses an unusable tolerance (%s), even for a fresh signature",
      (tolerance) =>
        Effect.gen(function* () {
          expect(yield* refusal(0, tolerance)).toBe(Webhook.INVALID_TOLERANCE_MESSAGE);
        }),
    );

    it.effect("refuses a stale or future-dated signature", () =>
      Effect.gen(function* () {
        expect(yield* refusal(-3600)).toBe(Webhook.OUTSIDE_TOLERANCE_MESSAGE);
        expect(yield* refusal(3600)).toBe(Webhook.OUTSIDE_TOLERANCE_MESSAGE);
        expect(yield* refusal(-3600, 0)).toBe(Webhook.OUTSIDE_TOLERANCE_MESSAGE);
      }),
    );

    it.effect("skips only the timestamp check when unchecked", () =>
      Effect.gen(function* () {
        const header = yield* signedAt(-3600);
        const event = yield* construct(payload, header, secret, "unchecked");
        expect(event.type).toBe("payment_intent.succeeded");
        const error = yield* Effect.flip(construct(`${payload} `, header, secret, "unchecked"));
        expect(error.message).toBe(Webhook.SIGNATURE_MISMATCH_MESSAGE);
      }),
    );

    it.effect("refuses a blank secret", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          construct(payload, yield* signedAt(0), Redacted.make(" \n")),
        );
        expect(error.message).toBe(Webhook.SIGNATURE_UNAVAILABLE_MESSAGE);
      }),
    );

    it.effect("refuses a stale delivery whose header hides its timestamp behind a fresh one", () =>
      Effect.gen(function* () {
        // The SDK's parser takes the last `t=` and reads `123x` as 123.
        const stale = yield* signedAt(-3600);
        const header = `t=${yield* nowSeconds},${stale.replace(",", "x,")}`;
        const error = yield* Effect.flip(construct(payload, header, secret));
        expect(error.message).toBe(Webhook.SIGNATURE_MISMATCH_MESSAGE);
      }),
    );
  });

  describe("generateTestHeaderString", () => {
    it.effect("should generate valid test header", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
        });
        const secret = Redacted.make("whsec_test_secret");

        const program = Webhook.generateTestHeaderString(payload, secret);

        const result = yield* program;

        expect(result).toBeDefined();
        expect(result).toBeTypeOf("string");
        expect(result).toMatch(/^t=\d+,v1=[a-f0-9]+/);
      }),
    );

    it.effect("should use custom timestamp", () =>
      Effect.gen(function* () {
        const payload = "test payload";
        const secret = Redacted.make("whsec_test_secret");
        const timestamp = 1234567890;

        const program = Webhook.generateTestHeaderString(payload, secret, timestamp);

        const result = yield* program;

        expect(result).toContain(`t=${timestamp}`);
      }),
    );
  });

  describe("generateTestHeaderStringAsync", () => {
    it.effect("should generate valid test header (async)", () =>
      Effect.gen(function* () {
        const payload = toJson({
          id: "evt_test",
          type: "payment_intent.succeeded",
        });
        const secret = Redacted.make("whsec_test_secret");

        const program = Webhook.generateTestHeaderStringAsync(payload, secret);

        const result = yield* program;

        expect(result).toBeDefined();
        expect(result).toBeTypeOf("string");
        expect(result).toMatch(/^t=\d+,v1=[a-f0-9]+/);
      }),
    );
  });

  it.effect("never carries the body or the secret in a refusal, at any depth", () =>
    Effect.gen(function* () {
      const marker = "jane.marker@example.com";
      const secret = Redacted.make("whsec_test_secret");
      const event = toJson({ id: "evt_1", type: "x", data: { object: { email: marker } } });
      // Signed, but not JSON: the parse failure the SDK throws quotes the body.
      const notJson = marker;
      const signed = yield* Webhook.generateTestHeaderString(notJson, secret);
      const errors = yield* Effect.all(
        Array.flatMap([Webhook.constructEvent, Webhook.constructEventAsync], (construct) => [
          Effect.flip(construct(event, signed, secret)),
          Effect.flip(construct(event, "junk", secret)),
          Effect.flip(construct(notJson, signed, secret)),
        ]),
        { concurrency: 1 },
      );
      expect(errors.map((error) => error.message)).toEqual(
        Array.flatten(
          Array.replicate(
            [
              Webhook.SIGNATURE_MISMATCH_MESSAGE,
              Webhook.MALFORMED_HEADER_MESSAGE,
              Webhook.SDK_REFUSED_MESSAGE,
            ],
            2,
          ),
        ),
      );
      Array.forEach(errors, (error) => {
        const held = [...reachableFrom(error).strings, toJson(error), String(error)];
        expect(
          held.filter((value) => value.includes(marker) || value.includes("whsec_test_secret")),
        ).toEqual([]);
      });
    }),
  );
});

describe("a failing SDK client", () => {
  const fail = () => {
    throw new Error("sdk refused");
  };
  const failAsync = () => Promise.reject(new Error("sdk refused"));
  // SAFETY: the fixture implements only the four `webhooks` methods the
  // SDK wrappers call; nothing else on the client is reached.
  const failing = Layer.succeed(StripeService, {
    webhooks: {
      constructEvent: fail,
      constructEventAsync: failAsync,
      generateTestHeaderString: fail,
      generateTestHeaderStringAsync: failAsync,
    },
  } as never);
  const secret = Redacted.make("whsec_s");
  const header = "t=1,v1=x";

  layer(failing)((it) => {
    it.effect("maps whatever it throws onto a fixed message", () =>
      Effect.gen(function* () {
        const constructed = yield* Effect.all(
          [
            Effect.flip(Webhook.constructEvent("{}", header, secret, "unchecked")),
            Effect.flip(Webhook.constructEventAsync("{}", header, secret, "unchecked")),
          ],
          { concurrency: 1 },
        );
        const signed = yield* Effect.all(
          [
            Effect.flip(Webhook.generateTestHeaderString("{}", secret)),
            Effect.flip(Webhook.generateTestHeaderStringAsync("{}", secret)),
          ],
          { concurrency: 1 },
        );
        expect(constructed.map((error) => [error.message, error.header])).toEqual(
          Array.replicate([Webhook.SDK_REFUSED_MESSAGE, Option.some(header)], 2),
        );
        expect(signed.map((error) => [error.message, error.header])).toEqual(
          Array.replicate([Webhook.SIGNATURE_UNAVAILABLE_MESSAGE, Option.none()], 2),
        );
      }),
    );
  });
});
