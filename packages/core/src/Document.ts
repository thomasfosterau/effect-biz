/**
 * The data of a printed document: a purchase order, an invoice or a payslip,
 * with everything a template needs to lay it out and nothing it must look up.
 *
 * A module declares each of its documents with {@link define}: the fields it
 * adds to the {@link Head} that every document has, and its labels in English.
 * {@link writer} then gives what the module fills them with, in one locale:
 * each amount, day, quantity and percentage is its exact value and the `text`
 * that the locale writes it as, which is never rounded.
 *
 * What a company's documents look like is asked of the host's
 * {@link Branding}, and the labels in other languages of {@link Labels},
 * which `./Localisation` builds over locale packages. Nothing here renders.
 *
 * See {@link define} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as BigDecimal from "effect/BigDecimal";
import * as Address from "./Address.js";
import * as BizError from "./BizError.js";
import * as CalendarDate from "./CalendarDate.js";
import * as Company from "./Company.js";
import type * as Country from "./Country.js";
import * as Currency from "./Currency.js";
import * as Decimal from "./Decimal.js";
import * as EntityRef from "./EntityRef.js";
import type * as Identifier from "./Identifier.js";
import * as Money from "./Money.js";
import * as NumberSequence from "./NumberSequence.js";
import * as Percentage from "./Percentage.js";
import * as PersonalData from "./PersonalData.js";
import * as Quantity from "./Quantity.js";
import * as Tenancy from "./Tenancy.js";

/** An amount of money, and how it is written. */
export const Amount = Schema.Struct({
  /** The exact amount. */
  value: Money.Money,
  /** As the locale writes it: `"$1,250.00"`. */
  text: Schema.String,
});

/** An amount of money, and how it is written. */
export type Amount = typeof Amount.Type;

/** A day, and how it is written. */
export const Day = Schema.Struct({
  /** The day. */
  value: CalendarDate.CalendarDate,
  /** As the locale writes it: `"2 January 2027"`. */
  text: Schema.String,
});

/** A day, and how it is written. */
export type Day = typeof Day.Type;

/** A quantity, and how it is written. */
export const Count = Schema.Struct({
  /** The exact quantity. */
  value: Quantity.Quantity,
  /** As the locale writes it, with the code of its unit: `"1,000 EA"`. */
  text: Schema.String,
});

/** A quantity, and how it is written. */
export type Count = typeof Count.Type;

/** A percentage, and how it is written. */
export const Share = Schema.Struct({
  /** The exact percentage. */
  value: Percentage.Percentage,
  /** As the locale writes it: `"12.5%"`. */
  text: Schema.String,
});

/** A percentage, and how it is written. */
export type Share = typeof Share.Type;

/** An identifier, and what it is called. */
export const Registration = Schema.Struct({
  /** Its scheme: `"AU.ABN"`. */
  scheme: Schema.NonEmptyString,
  /** What the scheme is called: `"ABN"`. */
  label: Schema.String,
  /** The identifier. */
  value: Schema.NonEmptyString.pipe(PersonalData.annotate("identity")),
});

/** An identifier, and what it is called. */
export type Registration = typeof Registration.Type;

const optionalText = Schema.OptionFromNullOr(Schema.String);

/** The company that a document is from. */
export const Issuer = Schema.Struct({
  /** The name it trades under, or else its legal name. */
  name: Schema.NonEmptyString,
  /** Its registered legal name. */
  legalName: Schema.NonEmptyString,
  /** Its registrations. */
  registrations: Schema.Array(Registration),
  /** Its address as printed; empty where the host's {@link Branding} has none. */
  addressLines: Schema.Array(Schema.String),
  /** Its email address. */
  email: optionalText,
  /** Its phone number. */
  phone: optionalText,
  /** Its website. */
  website: optionalText,
  /** The URL of its logo. */
  logo: optionalText,
  /** The colour of its documents, as CSS writes it. */
  colour: optionalText,
  /** What it prints at the foot of each. */
  footer: optionalText,
});

/** The company that a document is from. */
export type Issuer = typeof Issuer.Type;

