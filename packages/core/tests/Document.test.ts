import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Actor from "../src/Actor.ts";
import * as Address from "../src/Address.ts";
import * as CalendarDate from "../src/CalendarDate.ts";
import * as Company from "../src/Company.ts";
import * as Country from "../src/Country.ts";
import * as Currency from "../src/Currency.ts";
import * as Decimal from "../src/Decimal.ts";
import * as Document from "../src/Document.ts";
import * as Id from "../src/Id.ts";
import * as Identifier from "../src/Identifier.ts";
import * as Localisation from "../src/Localisation.ts";
import * as Money from "../src/Money.ts";
import * as Percentage from "../src/Percentage.ts";
import * as Quantity from "../src/Quantity.ts";
import * as Tenancy from "../src/Tenancy.ts";

const AU = Country.CountryCode.make("AU");
const NZ = Country.CountryCode.make("NZ");
const money = (amount: string, currency = "AUD") =>
  Money.make(Decimal.make(amount), Currency.make(currency));
const addressIn = (country: Country.CountryCode, line: string) =>
  new Address.Address({
    lines: [line],
    locality: Option.none(),
    subdivision: Option.none(),
    postcode: Option.none(),
    country,
  });

const Receipt = Document.define("receipt", {
  fields: {},
  labels: { title: "Receipt", void: "Void", total: "Total" },
});

const services = Layer.mergeAll(
  Company.layerMemory,
  Id.layerSequential,
  Localisation.layer([
    {
      documentLabels: [
        { locale: "fr", labels: { total: "Somme", "receipt.title": "Reçu", void: "Annulé" } },
        { locale: "fr-CA", labels: { total: "Total (CA)", "identifier.AU.ABN": "NEA" } },
      ],
    },
  ]),
  Layer.succeed(Document.Branding, {
    brandOf: () => Effect.succeed({ address: addressIn(AU, "1 Brand St"), footer: "Thanks" }),
  }),
);

const inTenant = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(Actor.system("test")),
  );

const newCompany = (locale = "en-AU") =>
  Company.create({
    legalName: "Clay Pty Ltd",
    tradingName: Option.some("Clay"),
    registrations: [new Identifier.Identifier({ scheme: "AU.ABN", value: "51824753556" })],
    baseCurrency: Currency.make("AUD"),
    country: AU,
    locale,
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: Money.halfEven(Currency.make("AUD")),
  });

const plain: Document.HeadInput<"title" | "void" | "total"> = {
  source: { entityKind: "Receipt", entityId: "r1", version: 3 },
  number: Option.none(),
  notice: Option.none(),
  recipient: Option.none(),
};

const buyerIn = (country: Country.CountryCode): Document.IssuedTo => ({
  displayName: "Bo",
  legalName: "Bo Ltd",
  address: Option.some(addressIn(country, "2 Far Rd")),
  addressLines: ["2 Far Rd"],
  identifiers: [],
  email: Option.none(),
  phone: Option.none(),
});

layer(services, { buildPerTest: true })("writer", (it) => {
  it.effect("writes every digit of a value, and at least the currency's own", () =>
    Effect.gen(function* () {
      const write = yield* Document.writer((yield* newCompany()).id);
      const amounts = [
        money("1250"),
        money("0.0025"),
        money("-3.5"),
        money("1250", "JPY"),
        money("1.5", "KWD"),
        money("12345678901234567890.12"),
      ];
      // The space after a currency's code is a hard one.
      expect(amounts.map((each) => write.amount(each).text.replaceAll("\u00a0", " "))).toEqual([
        "$1,250.00",
        "$0.0025",
        "-$3.50",
        "JPY 1,250",
        "KWD 1.500",
        "$12,345,678,901,234,567,890.12",
      ]);
      expect(write.share(new Percentage.Percentage({ value: Decimal.make("12.125") })).text).toBe(
        "12.125%",
      );
      const quantity = new Quantity.Quantity({
        amount: Decimal.make("1000.0625"),
        unit: Quantity.UnitCode.make("KG"),
      });
      expect(write.count(quantity)).toEqual({ value: quantity, text: "1,000.0625 KG" });
      expect(write.day(CalendarDate.CalendarDate.make("2027-01-02")).text).toBe("2 January 2027");
    }).pipe(inTenant),
  );

  it.effect("writes in the locale that is asked for, by its closest labels", () =>
    Effect.gen(function* () {
      const { id } = yield* newCompany();
      const write = yield* Document.writer(id, { locale: "fr-ca" });
      const { locale, title, notice, labels, issuer } = write.head(Receipt, {
        ...plain,
        notice: Option.some("void"),
      });
      expect([locale, title, notice, labels.total]).toEqual([
        "fr-CA",
        "Reçu",
        Option.some("Annulé"),
        "Total (CA)",
      ]);
      expect(issuer.registrations).toEqual([
        { scheme: "AU.ABN", label: "NEA", value: "51824753556" },
      ]);
      expect(write.day(CalendarDate.CalendarDate.make("2027-01-02")).text).toBe("2 janvier 2027");
    }).pipe(inTenant),
  );

  it.effect("refuses what is no locale, its company's included", () =>
    Effect.gen(function* () {
      const { id } = yield* newCompany();
      const asked = yield* Effect.flip(Document.writer(id, { locale: "not a locale" }));
      const broken = yield* newCompany("en_AU!");
      const own = yield* Effect.flip(Document.writer(broken.id));
      expect([asked._tag, own._tag]).toEqual(["ValidationError", "ValidationError"]);
    }).pipe(inTenant),
  );

  it.effect("names the issuer's country only for a reader who is in another", () =>
    Effect.gen(function* () {
      const write = yield* Document.writer((yield* newCompany()).id);
      const linesFor = (country: Country.CountryCode) =>
        write.head(Receipt, { ...plain, recipient: Option.some(buyerIn(country)) }).issuer
          .addressLines;
      expect(linesFor(AU)).toEqual(["1 Brand St"]);
      expect(linesFor(NZ)).toEqual(["1 Brand St", "AUSTRALIA"]);
    }).pipe(inTenant),
  );

  it.effect("prints the issuer that an entity kept, not the company as it is now", () =>
    Effect.gen(function* () {
      const write = yield* Document.writer((yield* newCompany()).id);
      const { issuer } = write.head(Receipt, {
        ...plain,
        issuer: {
          legalName: "Mud Pty Ltd",
          tradingName: Option.none(),
          registrations: [],
          address: addressIn(AU, "9 Old St"),
        },
      });
      expect(issuer).toMatchObject({
        name: "Mud Pty Ltd",
        registrations: [],
        addressLines: ["9 Old St"],
        footer: Option.some("Thanks"),
      });
    }).pipe(inTenant),
  );
});

describe("makeLabels", () => {
  it("lets a later translation replace an earlier one", () => {
    const { labelOf } = Document.makeLabels([
      { locale: "en", labels: { title: "First" } },
      { locale: "EN", labels: { title: "Second" } },
    ]);
    expect(labelOf({ locale: "en-AU", type: "receipt", key: "title" })).toEqual(
      Option.some("Second"),
    );
  });
});
