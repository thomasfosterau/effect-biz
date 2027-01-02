/** Which of a party's addresses and contacts a document is given. */
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as Id from "../../src/Id.ts";
import * as Party from "../../src/party/Party.ts";
import * as PartySnapshot from "../../src/party/PartySnapshot.ts";
import { address, as, newParty, withFields } from "./fixtures.ts";

const addressId = (last: number) =>
  Party.PartyAddressId.make(`0190a6e4-1c2d-7abc-8def-0000000000a${last}`);

const addressOf = (last: number, type: Party.AddressType, isDefault = true) =>
  new Party.PartyAddress({
    id: addressId(last),
    type,
    label: Option.none(),
    address: address(`${last} First St`),
    isDefault,
  });

const reachedBy = (
  kind: Party.ContactKind,
  value: string,
  fields: { readonly purpose?: string; readonly isPreferred?: boolean } = {},
) =>
  new Party.ContactMechanism({
    id: Party.ContactMechanismId.make("0190a6e4-1c2d-7abc-8def-0000000000b1"),
    kind,
    value,
    purpose: Option.fromUndefinedOr(fields.purpose),
    isPreferred: fields.isPreferred ?? false,
  });

const partyWith = (fields: Parameters<typeof withFields>[1]) =>
  Effect.map(newParty(), (party) => withFields(party, fields)).pipe(
    Effect.provideService(Id.IdGenerator, {
      next: Effect.succeed("0190a6e4-1c2d-7abc-8def-0000000000d1"),
    }),
    as("ana"),
  );

describe("the address of a document", () => {
  it.effect("is the one its profile names, or the default of the best type", () =>
    Effect.gen(function* () {
      const party = yield* partyWith({
        addresses: [
          addressOf(1, "registered"),
          addressOf(2, "billing", false),
          addressOf(3, "postal"),
        ],
      });
      const lineFor = (
        purpose: PartySnapshot.Purpose,
        named: Option.Option<Party.PartyAddressId>,
      ) => Option.map(PartySnapshot.addressFor(party, purpose, named), ({ lines }) => lines.join());
      expect(lineFor("billing", Option.some(addressId(2)))).toEqual(Option.some("2 First St"));
      expect(lineFor("remittance", Option.none())).toEqual(Option.some("3 First St"));
      // One that the party no longer has.
      expect(lineFor("billing", Option.some(addressId(9)))).toEqual(Option.some("3 First St"));
      // Goods go nowhere that was not given for them.
      expect(lineFor("shipping", Option.none())).toEqual(Option.none());
    }),
  );
});

describe("the contact of a document", () => {
  it.effect("is the one kept for its purpose, or the preferred one of its kind", () =>
    Effect.gen(function* () {
      const party = yield* partyWith({
        contactMechanisms: [
          reachedBy("email", "all@example.com", { isPreferred: true }),
          reachedBy("email", "bills@example.com", { purpose: "Billing" }),
          reachedBy("phone", "02 5550 1234"),
        ],
      });
      expect(PartySnapshot.contactFor(party, "billing", "email")).toEqual(
        Option.some("bills@example.com"),
      );
      expect(PartySnapshot.contactFor(party, "shipping", "email")).toEqual(
        Option.some("all@example.com"),
      );
      expect(PartySnapshot.contactFor(party, "billing", "phone")).toEqual(Option.none());
    }),
  );
});
