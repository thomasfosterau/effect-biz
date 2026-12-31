import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Hex from "effect/encoding/Hex";
import { between, counterexample, textOf } from "../../../tests/properties.ts";
import * as Webhook from "../src/Webhook.ts";
import { parseSignatureHeader, signatureDigest } from "../src/internal/signature.ts";

describe("parseSignatureHeader", () => {
  it("collects the timestamp and every v1 digest", () => {
    expect(parseSignatureHeader("t=10,v1=aa,v0=bb,v1=cc")).toStrictEqual(
      Option.some({ timestamp: 10, candidates: ["aa", "cc"] }),
    );
  });

  it("ignores parts without a key", () => {
    expect(parseSignatureHeader("junk,t=10,,v1=aa")).toStrictEqual(
      Option.some({ timestamp: 10, candidates: ["aa"] }),
    );
  });

  const hexDigests = Arbitrary.filter(
    textOf("0123456789abcdef".split(""), 64),
    (hex) => hex !== "",
  );

  it.effect("reads back the timestamp and digests of any header Stripe writes", () =>
    Effect.gen(function* () {
      const signatures = Arbitrary.all({
        timestamp: between(0, Number.MAX_SAFE_INTEGER),
        candidates: Arbitrary.array(hexDigests, { minLength: 1, maxLength: 4 }),
      });
      const failing = yield* counterexample(signatures, ({ timestamp, candidates }) =>
        Equal.equals(
          parseSignatureHeader(
            [`t=${timestamp}`, ...candidates.map((hex) => `v1=${hex}`)].join(","),
          ),
          Option.some({ timestamp, candidates }),
        ),
      );
      expect(failing).toEqual(Option.none());
    }),
  );

  it.effect("never throws, and reads a header only with a timestamp and a digest", () =>
    Effect.gen(function* () {
      const headers = textOf(
        ["t=", "v1=", "v0=", ",", "=", " ", "9", "a", "-", "e", "\0", "😀"],
        24,
      );
      const failing = yield* counterexample(headers, (header) =>
        Option.match(parseSignatureHeader(header), {
          onNone: () => true,
          onSome: ({ timestamp, candidates }) =>
            timestamp >= 0 && candidates.some((hex) => hex !== "") && !candidates.includes(""),
        }),
      );
      expect(failing).toEqual(Option.none());
    }),
  );

  it.effect("refuses a timestamp too long to be exact, whatever it is signed with", () =>
    Effect.gen(function* () {
      const secret = Redacted.make("whsec_x");
      const payload = new TextEncoder().encode("{}");
      // Up to 400 digits: past 308 the number is `Infinity`.
      const timestamps = Arbitrary.map(between(17, 400), (length) => "9".repeat(length));
      const failing = yield* counterexample(timestamps, (digits) =>
        Effect.gen(function* () {
          const mac = yield* signatureDigest(secret, Number(digits), payload, () => "failed");
          const verified = yield* Effect.exit(
            Webhook.verifySignature({
              payload,
              header: `t=${digits},v1=${Hex.encode(mac)}`,
              secret,
            }),
          );

          return Exit.isFailure(verified);
        }),
      );
      expect(failing).toEqual(Option.none());
    }),
  );
});

describe("signatureDigest", () => {
  const digestOf = (payload: Uint8Array) =>
    signatureDigest(Redacted.make("whsec_x"), 10, payload, () => "failed");

  it.effect("signs only the bytes a subarray view covers", () =>
    Effect.gen(function* () {
      const whole = new TextEncoder().encode('xx{"id":1}yy');
      const view = whole.subarray(2, whole.length - 2);
      expect(view.byteOffset).toBe(2);
      expect(yield* digestOf(view)).toStrictEqual(
        yield* digestOf(new TextEncoder().encode('{"id":1}')),
      );
    }),
  );
});
