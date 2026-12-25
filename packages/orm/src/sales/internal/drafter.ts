/** Writes the header and the lines of a draft, which quotations and orders share. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import {
  type CreateInput,
  type Document,
  Documents,
  Drafting,
  type UpdateInput,
  violation,
} from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import { linePricing } from "./linePricing.js";

/** What pricing a document's lines sets of it. */
type Priced = Pick<Document, "lines" | "totals" | "isTaxInclusive" | "steps" | "pricedOn">;

/** What pricing a document's lines depends on. */
type Priceable = Pick<
  Document,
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

const dependencies = Effect.all(
  {
    parties: Effect.service(Parties.Parties),
    stored: Effect.service(PartyRepository.PartyRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    registry: Effect.service(Extension.ExtensionRegistry),
    ids: Effect.service(Id.IdGenerator),
    pricing: linePricing,
  },
  { concurrency: 1 },
);

/** What writes a draft, over the layer's services. */
export const drafter = (entity: string) =>
  Effect.map(dependencies, ({ parties, stored, profiles, registry, ids, pricing }) => {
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
      const drafted: Drafting.Drafted = yield* pricing.draft(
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
      pricing,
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
        input: CreateInput,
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
        const drafted: Drafting.Drafted = yield* pricing.draft(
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
        doc: Document,
        input: UpdateInput,
      ) {
        const { billToId, shipToId, contactId, salesRepId, extensions, ...rest } = input;
        const written =
          billToId === undefined && shipToId === undefined
            ? {}
            : yield* snapshots(company, {
                billToId: billToId ?? doc.billTo.partyId,
                shipToId: shipToId ?? doc.shipTo.partyId,
              });
        const next: Document = {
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
        const line = yield* Documents.lineOf(doc, id);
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
        yield* Documents.lineOf(doc, id);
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
