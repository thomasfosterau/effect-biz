/**
 * The modules that this host embeds. Each has a file of its own with its actions, its subscribers
 * and its part of the demo data, so that adding to one changes no other's.
 */
import { assets } from "./modules/assets.ts";
import { bills } from "./modules/bills.ts";
import { catalogue } from "./modules/catalogue.ts";
import { configurator } from "./modules/configurator.ts";
import { crm } from "./modules/crm.ts";
import { dimensions } from "./modules/dimensions.ts";
import { exchangeRates } from "./modules/exchangeRates.ts";
import { hr } from "./modules/hr.ts";
import { imports } from "./modules/imports.ts";
import { inventory } from "./modules/inventory.ts";
import { invoicing } from "./modules/invoicing.ts";
import { ledger } from "./modules/ledger.ts";
import { manufacturing } from "./modules/manufacturing.ts";
import { party } from "./modules/party.ts";
import { payables } from "./modules/payables.ts";
import { paymentTerms } from "./modules/paymentTerms.ts";
import { payroll } from "./modules/payroll.ts";
import { purchasing } from "./modules/purchasing.ts";
import { receivables } from "./modules/receivables.ts";
import { sales } from "./modules/sales.ts";
import { service } from "./modules/service.ts";
import { tax } from "./modules/tax.ts";
import { webhooks } from "./modules/webhooks.ts";
import { workflow } from "./modules/workflow.ts";

export const modules = [
  assets,
  bills,
  catalogue,
  configurator,
  crm,
  dimensions,
  exchangeRates,
  hr,
  imports,
  inventory,
  invoicing,
  ledger,
  manufacturing,
  party,
  payables,
  paymentTerms,
  payroll,
  purchasing,
  receivables,
  sales,
  service,
  tax,
  webhooks,
  workflow,
];
