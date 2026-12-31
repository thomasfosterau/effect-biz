import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { counterexample, textOf } from "../../../tests/properties.ts";
import { deleteParamsToQuery } from "../src/internal/deleteQuery.ts";

/**
 * The branches `StripeHttp`'s wire tests cannot reach through Distilled,
 * which always encodes a form body as text and never puts a query on a
 * `DELETE` path: `tests/StripeHttp.test.ts` covers the ordinary `DELETE`.
 */

const FORM = "application/x-www-form-urlencoded";
const encoder = new TextEncoder();

describe("deleteParamsToQuery", () => {
  it("reads a form body that carries only bytes, no text", () => {
    const request = HttpClientRequest.delete("https://api.stripe.com/v1/subscriptions/sub_1").pipe(
      HttpClientRequest.setBody(HttpBody.uint8Array(encoder.encode("invoice_now=true"), FORM)),
    );
    expect(request.body).toMatchObject({ _tag: "Uint8Array", text: undefined });
    const moved = deleteParamsToQuery(request);
    expect(moved.url).toBe("https://api.stripe.com/v1/subscriptions/sub_1?invoice_now=true");
    expect(moved.body._tag).toBe("Empty");
  });

  it("appends to a URL that already has a query", () => {
    const request = HttpClientRequest.delete(
      "https://api.stripe.com/v1/subscriptions/sub_1?prorate=false",
    ).pipe(HttpClientRequest.setBody(HttpBody.text("invoice_now=true", FORM)));
    const moved = deleteParamsToQuery(request);
    expect(moved.url).toBe(
      "https://api.stripe.com/v1/subscriptions/sub_1?prorate=false&invoice_now=true",
    );
    expect(moved.body._tag).toBe("Empty");
  });

  it("drops an empty form body and adds no query", () => {
    const request = HttpClientRequest.delete("https://api.stripe.com/v1/customers/cus_1").pipe(
      HttpClientRequest.setBody(HttpBody.text("", FORM)),
    );
    const moved = deleteParamsToQuery(request);
    expect(moved.url).toBe("https://api.stripe.com/v1/customers/cus_1");
    expect(moved.body._tag).toBe("Empty");
  });

  it("leaves any other request as it is", () => {
    const post = HttpClientRequest.post("https://api.stripe.com/v1/customers").pipe(
      HttpClientRequest.setBody(HttpBody.text("email=a%40b.c", FORM)),
    );
    const json = HttpClientRequest.delete("https://api.stripe.com/v1/customers/cus_1").pipe(
      HttpClientRequest.setBody(HttpBody.text("{}", "application/json")),
    );
    expect(deleteParamsToQuery(post)).toBe(post);
    expect(deleteParamsToQuery(json)).toBe(json);
  });

  /** The characters a query or the SDK's `qs` treats specially, with an astral one and any text. */
  const special = textOf(Array.appendAll("[]+%&=?#!'()*~ ;/a0".split(""), ["%5B", "é", "😀"]), 12);
  const entry = Arbitrary.all([special, special]);
  const anyEntry = Arbitrary.all([
    Arbitrary.schema(Schema.String),
    Arbitrary.schema(Schema.String),
  ]);

  it.effect.each([
    ["special characters", Arbitrary.array(entry, { maxLength: 6 })],
    ["any text", Arbitrary.array(anyEntry, { maxLength: 6 })],
  ] as const)("keeps every key and value, in order: %s", ([_label, entries]) =>
    Effect.gen(function* () {
      const failing = yield* counterexample(entries, (pairs) => {
        const form = new URLSearchParams(pairs);
        const { url } = deleteParamsToQuery(
          HttpClientRequest.delete("https://api.stripe.com/v1/customers/cus_1").pipe(
            HttpClientRequest.setBody(HttpBody.text(form.toString(), FORM)),
          ),
        );
        // `form`, not `pairs`: a lone surrogate has no UTF-8, so it is U+FFFD already.
        return Equal.equals([...new URL(url).searchParams], [...form]);
      });
      expect(failing).toEqual(Option.none());
    }),
  );
});
