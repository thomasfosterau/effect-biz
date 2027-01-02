/** Works out what is on an invoice: its lines, its tax, what is due when, and who it is for. */

import { asSystem } from "../../internal/asSystem.js";
import { productsAs } from "../../catalogue/internal/reading.js";
import { profilesAs } from "../../party/internal/reading.js";
import { invoicingLookUp } from "./lookUp.js";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import { Rules } from "@thomasfosterau/effect-biz/invoicing/ProviderInternal";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** What of an invoice its tax and due days depend on. */
export type Header = Pick<
  Invoice.Invoice,
  "customerId" | "currency" | "isTaxInclusive" | "paymentTerms" | "lines"
>;

/** What a company has not set up yet: a draft has no tax then, and can still be written. */
const isMissing = ({ code }: BizError.BusinessRuleViolation) =>
  code === "tax.no-code" || code === "tax.no-rate";

/** Reads another module as the system principal, for a company. */
const asWorker =
  (service: string, { id }: Company.Company) =>
  <A, E extends BizError.BizError, R>(self: Effect.Effect<A, E | BizError.Forbidden, R>) =>
    self.pipe(Tenancy.withCompany(id), asSystem(invoicingLookUp.name, service));

/** A variant of some products, with its own. */
const variantIn = (found: ReadonlyArray<Product.Product>, id: Product.VariantId) =>
  Effect.fromOption(
    Array.head(
      Array.flatMap(found, (product) =>
        Array.map(
          Array.filter(product.variants, (variant) => variant.id === id),
          (variant) => ({ product, variant }),
        ),
      ),
    ),
    () => new BizError.NotFound({ entity: "Variant", id }),
  );