const Name = Schema.NonEmptyString.pipe(PersonalData.annotate("identity"));
const Contact = Schema.OptionFromNullOr(Schema.NonEmptyString).pipe(
  PersonalData.annotate("contact"),
);
const AddressLines = Schema.Array(Schema.String.pipe(PersonalData.annotate("contact")));

/** Who a document is for. Personal data. */
export const Recipient = Schema.Struct({
  /** The name they go by. */
  name: Name,
  /** Their legal name. */
  legalName: Name,
  /** Their identifiers. */
  registrations: Schema.Array(Registration),
  /** Their address as printed; empty without one. */
  addressLines: AddressLines,
  /** Their email address. */
  email: Contact,
  /** Their phone number. */
  phone: Contact,
});

/** Who a document is for. */
export type Recipient = typeof Recipient.Type;

/** Somewhere that a document names, such as where goods go. Personal data: it may be somebody's home. */
export const Place = Schema.Struct({
  /** What it is called, or who is there. */
  name: Name,
  /** Its address as printed; empty without one. */
  addressLines: AddressLines,
});

/** Somewhere that a document names. */
export type Place = typeof Place.Type;

/** What was printed: an entity, as it was at one version. */
export const Source = Schema.Struct({
  ...EntityRef.fields,
  /** The version of it that the data is of. */
  version: Schema.Int,
});

/** What was printed. */
export type Source = typeof Source.Type;

type LabelFields<Label extends string> = { readonly [K in Label]: typeof Schema.String };

const headFields = {
  /** The company it is from, whose templates it is laid out with. */
  companyId: Tenancy.CompanyId,
  /** What was printed. */
  source: Source,
  /** The BCP 47 locale it is written in. */
  locale: Schema.NonEmptyString,
  /** What kind of document it says it is: `"Purchase order"`. */
  title: Schema.String,
  /** Its number; a draft may have none. */
  number: Schema.OptionFromNullOr(NumberSequence.DocumentNumber),
  /** What a reader must see first, such as that it is a draft or was cancelled. */
  notice: optionalText,
  /** Who it is from. */
  issuer: Issuer,
  /** Who it is for. */
  recipient: Schema.OptionFromNullOr(Recipient),
};

/** The fields that every document has. */
export type HeadFields<Type extends string, Label extends string> = typeof headFields & {
  /** The type of document, which a template is chosen by. */
  readonly type: Schema.Literal<Type>;
  /** What its parts are called, in its language. */
  readonly labels: Schema.Struct<LabelFields<Label>>;
};

/** What every document has. */
export type Head<Type extends string, Label extends string> = Schema.Struct.Type<
  typeof headFields
> & {
  /** The type of document. */
  readonly type: Type;
  /** What its parts are called, in its language. */
  readonly labels: Readonly<Record<Label, string>>;
};

/** A kind of printed document. */
export interface Definition<
  Type extends string,
  Label extends string,
  Fields extends Schema.Struct.Fields,
> {
  /** Its name: lower case, with hyphens. */
  readonly type: Type;
  /** What its parts are called in English. `title` is its own name. */
  readonly labels: Readonly<Record<Label | "title", string>>;
  /** Its data. */
  readonly schema: Schema.Struct<HeadFields<Type, Label | "title"> & Fields>;
}

/**
 * Declares a kind of printed document: what its data has besides the
 * {@link Head}, and what its parts are called in English.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Company from "@thomasfosterau/effect-biz/Company";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Document from "@thomasfosterau/effect-biz/Document";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const Receipt = Document.define("receipt", {
 *   fields: { paid: Document.Amount },
 *   labels: { title: "Receipt", paid: "Paid", void: "Void" },
 * });
 *
 * const AUD = Currency.make("AUD");
 * const program = Effect.gen(function* () {
 *   const company = yield* Company.create({
 *     legalName: "Example Pty Ltd",
 *     tradingName: Option.none(),
 *     registrations: [],
 *     baseCurrency: AUD,
 *     country: Company.CountryCode.make("AU"),
 *     locale: "en-AU",
 *     timeZone: "Australia/Sydney",
 *     fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
 *     rounding: Money.halfEven(AUD),
 *   });
 *   const write = yield* Document.writer(company.id);
 *   return Receipt.schema.make({
 *     ...write.head(Receipt, {
 *       source: { entityKind: "Receipt", entityId: "1", version: 1 },
 *       number: Option.none(),
 *       notice: Option.none(),
 *       recipient: Option.none(),
 *     }),
 *     paid: write.amount(Money.make(Decimal.make("1250"), AUD)),
 *   });
 * });
 *
 * const { issuer, labels, paid } = Effect.runSync(
 *   program.pipe(
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("onboarding")),
 *     Effect.provide(
 *       Layer.mergeAll(
 *         Company.layerMemory,
 *         Id.layerSequential,
 *         Localisation.layerDefault,
 *         Document.layerUnbranded,
 *       ),
 *     ),
 *   ),
 * );
 * console.log(`${issuer.name}. ${labels.paid}: ${paid.text}`); // "Example Pty Ltd. Paid: $1,250.00"
 * ```
 */
