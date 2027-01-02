import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as AbnLookup from "../../src/au/AbnLookup.ts";
import * as Australia from "../../src/au/Australia.ts";
import * as Identifiers from "../../src/au/Identifiers.ts";
import { as, person, takeEvents } from "../party/fixtures.ts";
import { memory } from "../party/stores.ts";

const { parse } = Identifier.makeSchemes(Identifiers.schemes);
const accepts = (scheme: string) => (value: string) =>
  Result.isSuccess(parse(new Identifier.Identifier({ scheme, value })));

/** With each digit in turn one higher: a check digit must catch every one. */
const misread = (value: string): ReadonlyArray<string> =>
  Array.map(Array.fromIterable(value), (digit, index) =>
    [value.slice(0, index), (Number(digit) + 1) % 10, value.slice(index + 1)].join(""),
  );

// The first is the register's own example; the last is James Hardie's, over its ARBN.
const ABNS = ["51824753556", "53004085616", "49097829895"];

// From the list of valid ACNs that ASIC published for testing.
const ACNS = (
  "000000019 000250000 000500005 000750005 001000004 001250004 001500009 001749999 001999999 " +
  "002249998 002499998 002749993 002999993 003249992 003499992 003749988 003999988 004249987 " +
  "004499987 004749982 004999982 005249981 005499981 005749986 005999977 006249976 006499976 " +
  "006749980 006999980 007249989 007499989 007749975 007999975 008249974 008499974 008749979 " +
  "008999979 009249969 009499969 009749964 009999964 010249966 010499966 010749961"
).split(" ");

const TFN = "123456782";

describe("Identifiers", () => {
  it.each([
    ["AU.ABN", ABNS],
    ["AU.ACN", ACNS],
    ["AU.ARBN", ["097829895"]],
    ["AU.TFN", [TFN]],
  ])("accepts published %s numbers, and none with a digit misread", (scheme, valid) => {
    expect(Array.filter(valid, (value) => !accepts(scheme)(value))).toEqual([]);
    expect(Array.filter(Array.flatMap(valid, misread), accepts(scheme))).toEqual([]);
  });

  it.each([
    ["an ABN too short", "AU.ABN", "5182475355"],
    ["an ABN with letters", "AU.ABN", "AB824753556"],
    ["an ABN that starts with 0", "AU.ABN", "00000000019"],
    ["an ACN of zeros", "AU.ACN", "000000000"],
    ["an ABN as an ACN", "AU.ACN", "51824753556"],
    ["a tax file number of eight digits", "AU.TFN", "81854402"],
    ["no number quoted", "AU.TFN", "000000000"],
    ["a number applied for", "AU.TFN", "111111111"],
    ["an employee under 18", "AU.TFN", "333333333"],
    ["a pensioner", "AU.TFN", "444444444"],
    ["a number with letters in it", "AU.TFN", "987654321"],
  ])("refuses %s", (_, scheme, value) => {
    expect(accepts(scheme)(value)).toBe(false);
  });

  it("stores the digits, and writes them in groups", () => {
    const abn = new Identifier.Identifier({ scheme: "AU.ABN", value: " 51 824-753 556 " });
    expect(Result.map(parse(abn), ({ value }) => value)).toEqual(Result.succeed("51824753556"));
    expect(Identifiers.format("51824753556")).toBe("51 824 753 556");
    expect(Identifiers.format("004085616")).toBe("004 085 616");
  });
});

const services = Parties.layer.pipe(
  Layer.provideMerge(EventRecorder.layer),
  Layer.provideMerge(Id.layerSequential),
  Layer.provide([Australia.layer, Extension.layerEmpty, Authorization.layerPermissive]),
  Layer.provideMerge(memory.layer),
);

layer(services)("a tax file number given to a party", (it) => {
  const withTaxNumber = (value: string) =>
    Effect.flatMap(Parties.Parties, (parties) =>
      parties.create({
        details: person("Ana", "Example"),
        identifiers: [new Identifier.Identifier({ scheme: "AU.TFN", value })],
      }),
    ).pipe(as("ana"));

  it.effect("is in no error and no event", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(Effect.sandbox(withTaxNumber("123 456 789")));
      const shown = [Cause.pretty(refused), Formatter.format(refused)].join();
      expect(shown).toContain("Not a valid AU.TFN");
      expect(shown).not.toMatch(/123\s?456/);

      const party = yield* withTaxNumber("123 456 782");
      expect(party.identifiers[0]?.value).toBe(TFN);
      const taken = yield* Effect.flip(withTaxNumber(TFN));
      const events = yield* as("ana")(takeEvents());
      expect(events.length).toBeGreaterThan(0);
      expect(Formatter.format([taken, events])).not.toContain(TFN);
    }),
  );
});

const registration = (
  fields: Pick<ConstructorParameters<typeof AbnLookup.Registration>[0], "abn"> &
    Partial<ConstructorParameters<typeof AbnLookup.Registration>[0]>,
) =>
  new AbnLookup.Registration({
    status: "active",
    statusFrom: Option.none(),
    name: Option.none(),
    businessNames: [],
    asicNumber: Option.none(),
    entityType: Option.none(),
    gstFrom: Option.none(),
    state: Option.none(),
    postcode: Option.none(),
    ...fields,
  });

const asicNumber = Identifiers.AsicNumber.make("004085616");
const company = registration({
  abn: Identifiers.Abn.make("53004085616"),
  name: Option.some("Example Pty Ltd"),
  businessNames: ["Lamps & Co"],
  asicNumber: Option.some(asicNumber),
});
const withheld = registration({ abn: Identifiers.Abn.make("51824753556") });

layer(AbnLookup.layer([withheld, company]))("AbnLookup.layer", (it) => {
  it.effect("finds by number, and by any name", () =>
    Effect.gen(function* () {
      const lookup = yield* AbnLookup.AbnLookup;
      expect(yield* lookup.byAbn(withheld.abn)).toEqual(Option.some(withheld));
      expect(yield* lookup.byAbn(Identifiers.Abn.make("49097829895"))).toEqual(Option.none());
      expect(yield* lookup.byAsicNumber(asicNumber)).toEqual(Option.some(company));
      const matches = yield* lookup.byName(" lamps ");
      expect(matches.map(({ abn, name }) => [abn, name])).toEqual([[company.abn, "Lamps & Co"]]);
    }),
  );
});
