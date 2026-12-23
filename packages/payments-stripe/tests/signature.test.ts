import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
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