export const define = <
  const Type extends string,
  Label extends string,
  Fields extends Schema.Struct.Fields,
>(
  type: Type,
  {
    fields,
    labels,
  }: {
    readonly fields: Fields;
    readonly labels: Readonly<Record<Label | "title", string>>;
  },
): Definition<Type, Label, Fields> => {
  const head: HeadFields<Type, Label | "title"> = {
    ...headFields,
    type: Schema.Literal(type),
    labels: Schema.Struct(Record.map(labels, () => Schema.String)),
  };
  return { type, labels, schema: Schema.Struct({ ...head, ...fields }) };
};

/** What a company puts on its documents, besides what its record says of it. */
export interface Brand {
  /** Its address. */
  readonly address?: Address.Address;
  /** Its email address. */
  readonly email?: string;
  /** Its phone number. */
  readonly phone?: string;
  /** Its website. */
  readonly website?: string;
  /** The URL of its logo. */
  readonly logo?: string;
  /** The colour of its documents, as CSS writes it. */
  readonly colour?: string;
  /** What it prints at the foot of each. */
  readonly footer?: string;
}

/** The port that knows what a company's documents look like. */
export class Branding extends Context.Service<
  Branding,
  {
    /** What the company puts on its documents. */
    readonly brandOf: (
      companyId: Tenancy.CompanyId,
    ) => Effect.Effect<Brand, BizError.Unavailable, Tenancy.TenantContext>;
  }
>()("@effect-biz/Document/Branding") {}

/** Documents that say only what the company's record does. */
export const layerUnbranded: Layer.Layer<Branding> = Layer.succeed(Branding, {
  brandOf: () => Effect.succeed({}),
});

/** What the parts of documents are called in one locale. */
export interface Translation {
  /** The BCP 47 locale: `"fr"` serves `"fr-CA"` too, where nothing closer does. */
  readonly locale: string;
  /**
   * The labels by key. `"total"` is that of every document, and
   * `"purchase-order.total"` that of one type, which wins. A scheme of
   * identifiers is `"identifier.AU.ABN"`.
   */
  readonly labels: Readonly<Record<string, string>>;
}

/** The port that knows what the parts of documents are called in other languages. */
export class Labels extends Context.Service<
  Labels,
  {
    /** What a part of a type of document is called in a locale, where that is known. */
    readonly labelOf: (part: {
      readonly locale: string;
      readonly type: string;
      readonly key: string;
    }) => Option.Option<string>;
  }
>()("@effect-biz/Document/Labels") {}

/** A locale, then each that is less specific: `"fr-CA"`, then `"fr"`. */
const fallbacksOf = (locale: string): ReadonlyArray<string> => {
  const parts = locale.toLowerCase().split("-");
  return Array.map(parts, (_, index) => parts.slice(0, parts.length - index).join("-"));
};

/** The port over the translations given. Of two for one label and locale, the last wins. */
export const makeLabels = (translations: ReadonlyArray<Translation>): Labels["Service"] => {
  const known: HashMap.HashMap<string, string> = HashMap.fromIterable(
    Array.flatMap(translations, ({ locale, labels }) =>
      Array.map(Record.toEntries(labels), ([key, label]): readonly [string, string] => [
        `${locale.toLowerCase()} ${key}`,
        label,
      ]),
    ),
  );
  return {
    labelOf: ({ locale, type, key }) =>
      Array.findFirst(
        Array.flatMap(fallbacksOf(locale), (each) => [`${each} ${type}.${key}`, `${each} ${key}`]),
        (each) => HashMap.get(known, each),
      ),
  };
};