const dependencies = Effect.all(
  {
    products: productsAs(invoicingLookUp),
    profiles: profilesAs(invoicingLookUp),
    taxes: Effect.service(Taxes.Taxes),
    terms: Effect.service(PaymentTerms.PaymentTerms),
    ids: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

/** What works invoices out, over the layer's services. */
export const makeWorkings = Effect.map(
  dependencies,
  ({ products, profiles, taxes, terms, ids }) => {
    const profileOf = ({ id }: Company.Company, customerId: Party.PartyId) =>
      profiles.customerOf(id, customerId);

    /** The products of some variants, archived ones too: what was sold is billed. */
    const productsOf = (wanted: ReadonlyArray<Product.VariantId>) =>
      Array.isReadonlyArrayNonEmpty(wanted)
        ? everyPage((page) =>
            products.find({ variantIds: wanted, archived: "include" }, page),
          ).pipe(Effect.catchTag("ValidationError", Effect.die))
        : Effect.succeed([]);

    /** The tax on an invoice as it is on a day, which every line must have. */
    const taxOn = Effect.fnUntraced(function* (
      company: Company.Company,
      { currency, isTaxInclusive, lines }: Header,
      treatment: Option.Option<string>,
      on: CalendarDate.CalendarDate,
    ) {
      return yield* taxes
        .calculate({
          use: "sales",
          on,
          currency,
          isTaxInclusive,
          ...(Option.isSome(treatment) && { treatment: treatment.value }),
          lines: Array.map(lines, ({ id, amount, taxCategory, taxCodeId }) => ({
            id,
            amount,
            ...(Option.isSome(taxCategory) && { category: taxCategory.value }),
            ...(Option.isSome(taxCodeId) && { taxCodeId: taxCodeId.value }),
          })),
        })
        .pipe(asWorker("Taxes", company));
    });

    /** What an invoice takes from its customer's profile as it is now: how they are taxed, and booked. */
    const termsOf = (company: Company.Company, { customerId }: Header) =>
      Effect.map(profileOf(company, customerId), (profile) => ({
        treatment: Option.flatMap(profile, ({ taxTreatment }) => taxTreatment),
        accountCategory: Option.flatMap(profile, ({ accountCategory }) => accountCategory),
      }));

    /** What of a total is due when. */
    const scheduleOf = (
      company: Company.Company,
      paymentTerms: Header["paymentTerms"],
      on: CalendarDate.CalendarDate,
      total: Money.Money,
    ) =>
      Option.match(paymentTerms, {
        onNone: () => Effect.succeed(new PaymentTerm.Schedule(Rules.dueAtOnce(on, total))),
        onSome: (code) =>
          terms.schedule({ code, on, total }).pipe(asWorker("PaymentTerms", company)),
      });

    return {
      profileOf,
      generate: <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
        Effect.provideService(Id.generate(schema), Id.IdGenerator, ids),
      /** New lines of an invoice in a currency. */
      linesOf: Effect.fnUntraced(function* (
        { rounding }: Company.Company,
        currency: Invoice.Invoice["currency"],
        wanted: ReadonlyArray<Document.LineInput>,
      ) {
        const found = yield* productsOf(
          Array.dedupe(
            Array.flatMap(wanted, ({ variantId }) => (variantId === undefined ? [] : [variantId])),
          ),
        );
        return yield* Effect.forEach(
          wanted,
          Effect.fnUntraced(function* (input) {
            const amount = yield* Effect.fromResult(Rules.amountOf(input, currency, rounding.mode));
            const billed = yield* Effect.transposeOption(
              Option.map(Option.fromUndefinedOr(input.variantId), (id) => variantIn(found, id)),
            );
            const product = Option.map(billed, (each) => each.product);

            return new Document.Line({
              id: yield* Effect.provideService(Id.generate(Document.LineId), Id.IdGenerator, ids),
              variantId: Option.map(billed, ({ variant }) => variant.id),
              productId: Option.map(product, ({ id }) => id),
              sku: Option.flatMap(billed, ({ variant }) => variant.sku),
              description: Option.getOrElse(
                Option.orElse(Option.fromUndefinedOr(input.description), () =>
                  Option.map(product, ({ name }) => name),
                ),
                () => "",
              ),
              quantity: Option.fromUndefinedOr(input.quantity),
              unitPrice: Option.fromUndefinedOr(input.unitPrice),
              amount,
              taxCategory: Option.orElse(Option.fromUndefinedOr(input.taxCategory), () =>
                Option.flatMap(product, ({ taxCategory }) => taxCategory),
              ),
              taxCodeId: Option.fromUndefinedOr(input.taxCodeId),
              accountCategory: Option.orElse(Option.fromUndefinedOr(input.accountCategory), () =>
                Option.flatMap(product, ({ accountCategory }) => accountCategory),
              ),
              dimensions: input.dimensions ?? DimensionSet.empty,
              source: Option.fromUndefinedOr(input.source),
            });
          }),
          { concurrency: 1 },
        );
      }),
      /** What a draft would come to if it were issued on a day, as far as that is known. */
      preview: Effect.fnUntraced(function* (
        company: Company.Company,
        header: Header,
        date: CalendarDate.CalendarDate,
      ) {
        const { treatment, accountCategory } = yield* termsOf(company, header);
        const tax = yield* taxOn(company, header, treatment, date).pipe(
          Effect.asSome,
          Effect.catchTag("BusinessRuleViolation", (error) =>
            isMissing(error) ? Effect.succeedNone : Effect.fail(error),
          ),
        );
        const total = Rules.totalDue(header.currency, header.lines, tax);
        const schedule = yield* scheduleOf(company, header.paymentTerms, date, total);

        return { accountCategory, date, tax, total, schedule, dueOn: schedule.dueOn };
      }),
      /** What an invoice comes to as it is issued on a day. */
      settle: Effect.fnUntraced(function* (
        company: Company.Company,
        header: Header,
        date: CalendarDate.CalendarDate,
      ) {
        const { treatment, accountCategory } = yield* termsOf(company, header);
        const tax = yield* taxOn(company, header, treatment, date);
        const schedule = yield* scheduleOf(company, header.paymentTerms, date, tax.gross);

        return {
          accountCategory,
          date,
          tax,
          total: tax.gross,
          schedule,
          dueOn: schedule.dueOn,
        };
      }),
    };
  },
);
