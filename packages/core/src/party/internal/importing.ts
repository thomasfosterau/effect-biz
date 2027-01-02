/** What the importers of this module's records have in common. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Address from "../../Address.js";
import * as BizError from "../../BizError.js";
import * as Country from "../../Country.js";
import * as Party from "../Party.js";

/** Whether the file has a column for a field. */
export type Has<Cells> = (field: keyof Cells & string) => boolean;

const { value: contact } = Party.ContactMechanism.fields;

const reachedBy = (kind: Party.ContactKind) =>
  Schema.optionalKey(
    contact.check(
      Schema.makeFilter((value: string) => Party.isContactValue(kind, value), {
        identifier: `Contact.${kind}`,
        title: `Contact ${kind}`,
        description: `A well-formed ${kind}`,
        expected: `a valid ${kind}`,
      }),
    ),
  );

/** The ways of reaching a party, a column for each kind. */
export const Reaches = Schema.Struct({
  email: reachedBy("email"),
  phone: reachedBy("phone"),
  website: reachedBy("website"),
});

/** The ways of reaching a party, as a row has them. */
export type Reaches = typeof Reaches.Type;

/** The ways of reaching a party that a row gives. */
export const reachesOf = (row: Reaches): ReadonlyArray<Party.ContactMechanismInput> =>
  Array.getSomes(
    Array.map(Party.ContactKind.literals, (kind) =>
      Option.map(Option.fromUndefinedOr(row[kind]), (value) => ({ kind, value })),
    ),
  );

/** The ways that a party is not reached by yet, each to be the preferred one of its kind. */
export const newReaches = (
  row: Reaches,
  { contactMechanisms }: Party.Party,
): ReadonlyArray<Party.ContactMechanismInput> =>
  Array.map(
    Array.filter(
      reachesOf(row),
      ({ kind, value }) =>
        !Array.some(contactMechanisms, (each) => each.kind === kind && each.value === value),
    ),
    (reach) => ({ ...reach, makePreferred: true }),
  );

const { givenName } = Party.Person.fields;

/** The names of a person. */
export const Names = Schema.Struct({
  givenName: Schema.optionalKey(givenName),
  familyName: Schema.optionalKey(givenName),
  preferredName: Schema.optionalKey(givenName),
});

/** The names of a person, as a row has them. */
export type Names = typeof Names.Type;

/** The names that a row gives a person, over those that it says nothing of. */
export const personOf = (
  row: Names,
  stored: Option.Option<Party.Details>,
  has: Has<Names>,
): Party.Person => {
  const before = Option.filter(stored, Schema.is(Party.Person));
  const named = (field: "familyName" | "preferredName") =>
    has(field)
      ? Option.fromUndefinedOr(row[field])
      : Option.flatMap(before, (person) => person[field]);
  return new Party.Person({
    givenName: row.givenName ?? "",
    familyName: named("familyName"),
    preferredName: named("preferredName"),
  });
};

/** A line of an address. */
const Line = Schema.Trimmed.check(Schema.isNonEmpty());

/** A postal address. */
export const AddressCells = Schema.Struct({
  address1: Schema.optionalKey(Line),
  address2: Schema.optionalKey(Line),
  locality: Schema.optionalKey(Line),
  subdivision: Schema.optionalKey(Line),
  postcode: Schema.optionalKey(Line),
  country: Schema.optionalKey(Country.CountryCode),
});

/** A postal address, as a row has it. */
export type AddressCells = typeof AddressCells.Type;

/** What is missing of a row's address: nothing where it has none at all. */
export const addressIssues = (row: AddressCells) =>
  Record.some(AddressCells.fields, (_, field) => row[field] !== undefined)
    ? Array.map(
        Array.filter(["address1", "country"] as const, (field) => row[field] === undefined),
        (field) => ({ path: [field], issue: "An address needs a first line and a country" }),
      )
    : [];

/** The address of a row that has one. */
export const toAddress = (
  row: AddressCells & { readonly address1: string; readonly country: Country.CountryCode },
): Address.Address =>
  new Address.Address({
    lines: [row.address1, ...(row.address2 === undefined ? [] : [row.address2])],
    locality: Option.fromUndefinedOr(row.locality),
    subdivision: Option.fromUndefinedOr(row.subdivision),
    postcode: Option.fromUndefinedOr(row.postcode),
    country: row.country,
  });

/** The address that a row gives, if it gives one. */
export const addressOf = (row: AddressCells): Option.Option<Address.Address> =>
  Option.map(
    Option.all({
      address1: Option.fromUndefinedOr(row.address1),
      country: Option.fromUndefinedOr(row.country),
    }),
    (given) => toAddress({ ...row, ...given }),
  );

/** The columns that the parts of an address are in, by what a service calls them. */
export const addressColumns = {
  lines: "address1",
  locality: "locality",
  subdivision: "subdivision",
  postcode: "postcode",
  country: "country",
};

/**
 * Names what a service found wrong by the column that it came from: that of
 * the last part of its path which has one.
 */
export const atColumns =
  (columns: Readonly<Record<string, string>>) =>
  <A, E extends BizError.BizError, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.mapError(effect, (error): E | BizError.ValidationError =>
      Predicate.isTagged(error, "ValidationError")
        ? new BizError.ValidationError({
            issues: Array.map(error.issues, ({ path, message }) => {
              const column = Array.last(
                Array.getSomes(
                  Array.map(Array.filter(path, Predicate.isString), (part) =>
                    Record.get(columns, part),
                  ),
                ),
              );
              return new BizError.Issue({
                path: Option.match(column, { onNone: () => path, onSome: (found) => [found] }),
                message,
              });
            }),
          })
        : error,
    );