/** What an {@link Issuer} is made of: a company, or what an entity kept of it. */
export interface IssuedBy extends Pick<
  Company.Company,
  "legalName" | "tradingName" | "registrations"
> {
  /** Its address, where the entity kept one: that of its {@link Brand} unless given. */
  readonly address?: Address.Address;
}

/** What a {@link Recipient} is made of: a party's snapshot is one. */
export interface IssuedTo {
  /** The name they go by. */
  readonly displayName: string;
  /** Their legal name. */
  readonly legalName: string;
  /** Their address. */
  readonly address: Option.Option<Address.Address>;
  /** That address as printed. */
  readonly addressLines: ReadonlyArray<string>;
  /** Their identifiers. */
  readonly identifiers: ReadonlyArray<Identifier.Identifier>;
  /** Their email address. */
  readonly email: Option.Option<string>;
  /** Their phone number. */
  readonly phone: Option.Option<string>;
}

/** What {@link Writer.head} is given. */
export interface HeadInput<Label extends string> {
  /** What is printed. */
  readonly source: Source;
  /** Its number. */
  readonly number: Option.Option<NumberSequence.DocumentNumber>;
  /** The label of what a reader must see first. */
  readonly notice: Option.Option<Label>;
  /** Who it is for. */
  readonly recipient: Option.Option<IssuedTo>;
  /** Who it is from, for an entity that kept that: the company as it is now unless given. */
  readonly issuer?: IssuedBy;
}

/** Writes the documents of one company in one locale. */
export interface Writer {
  /** The locale, in its canonical form. */
  readonly locale: string;
  /** What every document has. */
  readonly head: <Type extends string, Label extends string, Fields extends Schema.Struct.Fields>(
    definition: Definition<Type, Label, Fields>,
    input: HeadInput<Label | "title">,
  ) => Head<Type, Label | "title">;
  /** An amount, with every digit it has and at least the currency's own. */
  readonly amount: (value: Money.Money) => Amount;
  /** A day. */
  readonly day: (value: CalendarDate.CalendarDate) => Day;
  /** A quantity, with every digit it has. */
  readonly count: (value: Quantity.Quantity) => Count;
  /** A percentage, with every digit it has. */
  readonly share: (value: Percentage.Percentage) => Share;
  /** An address's printed lines, without its country for a reader who is in it. */
  readonly address: (
    address: Address.Address,
    reader: Option.Option<Country.CountryCode>,
  ) => ReadonlyArray<string>;
}

/** What a caller says of how a document is written. */
export const WriteOptions = Schema.Struct({
  /** The BCP 47 locale to write it in: the company's unless given. */
  locale: Schema.optionalKey(Schema.NonEmptyString),
});

/** What a caller says of how a document is written. */
export type WriteOptions = typeof WriteOptions.Type;

/** The locale in its canonical form, or a `ValidationError` for what is none. */
const canonical = (locale: string) =>
  Effect.try({
    try: () => Array.head(Intl.getCanonicalLocales(locale)),
    catch: () =>
      new BizError.ValidationError({
        issues: [new BizError.Issue({ path: ["locale"], message: "Not a BCP 47 locale" })],
      }),
  }).pipe(Effect.map(Option.getOrElse(() => locale)));

/** The most fraction digits that `Intl` writes. */
const maxDigits = 100;

const scaleOf = (value: BigDecimal.BigDecimal) =>
  Math.min(maxDigits, Math.max(0, BigDecimal.normalize(value).scale));

const isNumeric = (text: string): text is `${number}` => text !== "";

