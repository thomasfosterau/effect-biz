import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as CannedResponse from "../../src/service/CannedResponse.ts";
import * as Ticket from "../../src/service/Ticket.ts";

const article = new Ticket.ArticleRef({
  source: "pulpit",
  type: "help-article",
  id: "reset-password",
  locale: Option.none(),
});

const filled = (body: string, values: CannedResponse.Values) =>
  CannedResponse.fillIn({ body, articles: [article] }, values).pipe(
    Result.map((draft) => draft.body),
    Result.mapError(({ issues }) => Array.map(issues, ({ path }) => path.join("."))),
  );

const values = { ticketNumber: "T-0042", requesterName: "Sam" };

describe("filling in a canned response", () => {
  it("writes each value in every place for it, however it is spaced", () => {
    expect(
      filled("{{requesterName}}, {{ ticketNumber }} is done. Bye {{requesterName}}", values),
    ).toEqual(Result.succeed("Sam, T-0042 is done. Bye Sam"));
    expect(filled("A { brace } and $& stay", values)).toEqual(
      Result.succeed("A { brace } and $& stay"),
    );
  });

  it("writes a value as it is, even one that looks like a placeholder or a pattern", () => {
    expect(
      filled("Hi {{requesterName}}", { ...values, requesterName: "{{ticketNumber}} $1 $&" }),
    ).toEqual(Result.succeed("Hi {{ticketNumber}} $1 $&"));
  });

  it("names each placeholder that has no value, once, and gives no text", () => {
    const body = "{{requesterName}} {{ticketNumber}} {{requesterName}}";
    expect(filled(body, {})).toEqual(Result.fail(["requesterName", "ticketNumber"]));
    expect(filled(body, { ...values, requesterName: "  " })).toEqual(
      Result.fail(["requesterName"]),
    );
    // One that the text has no place for is not asked for.
    expect(filled("On {{ticketNumber}}", { ticketNumber: "T-1" })).toEqual(
      Result.succeed("On T-1"),
    );
  });

  it.each([
    ["Hi {{requesterName}}", true],
    ["Hi {requesterName}", true],
    ["Hi {{name}}", false],
    ["Hi {{}}", false],
    ["Hi {{requesterName}", false],
    ["Hi requesterName}}", false],
    ["Hi {{{requesterName}}}", true],
    ["Hi {{toString}}", false],
  ])("takes the text %s: %s", (body, isTaken) => {
    expect(Schema.is(CannedResponse.CreateInput)({ name: "Hello", body })).toBe(isTaken);
  });
});
