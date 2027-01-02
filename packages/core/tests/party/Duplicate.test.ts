import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Effect from "effect/Effect";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Duplicate from "../../src/party/Duplicate.ts";
import * as Party from "../../src/party/Party.ts";
import { as, newParty, organisation, person } from "./fixtures.ts";

const contact = (kind: Party.ContactKind, value: string) => ({ kind, value });

const abn = (value: string) => new Identifier.Identifier({ scheme: "AU.ABN", value });

/** A stored party holding what a draft does. */
const stored = (draft: Duplicate.Draft) =>
  newParty().pipe(
    Effect.map(
      (party) =>
        new Party.Party({
          ...Struct.omit(party, ["details", "identifiers", "contactMechanisms"]),
          details: draft.details,
          identifiers: draft.identifiers ?? [],
          contactMechanisms: (draft.contactMechanisms ?? []).map(
            (each) =>
              new Party.ContactMechanism({
                ...each,
                id: Party.ContactMechanismId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
                purpose: Option.none(),
                isPreferred: true,
              }),
          ),
        }),
    ),
    as("ana"),
    Effect.provideService(Id.IdGenerator, {
      next: Effect.succeed("0190a6e4-1c2d-7abc-8def-0000000000d1"),
    }),
  );

const org = (name: string, rest: Omit<Duplicate.Draft, "details"> = {}): Duplicate.Draft => ({
  details: organisation(name),
  ...rest,
});

const human = (
  given: string,
  family: string,
  ...contactMechanisms: ReadonlyArray<ReturnType<typeof contact>>
): Duplicate.Draft => ({ details: person(given, family), contactMechanisms });

const same: ReadonlyArray<
  readonly [string, Duplicate.Draft, Duplicate.Draft, ReadonlyArray<Duplicate.Reason>]
> = [
  [
    "one identifier under different names",
    org("Acme Pty Ltd", { identifiers: [abn("51824753556")] }),
    org("Bravo Trading", { identifiers: [abn("51824753556")] }),
    ["identifier"],
  ],
  ["another form of company", org("Acme Holdings Pty Ltd"), org("ACME Holdings Limited"), ["name"]],
  ["a slip of the pen", org("Harbour Joinery"), org("Harbor Joinery"), ["name"]],
  ["accents and punctuation", org("Café O'Brien"), org("Cafe OBrien Pty. Ltd."), ["name"]],
  ["words in another order", org("Sydney Paper Supplies"), org("Paper Supplies Sydney"), ["name"]],
  ["names of one letter", org("X"), org("x."), ["name"]],
  ["nothing but the same form of company", org("The Company"), org("The Company Ltd"), ["name"]],
  [
    "a new name at the same phone and domain",
    org("Acme", {
      contactMechanisms: [contact("phone", "(02) 5550 1234"), contact("email", "a@acme.example")],
    }),
    org("Zenith", {
      contactMechanisms: [contact("phone", "+61 2 5550 1234"), contact("email", "b@acme.example")],
    }),
    ["phone", "email-domain"],
  ],
  [
    "one email address in another case, under a new name",
    human("Sam", "Lee", contact("email", "Sam@Example.com")),
    human("Samantha", "Reed", contact("email", "sam@example.com")),
    ["email"],
  ],
  [
    "a person's name and phone",
    human("Sam", "Lee", contact("phone", "0491 570 156")),
    human("Sam", "Lee", contact("phone", "+61 491 570 156 ext 2")),
    ["name", "phone"],
  ],
];

const different: ReadonlyArray<readonly [string, Duplicate.Draft, Duplicate.Draft]> = [
  ["a shared ordinary word", org("Sydney Plumbing"), org("Sydney Paper Supplies")],
  ["nothing but the form of company", org("Acme Pty Ltd"), org("Zenith Pty Ltd")],
  ["two names of one letter", org("X"), org("Y")],
  ["two people of one name", human("John", "Smith"), human("John", "Smith")],
  [
    "colleagues on one switchboard and domain",
    human("Sam", "Lee", contact("phone", "02 5550 1234"), contact("email", "sam@acme.example")),
    human("Kim", "Fox", contact("phone", "02 5550 1234"), contact("email", "kim@acme.example")),
  ],
  [
    "one name on a public mail host",
    human("John", "Smith", contact("email", "john@gmail.com")),
    human("John", "Smith", contact("email", "smith@gmail.com")),
  ],
  ["a person named as an organisation is", org("Sam Lee"), human("Sam", "Lee")],
  [
    "one value under two schemes",
    org("Acme", { identifiers: [abn("123")] }),
    org("Zenith", {
      identifiers: [new Identifier.Identifier({ scheme: "NZ.NZBN", value: "123" })],
    }),
  ],
];

describe("Duplicate.compare", () => {
  it.effect.each(same)("finds %s", ([, draft, party, reasons]) =>
    Effect.gen(function* () {
      const found = Duplicate.compare(draft, yield* stored(party));
      expect(Option.map(found, (candidate) => candidate.reasons)).toEqual(Option.some(reasons));
    }),
  );

  it.effect.each(different)("passes over %s", ([, draft, party]) =>
    Effect.gen(function* () {
      expect(Duplicate.compare(draft, yield* stored(party))).toEqual(Option.none());
    }),
  );
});

describe("Duplicate.rank", () => {
  it.effect("puts the likeliest first, and never the party itself", () =>
    Effect.gen(function* () {
      const number = { identifiers: [abn("51824753556")] };
      const withId = Effect.fnUntraced(function* (last: number, draft: Duplicate.Draft) {
        const party = yield* stored(draft);

        return new Party.Party({
          ...Struct.omit(party, ["id"]),
          id: Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`),
        });
      });
      const parties = [
        yield* withId(4, org("Acme Limited")),
        yield* withId(3, org("Acme Limited")),
        yield* withId(2, org("Bravo", number)),
        yield* withId(1, org("Acme", number)),
        yield* withId(5, org("Zenith")),
      ];
      const draft = {
        ...org("Acme Pty Ltd", number),
        id: Party.PartyId.make(parties[3]?.id ?? ""),
      };
      expect(
        Duplicate.rank(draft, parties).map(({ party, score }) => [party.id.slice(-1), score]),
      ).toEqual([
        ["2", 1],
        ["3", 0.7],
        ["4", 0.7],
      ]);
    }),
  );
});

describe("Duplicate.queriesFor", () => {
  it("looks for each thing that may match, archived parties included", () => {
    const draft = org("Café O'Brien & Sons Pty Ltd", {
      identifiers: [abn("51824753556")],
      contactMechanisms: [contact("phone", "02 5550 1234"), contact("email", "A@Cafe.example")],
    });
    const common = { kind: "Organisation", archived: "include" };
    expect(Duplicate.queriesFor(draft)).toEqual([
      { ...common, identifier: abn("51824753556") },
      { ...common, email: "a@cafe.example" },
      { ...common, phone: "02 5550 1234" },
      { ...common, search: "brien" },
      { ...common, search: "café" },
      { ...common, search: "sons" },
    ]);
  });

  it("looks for a person by the name they go by too", () => {
    const sam = new Party.Person({
      givenName: "Samantha",
      familyName: Option.none(),
      preferredName: Option.some("Sam"),
    });
    expect(Duplicate.queriesFor({ details: sam }).map(({ search }) => search)).toEqual([
      "samantha",
      "sam",
    ]);
  });
});
