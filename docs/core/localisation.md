# Localisation

Domain modules name no jurisdiction. What differs by country (how a tax number is checked, how an address is written, which days are worked) sits behind four ports in core, which a locale package fills. See also [repositories](repositories.md) and [extension fields](extensions.md).

| Port | Module | Answers |
| --- | --- | --- |
| `IdentifierSchemes` | `./Identifier` | Is this `AU.ABN` valid, and what is its stored form? |
| `AddressFormats` | `./Address` | Which parts does a country's address need, which states does it have, how is it printed? |
| `HolidayCalendars` | `./HolidayCalendar` | Is this a working day in New South Wales? |
| `Labels` | `./Document` | What is the total of a [printed document](documents.md#labels) called in French? |

## Without a locale package

`Localisation.layerDefault` provides all four and is deliberately permissive: any identifier that is not blank, any address with one line and an ISO 3166-1 country, and a Saturday and Sunday weekend with no holidays. Documents are labelled in English.

## Australia

Core has one country's rules, in a directory that nothing imports until you do: [`./au`](../au/README.md). Give `Localisation.layer` its `Australia.locale`.

## Writing a locale package

A locale is plain data, a `Localisation.Locale`, and `Localisation.layer` provides the ports over the locales a host lists. Where two describe one scheme, country or label, the last wins, so a host can override a package. A country or scheme no locale describes keeps the permissive behaviour.

```ts
import { Effect, Option, Result } from "effect";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";

const NZ = Country.CountryCode.make("NZ");

const newZealand: Localisation.Locale = {
  identifierSchemes: [
    {
      scheme: "NZ.NZBN",
      normalise: (value) => value.replaceAll(" ", ""),
      validate: (value) => /^94\d{11}$/.test(value), // a real one also checks the last digit
    },
  ],
  addressFormats: [
    { country: NZ, required: ["postcode"], postcode: (value) => /^\d{4}$/.test(value) },
  ],
  holidayCalendars: [
    {
      country: NZ,
      holidays: (year) => [
        { date: CalendarDate.CalendarDate.make(`${year}-02-06`), name: "Waitangi Day" },
      ],
    },
  ],
};

const program = Effect.gen(function* () {
  const schemes = yield* Identifier.IdentifierSchemes;
  const formats = yield* Address.AddressFormats;
  const calendars = yield* HolidayCalendar.HolidayCalendars;
  const identifier = schemes.parse(
    new Identifier.Identifier({ scheme: "NZ.NZBN", value: "94 29000 000000" }),
  );
  const address = new Address.Address({
    lines: ["1 Example St"],
    locality: Option.some("Wellington"),
    subdivision: Option.none(),
    postcode: Option.none(),
    country: NZ,
  });
  return [
    Result.getOrThrow(identifier).value,
    Result.isSuccess(formats.validate(address)),
    yield* calendars.isWorkingDay(CalendarDate.CalendarDate.make("2026-02-06"), { country: NZ }),
  ];
});

console.log(Effect.runSync(program.pipe(Effect.provide(Localisation.layer([newZealand])))));
// ["9429000000000", false, false]
```

Name a scheme for its country and register, in upper case (`AU.ABN`, `GB.VAT`). A failure names the scheme or the part of the address, never the value, which may be personal.

A postcode check is also given the address's subdivision, to refuse one of another state. A holiday that is only part of a day has `hours`, and its day is still worked.

A calendar kept in a service rather than in data is a layer of `HolidayCalendars` itself; its methods may fail with `Unavailable`.
