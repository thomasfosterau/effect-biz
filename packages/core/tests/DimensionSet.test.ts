import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import * as DimensionSet from "../src/DimensionSet.ts";
import * as Journal from "../src/ledger/Journal.ts";

const value = "0190a6e4-1c2d-7abc-8def-000000000001";

describe("a set of dimensions", () => {
  const decode = Schema.decodeUnknownOption(DimensionSet.DimensionSet);

  it.each(["Cost-centre", "cost centre", "-project", "project-", "a--b", "1st", "", "__proto__x"])(
    "is refused, not cut short, when it names %j",
    (code) => {
      expect(decode({ project: value, [code]: value })).toEqual(Option.none());
    },
  );

  it("names up to twenty", () => {
    const some = (count: number) =>
      Record.fromEntries(Array.makeBy(count, (at) => [`d${at}`, value]));
    expect(Option.isSome(decode(some(20)))).toBe(true);
    expect(decode(some(21))).toEqual(Option.none());
  });

  it("is empty for a journal's line that was stored before there were any", () => {
    const line = {
      accountId: "bank",
      side: "debit",
      amount: { amount: "1", currency: "AUD" },
      original: null,
      memo: null,
    };
    expect(Schema.decodeUnknownSync(Journal.Line)(line).dimensions).toEqual({});
  });
});
