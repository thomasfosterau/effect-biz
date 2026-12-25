/** What a lead gives the parties it becomes: the pure half of a conversion. */

import * as Party from "../../party/Party.js";
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type * as Consent from "../Consent.js";
import * as Lead from "../Lead.js";

/** Who a lead is and how to reach them, as its input gives them. */
export const contactOf = ({ person, organisationName, email, phone }: Lead.CaptureInput) => ({
  person: Option.map(
    Option.fromUndefinedOr(person),
    ({ givenName, familyName }) =>
      new Lead.Name({ givenName, familyName: Option.fromUndefinedOr(familyName) }),
  ),
  organisationName: Option.fromUndefinedOr(organisationName),
  email: Option.fromUndefinedOr(email),
  phone: Option.fromUndefinedOr(phone),
});

/** What somebody gave, as an enquiry made then. */
export const enquiryOf = (input: Lead.CaptureInput, at: DateTime.Utc) =>
  new Lead.Enquiry({
    ...contactOf(input),
    at,
    source: input.source,
    message: Option.fromUndefinedOr(input.message),
    marketing: Option.fromUndefinedOr(input.marketing),
  });

/** How to reach a lead, as ways of reaching a party. */
export const mechanismsOf = ({
  email,
  phone,
}: Lead.Lead): ReadonlyArray<Party.ContactMechanismInput> => [
  ...Array.map(Option.toArray(email), (value) => ({ kind: "email" as const, value })),
  ...Array.map(Option.toArray(phone), (value) => ({ kind: "phone" as const, value })),
];

/** The organisation a lead names, as a party to create. The person's address is theirs, when there is one. */
export const organisationOf = (lead: Lead.Lead): Option.Option<Party.CreateInput> =>
  Option.map(lead.organisationName, (legalName) => ({
    details: new Party.Organisation({ legalName, tradingNames: [] }),
    roles: ["prospect"],
    contactMechanisms: Option.isSome(lead.person) ? [] : mechanismsOf(lead),
  }));

/** The person a lead is, as a party to create. */
export const personOf = (lead: Lead.Lead): Option.Option<Party.CreateInput> =>
  Option.map(lead.person, ({ givenName, familyName }) => ({
    details: new Party.Person({ givenName, familyName, preferredName: Option.none() }),
    roles: [Option.isSome(lead.organisationName) ? "contact" : "prospect"],
    contactMechanisms: mechanismsOf(lead),
  }));

/** A change to a consent before the actor who records it is known. */
type Agreed = Pick<Consent.Change, "status" | "basis" | "source" | "wordingVersion" | "at">;

/** The marketing a lead agreed to on a channel, as the changes of a consent, dated when they did. */
export const agreedTo = (
  { enquiries }: Lead.Lead,
  channel: Consent.Channel,
): ReadonlyArray<Agreed> =>
  Array.flatMap(enquiries, ({ marketing, at }) =>
    Array.map(
      Option.toArray(Option.filter(marketing, ({ channels }) => channels.includes(channel))),
      ({ source, wordingVersion }) => ({
        status: "granted" as const,
        basis: Option.some("express" as const),
        source,
        wordingVersion: Option.some(wordingVersion),
        at,
      }),
    ),
  );
