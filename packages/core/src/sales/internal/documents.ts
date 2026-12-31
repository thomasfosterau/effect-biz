/** Writes the header and the lines of a draft, which quotations and orders share. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Company from "../../Company.js";
import * as Extension from "../../Extension.js";
import * as Id from "../../Id.js";
import * as Parties from "../../party/Parties.js";
import type * as Party from "../../party/Party.js";
import * as PartyRepository from "../../party/PartyRepository.js";
import * as Profile from "../../party/Profile.js";
import * as ProfileRepository from "../../party/ProfileRepository.js";
import * as Line from "../Line.js";
import * as Drafting from "./drafting.js";
import type * as Fields from "./fields.js";
import { violation } from "./service.js";

/** What pricing a document's lines sets of it. */
type Priced = Pick<Fields.Document, "lines" | "totals" | "isTaxInclusive" | "steps" | "pricedOn">;

/** What pricing a document's lines depends on. */
type Priceable = Pick<
  Fields.Document,
  | "customerId"
  | "channel"
  | "currency"
  | "isTaxInclusive"
  | "pricedOn"
  | "discount"
  | "shipTo"
  | "totals"
  | "lines"
>;

/** The line of a document with this id. */
export const lineOf = <L extends { readonly id: Line.LineId }>(
  { lines }: { readonly lines: ReadonlyArray<L> },
  id: Line.LineId,
): Effect.Effect<L, BizError.NotFound> =>
  Effect.fromOption(
    Array.findFirst(lines, (line) => line.id === id),
    () => new BizError.NotFound({ entity: "SalesLine", id }),
  );

/** Whether lines to add, or a change to one, set a price by hand. */
export const setsPrice = (inputs: ReadonlyArray<Line.LineInput>): boolean =>
  Array.some(
    inputs,
    ({ variantId, unitPrice }) => variantId !== undefined && unitPrice !== undefined,
  );

