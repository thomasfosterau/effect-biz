import * as AccountEvent from "@thomasfosterau/effect-biz/ledger/AccountEvent";
import * as AccountMappingEvent from "@thomasfosterau/effect-biz/ledger/AccountMappingEvent";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as JournalEvent from "@thomasfosterau/effect-biz/ledger/JournalEvent";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as PeriodEvent from "@thomasfosterau/effect-biz/ledger/PeriodEvent";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

export const ledger = Module.make({
  catalogues: [
    Accounts.actions,
    Journals.actions,
    Balances.actions,
    Periods.actions,
    AccountMappings.actions,
  ],
  // They see what is closed, and which accounts the modules post to. Changing either is for admins.
  staff: [
    ...Module.every([Accounts.actions, Journals.actions, Balances.actions]),
    Periods.actions.action("read"),
    AccountMappings.actions.action("read"),
  ],
  trail: Array.flatten([
    AccountEvent.auditTrail,
    AccountMappingEvent.auditTrail,
    JournalEvent.auditTrail,
    PeriodEvent.auditTrail,
  ]),
  numbered: [[Journal.documentType, "J-{#}"]],
  accounts: [
    { code: "1000", name: "Bank", kind: "asset", cashFlow: "cash" },
    { code: "3000", name: "Share capital", kind: "equity" },
    { code: "3100", name: "Retained earnings", kind: "equity" },
    { code: "6000", name: "Rent", kind: "expense" },
    { code: "6100", name: "Exchange gains and losses", kind: "expense" },
  ],
  mapped: [
    [ExchangeAccounts.purposes.gain, "6100"],
    [ExchangeAccounts.purposes.loss, "6100"],
  ],
});
