/** Works out what is on an invoice: its lines, its tax, what is due when, and who it is for. */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import { Rules } from "@thomasfosterau/effect-biz/invoicing/ProviderInternal";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** The name of the system principal that reads what an invoice's tax and terms depend on. */
export const NAME = "invoicing.work-out";

/** What of an invoice its tax and due days depend on. */
export type Header = Pick<
  Invoice.Invoice,
  "customerId" | "currency" | "isTaxInclusive" | "paymentTerms" | "lines"
>;

/** What a company has not set up yet: a draft has no tax then, and can still be written. */
const isMissing = ({ code }: BizError.BusinessRuleViolation) =>
  code === "tax.no-code" || code === "tax.no-rate";

/**
 * Reads another module as the system principal, for a company: whoever writes
 * an invoice may have nothing to do with its tax settings.
 */
const asSystem =
  (service: string, { id }: Company.Company) =>
  <A, E extends BizError.BizError, R>(self: Effect.Effect<A, E | BizError.Forbidden, R>) =>
    self.pipe(
      Effect.catchTag("Forbidden", () => Effect.fail(new BizError.Unavailable({ service }))),
      Tenancy.withCompany(id),
      Authorization.withActor(),
      Auth.System.provide(NAME),
    );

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
    products: Effect.service(ProductRepository.ProductRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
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
      profiles.customers.get(Profile.profileIdOf(id, customerId)).pipe(
        Effect.asSome,
        Effect.catchTag("NotFound", () => Effect.succeedNone),
      );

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
      { customerId, currency, isTaxInclusive, lines }: Header,
      on: CalendarDate.CalendarDate,
    ) {
      const profile = yield* profileOf(company, customerId);
      const treatment = Option.flatMap(profile, ({ taxTreatment }) => taxTreatment);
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
        .pipe(asSystem("Taxes", company));
    });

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
          terms.schedule({ code, on, total }).pipe(asSystem("PaymentTerms", company)),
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
        const tax = yield* taxOn(company, header, date).pipe(
          Effect.asSome,
          Effect.catchTag("BusinessRuleViolation", (error) =>
            isMissing(error) ? Effect.succeedNone : Effect.fail(error),
          ),
        );
        const total = Rules.totalDue(header.currency, header.lines, tax);
        const schedule = yield* scheduleOf(company, header.paymentTerms, date, total);

        return { date, tax, total, schedule, dueOn: schedule.dueOn };
      }),
      /** What an invoice comes to as it is issued on a day. */
      settle: Effect.fnUntraced(function* (
        company: Company.Company,
        header: Header,
        date: CalendarDate.CalendarDate,
      ) {
        const tax = yield* taxOn(company, header, date);
        const schedule = yield* scheduleOf(company, header.paymentTerms, date, tax.gross);

        return { date, tax, total: tax.gross, schedule, dueOn: schedule.dueOn };
      }),
    };
  },
);
