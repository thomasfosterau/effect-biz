/**
 * The service that lays printed documents out as HTML: with the template
 * that the document's company has of its own, or else the host's.
 *
 * See {@link DocumentTemplates} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as BizError from "../BizError.js";
import type * as Tenancy from "../Tenancy.js";
import * as DefaultTemplates from "./DefaultTemplates.js";
import type * as Template from "./Template.js";

/** The port that knows the templates that companies have of their own. */
export class CompanyTemplates extends Context.Service<
  CompanyTemplates,
  {
    /** A company's own template of a type of document; `None` where it has none. */
    readonly find: (
      companyId: Tenancy.CompanyId,
      type: string,
    ) => Effect.Effect<
      Option.Option<Template.Template>,
      BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/templates/DocumentTemplates/CompanyTemplates") {}

/** Every company has the host's templates. */
export const layerNoCompanyTemplates: Layer.Layer<CompanyTemplates> = Layer.succeed(
  CompanyTemplates,
  { find: () => Effect.succeedNone },
);

/**
 * The service that lays documents out. It authorises nothing: whoever read
 * the document did.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
 * import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
 * import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
 *
 * export const pageOf = Effect.fnUntraced(function* (id: Invoice.InvoiceId) {
 *   const documents = yield* InvoiceDocuments.InvoiceDocuments;
 *   const templates = yield* DocumentTemplates.DocumentTemplates;
 *   return yield* templates.render(yield* documents.invoice(id));
 * });
 *
 * console.log(typeof pageOf); // "function"
 * ```
 */
export class DocumentTemplates extends Context.Service<
  DocumentTemplates,
  {
    /**
     * The HTML page of a document. One that there is no template for, or
     * whose template is for another type, is `templates.no-template`.
     */
    readonly render: (
      document: Template.AnyDocument,
    ) => Effect.Effect<
      string,
      BizError.BusinessRuleViolation | BizError.Unavailable,
      Tenancy.TenantContext
    >;
  }
>()("@effect-biz/templates/DocumentTemplates/DocumentTemplates") {}

/** The service, with the host's templates of its own, each in place of the default of its type. */
export const layer = (
  own: ReadonlyArray<Template.Template> = [],
): Layer.Layer<DocumentTemplates, never, CompanyTemplates> =>
  Layer.effect(
    DocumentTemplates,
    Effect.map(CompanyTemplates, ({ find }) => {
      const templates = Array.appendAll(own, DefaultTemplates.all);
      return DocumentTemplates.of({
        render: Effect.fn("DocumentTemplates.render")(function* (document) {
          const { companyId, type } = document;
          const template = Option.orElse(yield* find(companyId, type), () =>
            Array.findFirst(templates, (each) => each.type === type),
          );
          const { markup } = yield* Effect.fromOption(
            Option.flatMap(template, ({ render }) => render(document)),
            () =>
              new BizError.BusinessRuleViolation({
                code: "templates.no-template",
                reason: `There is no template for a document of type ${type}`,
                details: Option.some({ type }),
              }),
          );

          return markup;
        }),
      });
    }),
  );
