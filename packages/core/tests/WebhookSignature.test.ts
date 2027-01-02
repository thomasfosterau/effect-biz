/** Unit: signing and checking webhooks, against the vectors of Standard Webhooks' own libraries. */
import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import { TestClock } from "effect/testing";
import * as WebhookSignature from "../src/WebhookSignature.ts";

// Public, from the reference libraries' tests.
const secret = Redacted.make("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw");
const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const body = '{"test": 2432232314}';
const signedAt = 1614265330;
const headers = {
  "webhook-id": id,
  "webhook-timestamp": String(signedAt),
  "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
};
const wrong = "v1,Ceo5qEr07ixe2NLpvHk3FH9bwy/WavXrAFQ/9tdO6mc=";

const at = (seconds: number) => TestClock.setTime(seconds * 1000);

const reasonOf = (options: Partial<WebhookSignature.VerifyOptions>) =>
  WebhookSignature.verify({ headers, body, secrets: [secret], ...options }).pipe(
    Effect.match({ onFailure: ({ reason }) => reason, onSuccess: () => "verified" }),
  );

describe("WebhookSignature", () => {
  it.effect("signs as the reference libraries do", () =>
    Effect.gen(function* () {
      yield* at(signedAt);
      expect(yield* WebhookSignature.sign({ id, body, secrets: [secret] })).toEqual(headers);
    }),
  );

  it.effect("accepts what it should, whatever is beside it", () =>
    Effect.gen(function* () {
      yield* at(signedAt);
      const signature = headers["webhook-signature"];
      const withSignature = (value: string) =>
        reasonOf({ headers: { ...headers, "webhook-signature": value } });
      expect(yield* reasonOf({})).toBe("verified");
      expect(yield* reasonOf({ headers: new Headers(headers) })).toBe("verified");
      expect(yield* reasonOf({ body: new TextEncoder().encode(body) })).toBe("verified");
      expect(yield* withSignature(`${wrong} v2,abc v1 v1, ${signature} ${wrong}`)).toBe("verified");
      expect(yield* withSignature(wrong)).toBe("mismatch");
      expect(yield* withSignature("v1,")).toBe("mismatch");
      expect(yield* withSignature(signature.replace("v1,", "v2,"))).toBe("mismatch");
      expect(yield* reasonOf({ body: `${body} ` })).toBe("mismatch");
      expect(yield* reasonOf({ headers: { ...headers, "webhook-id": "msg_other" } })).toBe(
        "mismatch",
      );
    }),
  );

  it.effect("refuses a time outside the tolerance, either way", () =>
    Effect.gen(function* () {
      yield* at(signedAt + 300);
      expect(yield* reasonOf({})).toBe("verified");
      expect(yield* reasonOf({ tolerance: "1 minute" })).toBe("outside-tolerance");
      yield* at(signedAt + 301);
      expect(yield* reasonOf({})).toBe("outside-tolerance");
      yield* at(signedAt - 301);
      expect(yield* reasonOf({})).toBe("outside-tolerance");
    }),
  );

  it.effect("refuses headers that are missing or malformed", () =>
    Effect.gen(function* () {
      yield* at(signedAt);
      const missing = yield* Effect.forEach(
        Record.keys(headers),
        (name) => reasonOf({ headers: Record.remove(headers, name) }),
        { concurrency: 1 },
      );
      expect(missing).toEqual(["malformed", "malformed", "malformed"]);
      expect(yield* reasonOf({ headers: { ...headers, "webhook-timestamp": "1e9" } })).toBe(
        "malformed",
      );
      // `a.1` at time 2 would be signed as `a` at time `1.2` is.
      expect(yield* reasonOf({ headers: { ...headers, "webhook-id": "a.1" } })).toBe("malformed");
      const unsigned = yield* Effect.flip(
        WebhookSignature.sign({ id: "a.1", body, secrets: [secret] }),
      );
      expect(unsigned.reason).toBe("malformed");
    }),
  );

  it.effect("signs with the old secret too while it is replaced", () =>
    Effect.gen(function* () {
      const [old, current] = yield* Effect.all(
        [WebhookSignature.generateSecret, WebhookSignature.generateSecret],
        { concurrency: 1 },
      );
      const both = yield* WebhookSignature.sign({ id, body, secrets: [current, old] });
      expect(yield* reasonOf({ headers: both, secrets: [old] })).toBe("verified");
      expect(yield* reasonOf({ headers: both, secrets: [current] })).toBe("verified");
      expect(yield* reasonOf({ headers: both })).toBe("mismatch");
      const after = yield* WebhookSignature.sign({ id, body, secrets: [current] });
      expect(yield* reasonOf({ headers: after, secrets: [old] })).toBe("mismatch");
    }),
  );

  it.effect("never signs with an empty secret, or one it can't read, and doesn't show it", () =>
    Effect.gen(function* () {
      const errors = yield* Effect.forEach(
        ["", "whsec_", "whsec_not base64!"],
        (bad) => Effect.flip(WebhookSignature.sign({ id, body, secrets: [Redacted.make(bad)] })),
        { concurrency: 1 },
      );
      expect(errors.map(({ reason }) => reason)).toEqual([
        "unusable-secret",
        "unusable-secret",
        "unusable-secret",
      ]);
      expect(errors.map((error) => Cause.pretty(Cause.fail(error))).join()).not.toContain(
        "not base64",
      );
    }),
  );
});
