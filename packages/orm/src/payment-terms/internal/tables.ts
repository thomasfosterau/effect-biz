/** The table of payment terms, declared once. */

import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { code, name, instalments } = PaymentTerm.PaymentTerm.fields;

/** The table as it is now, for the repository. */
export const tables = Tables.make((declare) => {
  const terms = declare.entity("payment_terms", PaymentTerm.PaymentTermId, {
    code: declare.text(code),
    name: declare.text(name),
    instalments: declare.json(instalments),
    earlyPayment: declare.json(PaymentTerm.EarlyPayment).nullable(),
  });
  return {
    terms,
    indexes: [
      ...declare.findIndexes(terms, { name: "text" }),
      declare.index(terms, "code_key", [terms.tenantId, lower(terms.code)], { unique: true }),
    ],
  };
});

/** The migrations that make it. */
export const module = Migrations.make({
  name: "payment-terms",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_payment_terms",
      declared: Effect.map(tables, ({ terms, indexes }) => [terms, ...indexes]),
    },
  ],
});