/** How a locale writes values. English stands in for a locale the runtime lacks, never its own default. */
const formatsOf = (locale: string) => {
  const locales = [locale, "en"];
  const days = new Intl.DateTimeFormat(locales, { dateStyle: "long", timeZone: "UTC" });
  /** As text, so that no digit passes through a float. */
  const number = (value: BigDecimal.BigDecimal, options: Intl.NumberFormatOptions, least = 0) => {
    const digits = Math.max(least, scaleOf(value));
    const format = new Intl.NumberFormat(locales, {
      ...options,
      minimumFractionDigits: least,
      maximumFractionDigits: digits,
    });
    return Option.match(Option.filter(Decimal.format(value, digits), isNumeric), {
      onNone: () => BigDecimal.format(value),
      onSome: (text) => format.format(text),
    });
  };
  return {
    amount: (value: Money.Money): Amount => ({
      value,
      text: number(
        value.amount,
        { style: "currency", currency: value.currency },
        Currency.minorUnits(value.currency),
      ),
    }),
    day: (value: CalendarDate.CalendarDate): Day => ({
      value,
      text: DateTime.formatIntl(DateTime.makeUnsafe(`${value}T00:00:00Z`), days),
    }),
    count: (value: Quantity.Quantity): Count => ({
      value,
      text: `${number(value.amount, {})} ${value.unit}`,
    }),
    share: (value: Percentage.Percentage): Share => ({
      value,
      text: number(value.value, { style: "unit", unit: "percent" }),
    }),
  };
};

/**
 * What writes a company's documents, in its own locale or the one given. A
 * locale that is not BCP 47 is a `ValidationError`.
 *
 * It authorises nothing: whoever reads the entity that is printed does.
 */
export const writer: (
  companyId: Tenancy.CompanyId,
  options?: WriteOptions,
) => Effect.Effect<
  Writer,
  BizError.NotFound | BizError.Unavailable | BizError.ValidationError,
  Address.AddressFormats | Branding | Company.CompanyRepository | Labels | Tenancy.TenantContext
> = /* @__PURE__ */ Effect.fn("Document.writer")(function* (companyId, options = {}) {
  const { print } = yield* Address.AddressFormats;
  const { labelOf } = yield* Labels;
  const company = yield* Company.get(companyId);
  const brand = yield* Branding.use(({ brandOf }) => brandOf(companyId));
  const locale = yield* canonical(options.locale ?? company.locale);

  const address: Writer["address"] = (each, reader) =>
    print(each, Option.match(reader, { onNone: () => ({}), onSome: (from) => ({ from }) }));

  const registrations = (type: string, identifiers: ReadonlyArray<Identifier.Identifier>) =>
    Array.map(identifiers, ({ scheme, value }): Registration => ({
      scheme,
      value,
      label: Option.getOrElse(labelOf({ locale, type, key: `identifier.${scheme}` }), () =>
        scheme.slice(scheme.lastIndexOf(".") + 1),
      ),
    }));

  const head: Writer["head"] = ({ type, labels: english }, input) => {
    const labels = Record.map(english, (label, key): string =>
      Option.getOrElse(labelOf({ locale, type, key }), () => label),
    );
    const issuer: IssuedBy = input.issuer ?? company;
    const { legalName, tradingName } = issuer;
    const from = issuer.address ?? brand.address;
    const reader = Option.flatMap(input.recipient, (each) => each.address).pipe(
      Option.match({ onNone: () => company.country, onSome: ({ country }) => country }),
    );
    return {
      type,
      companyId,
      source: input.source,
      locale,
      title: labels.title,
      number: input.number,
      notice: Option.map(input.notice, (key) => labels[key]),
      issuer: {
        name: Option.getOrElse(tradingName, () => legalName),
        legalName,
        registrations: registrations(type, issuer.registrations),
        addressLines: from === undefined ? [] : address(from, Option.some(reader)),
        email: Option.fromUndefinedOr(brand.email),
        phone: Option.fromUndefinedOr(brand.phone),
        website: Option.fromUndefinedOr(brand.website),
        logo: Option.fromUndefinedOr(brand.logo),
        colour: Option.fromUndefinedOr(brand.colour),
        footer: Option.fromUndefinedOr(brand.footer),
      },
      recipient: Option.map(input.recipient, (each) => ({
        name: each.displayName,
        legalName: each.legalName,
        registrations: registrations(type, each.identifiers),
        addressLines: each.addressLines,
        email: each.email,
        phone: each.phone,
      })),
      labels,
    };
  };

  return { ...formatsOf(locale), locale, head, address };
});