const dependencies = Effect.all(
  {
    parties: Effect.service(Parties.Parties),
    stored: Effect.service(PartyRepository.PartyRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    registry: Effect.service(Extension.ExtensionRegistry),
    ids: Effect.service(Id.IdGenerator),
    drafting: Drafting.makeDrafting,
  },
  { concurrency: 1 },
);

/** What writes a draft, over the layer's services. */
export const make = (entity: string) =>
  Effect.map(dependencies, ({ parties, stored, profiles, registry, ids, drafting }) => {
    const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
      Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);
    const survivor = (id: Party.PartyId) =>
      Effect.map(PartyRepository.survivorOf(stored, id), (party) => party.id);
    const survivorIn = (id: Option.Option<Party.PartyId>) =>
      Effect.transposeOption(Option.map(id, survivor));

    /** The parties as they are now, for the document to keep. */
    const snapshots = Effect.fnUntraced(function* (
      { id: companyId, country }: Company.Company,
      {
        billToId,
        shipToId,
      }: { readonly billToId: Party.PartyId; readonly shipToId: Party.PartyId },
    ) {
      return {
        billTo: yield* parties.snapshot(billToId, { purpose: "billing", companyId, from: country }),
        shipTo: yield* parties.snapshot(shipToId, {
          purpose: "shipping",
          companyId,
          from: country,
        }),
      };
    });

    /** A document's lines, or others, priced on its day or another. */
    const priced = Effect.fnUntraced(function* (
      company: Company.Company,
      doc: Priceable,
      wanted: ReadonlyArray<Drafting.Wanted> = Array.map(doc.lines, Drafting.keptOf),
      on: CalendarDate.CalendarDate = doc.pricedOn,
    ) {
      const drafted: Drafting.Drafted = yield* drafting.draft(
        company,
        {
          ...doc,
          pricedOn: on,
          isTaxInclusive: Option.some(doc.isTaxInclusive),
          shipTo: doc.shipTo.address,
        },
        wanted,
        on === doc.pricedOn ? Option.some(doc.totals.exchangeRate) : Option.none(),
      );

      return { ...drafted, pricedOn: on } satisfies Priced;
    });

    /** What is wanted by new lines, each with an id. */
    const wantedOf = (inputs: ReadonlyArray<Line.LineInput>) =>
      Effect.flatMap(Audit.stamp, (stamp) =>
        Effect.forEach(
          inputs,
          (input) => Effect.map(generate(Line.LineId), (id) => Drafting.wantedOf(id, input, stamp)),
          { concurrency: 1 },
        ),
      );

    return {
      drafting,
      generate,
      snapshots,
      priced,
      wantedOf,
      /** The extensions to store, checked. */
      extensions: (given: Extension.Extensions = {}) => registry.validate(entity, given),
      checkConditions: (conditions?: ReadonlyArray<Extension.Condition>) =>
        registry.checkConditions(entity, conditions),
      /** The fields of a new document, priced on a day. */
      opened: Effect.fnUntraced(function* (
        company: Company.Company,
        input: Fields.CreateInput,
        on: CalendarDate.CalendarDate,
      ) {
        const customer = yield* PartyRepository.survivorOf(stored, input.customerId);
        if (Audit.isArchived(customer)) {
          return yield* violation("customer-archived", "An archived customer buys nothing new", {
            customerId: customer.id,
          });
        }
        const profile = yield* profiles.customers
          .get(Profile.profileIdOf(company.id, customer.id))
          .pipe(
            Effect.asSome,
            Effect.catchTag("NotFound", () => Effect.succeedNone),
          );
        const currency =
          input.currency ??
          Option.getOrElse(
            Option.flatMap(profile, (known) => known.currency),
            () => company.baseCurrency,
          );
        const shared = {
          companyId: company.id,
          customerId: customer.id,
          contactId: yield* survivorIn(Option.fromUndefinedOr(input.contactId)),
          salesRepId: yield* survivorIn(
            Option.orElse(Option.fromUndefinedOr(input.salesRepId), () =>
              Option.flatMap(profile, ({ salesRepId }) => salesRepId),
            ),
          ),
          opportunityId: Option.fromUndefinedOr(input.opportunityId),
          ...(yield* snapshots(company, {
            billToId: input.billToId ?? customer.id,
            shipToId: input.shipToId ?? customer.id,
          })),
          currency,
          channel: Option.fromUndefinedOr(input.channel),
          paymentTerms: Option.orElse(Option.fromUndefinedOr(input.paymentTerms), () =>
            Option.flatMap(profile, ({ paymentTerms }) => paymentTerms),
          ),
          discount: Option.fromUndefinedOr(input.discount),
          extensions: yield* registry.validate(entity, input.extensions ?? {}),
        };
        const drafted: Drafting.Drafted = yield* drafting.draft(
          company,
          {
            ...shared,
            pricedOn: on,
            isTaxInclusive: Option.fromUndefinedOr(input.isTaxInclusive),
            shipTo: shared.shipTo.address,
          },
          yield* wantedOf(input.lines ?? []),
        );

        return { profile, fields: { ...shared, ...drafted, pricedOn: on } };
      }),
      /** A document with changes to its header, priced again when they matter to its prices. */
      updated: Effect.fnUntraced(function* (
        company: Company.Company,
        doc: Fields.Document,
        input: Fields.UpdateInput,
      ) {
        const { billToId, shipToId, contactId, salesRepId, extensions, ...rest } = input;
        const written =
          billToId === undefined && shipToId === undefined
            ? {}
            : yield* snapshots(company, {
                billToId: billToId ?? doc.billTo.partyId,
                shipToId: shipToId ?? doc.shipTo.partyId,
              });
        const next: Fields.Document = {
          ...doc,
          ...rest,
          ...written,
          contactId: contactId === undefined ? doc.contactId : yield* survivorIn(contactId),
          salesRepId: salesRepId === undefined ? doc.salesRepId : yield* survivorIn(salesRepId),
          extensions: {
            ...doc.extensions,
            ...(yield* registry.validate(entity, extensions ?? {})),
          },
        };

        const isRepriced =
          rest.isTaxInclusive !== undefined ||
          rest.channel !== undefined ||
          rest.discount !== undefined ||
          shipToId !== undefined;
        return isRepriced ? { ...next, ...(yield* priced(company, next)) } : next;
      }),
      /** The document's lines and one more. */
      withLines: Effect.fnUntraced(function* (
        company: Company.Company,
        doc: Priceable,
        inputs: ReadonlyArray<Line.LineInput>,
      ) {
        const added = yield* wantedOf(inputs);
        return yield* priced(company, doc, [...Array.map(doc.lines, Drafting.keptOf), ...added]);
      }),
      /** The document's lines with one changed. */
      withLine: Effect.fnUntraced(function* (
        company: Company.Company,
        doc: Priceable,
        id: Line.LineId,
        input: Line.LineUpdate,
      ) {
        const line = yield* lineOf(doc, id);
        const changed = yield* Effect.fromResult(
          Drafting.changedOf(line, input, yield* Audit.stamp),
        );
        return yield* priced(
          company,
          doc,
          Array.map(doc.lines, (each) => (each.id === id ? changed : Drafting.keptOf(each))),
        );
      }),
      /** The document's lines without one. */
      withoutLine: Effect.fnUntraced(function* (
        company: Company.Company,
        doc: Priceable,
        id: Line.LineId,
      ) {
        yield* lineOf(doc, id);
        return yield* priced(
          company,
          doc,
          Array.map(
            Array.filter(doc.lines, (each) => each.id !== id),
            Drafting.keptOf,
          ),
        );
      }),
    };
  });
