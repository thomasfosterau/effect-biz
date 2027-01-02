import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Result from "effect/Result";
import * as Csv from "../../src/imports/Csv.ts";

const read = (...given: Parameters<typeof Csv.parse>) =>
  Array.map(
    Result.getOrElse(Csv.parse(...given), () => []),
    ({ number, cells }) => [number, ...cells],
  );

const refusal = (content: string) =>
  Result.match(Csv.parse(content), {
    onSuccess: () => [],
    onFailure: ({ issues }) => Array.map(issues, ({ message }) => message),
  });

describe("parse", () => {
  it("reads quoted line breaks, a byte order mark, and blank lines at the end", () => {
    expect(
      read('\uFEFFcode,name\r\na,"One\r\ntwo, ""three"""\r\n\r\nb,Four\r\n\r\n,\r\n \r\n'),
    ).toEqual([
      [1, "code", "name"],
      [2, "a", 'One\r\ntwo, "three"'],
      [5, "b", "Four"],
    ]);
  });

  it.each(["\n", "\r\n", "\r"])("counts lines that end in %j", (ending) => {
    expect(read(["a,b", "", "c,d"].join(ending))).toEqual([
      [1, "a", "b"],
      [3, "c", "d"],
    ]);
  });

  it("keeps empty cells in their places, and a quote inside a plain cell", () => {
    expect(read(',5" pipe,\n"",x,""')).toEqual([
      [1, "", '5" pipe', ""],
      [2, "", "x", ""],
    ]);
  });

  it("splits at the delimiter it is given alone", () => {
    expect(read("a,1;b\tc", ";")).toEqual([[1, "a,1", "b\tc"]]);
    expect(read("a,1;b\tc", "\t")).toEqual([[1, "a,1;b", "c"]]);
  });

  it("finds nothing in a file of nothing", () => {
    expect([read(""), read("\uFEFF"), read("\n\n")]).toEqual([[], [], []]);
  });

  it("says where a quote goes wrong, and never what the file says", () => {
    expect(refusal('a,b\n"one\ntwo",c\nsecret,"oops\n')).toEqual([
      "The quote that opens on line 4 is never closed",
    ]);
    expect(refusal('a\n"secret"s\n')).toEqual(["Line 2 has text after a closing quote"]);
    expect(refusal("a\u0000b\u0000")).toEqual(["The file is not text in UTF-8"]);
  });
});
