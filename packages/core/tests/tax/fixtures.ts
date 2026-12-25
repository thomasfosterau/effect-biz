import * as Settings from "../../src/tax/Settings.ts";
import * as TaxCode from "../../src/tax/TaxCode.ts";
import { company, day, percent } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";

/** An id for each number up to 9. */
export const codeId = (index: number) =>
  TaxCode.TaxCodeId.make(`0190a6e4-1c2d-7abc-8def-00000000001${index}`);

const { fields } = TaxCode.TaxCode;

/** A code for sales, at 10% since July 2000 unless a case says otherwise. */
export const codeOf = (
  index: number,
  over: Partial<Pick<TaxCode.TaxCode, "use" | "kind" | "rates" | "audit">> = {},
) =>
  new TaxCode.TaxCode({
    id: codeId(index),
    companyId: company,
    code: fields.code.make(`T${index}`),
    name: fields.name.make(`Tax ${index}`),
    use: "sales",
    kind: "taxable",
    rates: [{ from: day("2000-07-01"), percentage: percent("10") }],
    audit,
    ...over,
  });

/** What a company says of its tax. */
export const settingsOf = (over: Partial<Pick<Settings.Settings, "basis" | "rules">>) =>
  new Settings.Settings({
    id: Settings.SettingsId.make("0190a6e4-1c2d-7abc-8def-0000000000d1"),
    companyId: company,
    ...Settings.unset,
    audit,
    ...over,
  });
