/** The tables of tax, declared once. */

import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Settings from "@thomasfosterau/effect-biz/tax/Settings";
import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { code, name, use, kind, rates } = TaxCode.TaxCode.fields;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const codes = declare.entity("tax_codes", TaxCode.TaxCodeId, {
    companyId: declare.id(Tenancy.CompanyId),
    code: declare.text(code),
    name: declare.text(name),
    use: declare.text(use),
    kind: declare.text(kind),
    rates: declare.json(rates),
  });
  const settings = declare.entity("tax_settings", Settings.SettingsId, {
    companyId: declare.id(Tenancy.CompanyId),
    basis: declare.text(Settings.Basis),
    rules: declare.json(Settings.Settings.fields.rules),
  });
  return {
    codes,
    settings,
    indexes: [
      ...declare.findIndexes(codes, {}),
      declare.index(codes, "code_key", [codes.tenantId, codes.companyId, lower(codes.code)], {
        unique: true,
      }),
      ...declare.findIndexes(settings, {}),
      declare.index(settings, "company_key", [settings.tenantId, settings.companyId], {
        unique: true,
      }),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "tax",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_tax",
      declared: Effect.map(tables, ({ codes, settings, indexes }) => [codes, settings, ...indexes]),
    },
  ],
});
