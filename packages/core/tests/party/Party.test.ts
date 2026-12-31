import { expect, it } from "vite-plus/test";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import * as Record from "effect/Record";
import * as Party from "../../src/party/Party.ts";

it("marks every personal field of a party", () => {
  const personal = Record.filter(
    {
      displayName: Party.Party.fields.displayName,
      givenName: Party.Person.fields.givenName,
      familyName: Party.Person.fields.familyName,
      preferredName: Party.Person.fields.preferredName,
      identifiers: Party.Party.fields.identifiers,
      addresses: Party.Party.fields.addresses,
      contactMechanisms: Party.Party.fields.contactMechanisms,
      relationships: Party.Party.fields.relationships,
    },
    (schema) => !PersonalData.isPersonal(schema),
  );
  expect(Record.keys(personal)).toEqual([]);
});
