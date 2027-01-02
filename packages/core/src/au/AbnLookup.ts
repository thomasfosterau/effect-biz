/**
 * The port that asks the Australian Business Register who an ABN belongs to:
 * to check a supplier before paying them, or to fill in a customer's name. A
 * host fills it with an adapter over ABN Lookup's web services, which ask for a
 * key of its own.
 *
 * See {@link AbnLookup} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as PersonalData from "../PersonalData.js";
import * as Identifiers from "./Identifiers.js";

/** Whether an ABN is in use. */
export const Status = Schema.Literals(["active", "cancelled"]);

/** Whether an ABN is in use. */
export type Status = typeof Status.Type;

/** A name: a sole trader's is a person's. */
const Name = Schema.NonEmptyString.pipe(PersonalData.annotate("identity"));

/**
 * What the register says of one ABN. Only the number and its status are always
 * there: the register may leave out, or withhold, anything else.
 */
export class Registration extends Schema.Class<Registration, { readonly brand: unique symbol }>(
  "@effect-biz/au/AbnLookup/Registration",
)({
  /** The ABN. */
  abn: Identifiers.Abn,
  /** Whether it is in use. */
  status: Status,
  /** The day its status is from. */
  statusFrom: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The name of who holds it: a company's, or a person's. */
  name: Schema.OptionFromNullOr(Name),
  /** The business names they have registered. */
  businessNames: Schema.Array(Name),
  /** Its ACN or ARBN. */
  asicNumber: Schema.OptionFromNullOr(Identifiers.AsicNumber),
  /** What kind of entity it is: the register's code, `"PRV"`, and what it calls it. */
  entityType: Schema.OptionFromNullOr(
    Schema.Struct({ code: Schema.NonEmptyString, description: Schema.NonEmptyString }),
  ),
  /** The day it has been registered for GST from; `None` when it is not registered now. */
  gstFrom: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The state or territory of its main place of business: `"NSW"`. */
  state: Schema.OptionFromNullOr(Schema.NonEmptyString),
  /** The postcode of its main place of business. */
  postcode: Schema.OptionFromNullOr(Schema.NonEmptyString),
}) {}

/** One ABN that a search by name found. {@link Service.byAbn} has the rest of it. */
export class Match extends Schema.Class<Match, { readonly brand: unique symbol }>(
  "@effect-biz/au/AbnLookup/Match",
)({
  /** The ABN. */
  abn: Identifiers.Abn,
  /** Whether it is in use. */
  status: Status,
  /** The name that matched, which may be a business name or a former one. */
  name: Name,
  /** The state or territory of its main place of business. */
  state: Schema.OptionFromNullOr(Schema.NonEmptyString),
  /** The postcode of its main place of business. */
  postcode: Schema.OptionFromNullOr(Schema.NonEmptyString),
}) {}

/** What an {@link AbnLookup} does. */
export interface Service {
  /** What the register says of an ABN; `None` when nobody was given it. */
  readonly byAbn: (
    abn: Identifiers.Abn,
  ) => Effect.Effect<Option.Option<Registration>, BizError.Unavailable>;
  /** The same by ACN or ARBN; `None` when it has no ABN. */
  readonly byAsicNumber: (
    asicNumber: Identifiers.AsicNumber,
  ) => Effect.Effect<Option.Option<Registration>, BizError.Unavailable>;
  /** The ABNs whose names are like the one given, closest first; cancelled ones too. */
  readonly byName: (name: string) => Effect.Effect<ReadonlyArray<Match>, BizError.Unavailable>;
}

/**
 * The port that asks the Australian Business Register.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as AbnLookup from "@thomasfosterau/effect-biz/au/AbnLookup";
 * import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";
 *
 * const abn = Identifiers.Abn.make("51824753556");
 * const registration = new AbnLookup.Registration({
 *   abn,
 *   status: "active",
 *   statusFrom: Option.none(),
 *   name: Option.some("Example Pty Ltd"),
 *   businessNames: [],
 *   asicNumber: Option.none(),
 *   entityType: Option.none(),
 *   gstFrom: Option.none(),
 *   state: Option.some("ACT"),
 *   postcode: Option.some("2600"),
 * });
 *
 * // May they charge GST?
 * const program = AbnLookup.AbnLookup.use((lookup) =>
 *   Effect.map(
 *     lookup.byAbn(abn),
 *     Option.exists(({ gstFrom }) => Option.isSome(gstFrom)),
 *   ),
 * );
 *
 * console.log(Effect.runSync(program.pipe(Effect.provide(AbnLookup.layer([registration]))))); // false
 * ```
 */
export class AbnLookup extends Context.Service<AbnLookup, Service>()(
  "@effect-biz/au/AbnLookup/AbnLookup",
) {}

/** Every name a registration has, its own first. */
const namesOf = ({ name, businessNames }: Registration): ReadonlyArray<string> => [
  ...Option.toArray(name),
  ...businessNames,
];

/**
 * A register of the registrations given, for tests. It finds a name by any part
 * of it, whatever its case, in the order given.
 */
export const layer = (registrations: ReadonlyArray<Registration>): Layer.Layer<AbnLookup> =>
  Layer.succeed(
    AbnLookup,
    AbnLookup.of({
      byAbn: (abn) =>
        Effect.succeed(Array.findFirst(registrations, (registration) => registration.abn === abn)),
      byAsicNumber: (wanted) =>
        Effect.succeed(
          Array.findFirst(registrations, ({ asicNumber }) => Option.contains(asicNumber, wanted)),
        ),
      byName: (wanted) =>
        Effect.succeed(
          Array.flatMap(registrations, (registration) =>
            Option.toArray(
              Option.map(
                Array.findFirst(namesOf(registration), (name) =>
                  name.toLowerCase().includes(wanted.trim().toLowerCase()),
                ),
                (name) =>
                  new Match({
                    abn: registration.abn,
                    status: registration.status,
                    name,
                    state: registration.state,
                    postcode: registration.postcode,
                  }),
              ),
            ),
          ),
        ),
    }),
  );
