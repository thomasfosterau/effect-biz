/**
 * A chart of accounts for a small Australian business to start from, and which
 * of its accounts each module posts to.
 *
 * No law sets a chart: this one is a common arrangement, with the accounts
 * that GST, wages and superannuation need. `./Starter` creates it for a
 * company, which then changes it as it likes.
 *
 * See {@link rulesFor} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type * as Account from "../ledger/Account.js";
import * as AccountMapping from "../ledger/AccountMapping.js";

/** An account to create. */
export interface StarterAccount extends Omit<Account.CreateInput, "parentId"> {
  /** The code of the group it is in. */
  readonly parent?: Account.Code;
}

/** An account of a group: its code and name, and what else there is to say of it. */
type Leaf = readonly [
  code: Account.Code,
  name: string,
  more?: Pick<Account.CreateInput, "isControl" | "description" | "cashFlow">,
];

const isControl = true;

const group = (
  kind: Account.Kind,
  code: Account.Code,
  name: string,
  leaves: ReadonlyArray<Leaf>,
): ReadonlyArray<StarterAccount> => [
  { code, name, kind, isGroup: true },
  ...Array.map(leaves, ([own, label, more]) => ({
    code: own,
    name: label,
    kind,
    parent: code,
    ...more,
  })),
];

/** The accounts, each group before what is in it. */
export const accounts: ReadonlyArray<StarterAccount> = [
  ...group("asset", "1-1000", "Current assets", [
    ["1-1100", "Bank account", { cashFlow: "cash" }],
    ["1-1200", "Accounts receivable", { isControl }],
    ["1-1300", "Stock on hand", { isControl }],
    ["1-1400", "Work in progress"],
    ["1-1500", "Prepayments"],
  ]),
  ...group("asset", "1-2000", "Non-current assets", [
    ["1-2100", "Plant and equipment", { cashFlow: "investing" }],
    [
      "1-2110",
      "Accumulated depreciation: plant and equipment",
      { description: "Takes off what plant and equipment cost" },
    ],
    ["1-2200", "Motor vehicles", { cashFlow: "investing" }],
    [
      "1-2210",
      "Accumulated depreciation: motor vehicles",
      { description: "Takes off what motor vehicles cost" },
    ],
  ]),
  ...group("liability", "2-1000", "Current liabilities", [
    ["2-1100", "Accounts payable", { isControl }],
    [
      "2-1200",
      "Goods received, not billed",
      { isControl, description: "What came from suppliers whose bills are still to come" },
    ],
    ["2-1210", "Freight, not billed", { description: "What it cost to get goods here" }],
    ["2-1310", "GST collected", { description: "1A of the activity statement" }],
    [
      "2-1320",
      "GST paid",
      { description: "1B of the activity statement: what is claimed back of GST collected" },
    ],
    [
      "2-1330",
      "Activity statement clearing",
      { description: "What a lodged statement comes to, until it is paid or refunded" },
    ],
    ["2-1400", "PAYG withholding payable"],
    ["2-1500", "Superannuation payable"],
    ["2-1600", "Wages payable"],
    ["2-1700", "Leave provisions"],
    ["2-1800", "Income tax payable"],
    ["2-1900", "Related companies"],
  ]),
  ...group("liability", "2-2000", "Non-current liabilities", [
    ["2-2100", "Loans", { cashFlow: "financing" }],
  ]),
  ...group("equity", "3-1000", "Equity", [
    ["3-1100", "Owner's capital"],
    ["3-1200", "Drawings and dividends"],
    [
      "3-1800",
      "Opening balances",
      { description: "What was brought in from other books. It is at nothing once all of it is" },
    ],
    [
      "3-1900",
      "Retained earnings",
      { description: "Choose it in the ledger's periods, for the closing of a year" },
    ],
  ]),
  ...group("income", "4-1000", "Income", [
    ["4-1100", "Sales"],
    ["4-1200", "Services"],
    ["4-1300", "Foreign exchange gains"],
    ["4-1900", "Other income"],
  ]),
  ...group("expense", "5-1000", "Cost of sales", [
    ["5-1100", "Cost of goods sold"],
    ["5-1200", "Stock adjustments"],
    ["5-1300", "Stock scrapped"],
    ["5-1400", "Purchase price differences"],
    ["5-1500", "Work done on orders"],
    ["5-1600", "Production cost differences"],
  ]),
  ...group("expense", "6-1000", "Operating expenses", [
    ["6-1100", "General expenses"],
    ["6-1110", "Advertising"],
    ["6-1120", "Bank fees"],
    ["6-1130", "Accounting and legal fees"],
    ["6-1140", "Insurance"],
    ["6-1150", "Rent"],
    ["6-1160", "Electricity, gas and water"],
    ["6-1170", "Phone and internet"],
    ["6-1180", "Office supplies"],
    ["6-1190", "Software and subscriptions"],
    ["6-1200", "Repairs and maintenance"],
    ["6-1210", "Motor vehicle expenses"],
    ["6-1220", "Travel"],
    ["6-1230", "Freight and couriers"],
    ["6-1240", "Depreciation"],
    ["6-1250", "Bad debts"],
  ]),
  ...group("expense", "6-2000", "Employment expenses", [
    ["6-2100", "Wages and salaries"],
    ["6-2200", "Superannuation"],
    ["6-2300", "Leave"],
    ["6-2400", "Payroll tax"],
    ["6-2500", "Workers' compensation insurance"],
  ]),
  ...group("expense", "6-3000", "Other expenses", [
    ["6-3100", "Interest"],
    ["6-3200", "Income tax"],
    ["6-3300", "Foreign exchange losses"],
  ]),
];

/** Which account a purpose is posted to, by the account's code. */
export interface StarterRule extends Omit<AccountMapping.RuleInput, "accountId"> {
  /** The account's code. */
  readonly account: Account.Code;
}

// The purposes are written out, as the modules that name them load far more than this needs.
const rule = (purpose: string, account: Account.Code, productCategory?: string): StarterRule => ({
  purpose: AccountMapping.Purpose.make(purpose),
  account,
  ...(productCategory !== undefined && { when: { productCategory } }),
});

/** Which account a line's `accountCategory` goes to, of what a company bills and is billed. */
export const categories: ReadonlyArray<readonly [purpose: string, category: string, Account.Code]> =
  [
    ["invoicing.revenue", "services", "4-1200"],
    ["invoicing.revenue", "other-income", "4-1900"],
    ["bills.expense", "advertising", "6-1110"],
    ["bills.expense", "bank-fees", "6-1120"],
    ["bills.expense", "professional-fees", "6-1130"],
    ["bills.expense", "insurance", "6-1140"],
    ["bills.expense", "rent", "6-1150"],
    ["bills.expense", "utilities", "6-1160"],
    ["bills.expense", "phone-and-internet", "6-1170"],
    ["bills.expense", "office-supplies", "6-1180"],
    ["bills.expense", "software", "6-1190"],
    ["bills.expense", "repairs", "6-1200"],
    ["bills.expense", "motor-vehicle", "6-1210"],
    ["bills.expense", "travel", "6-1220"],
    ["bills.expense", "freight", "6-1230"],
    ["bills.expense", "plant-and-equipment", "1-2100"],
    ["bills.expense", "motor-vehicle-purchase", "1-2200"],
  ];

/** Which accounts the modules post to: every purpose, and then the {@link categories}. */
export const rules: ReadonlyArray<StarterRule> = [
  rule("invoicing.receivable", "1-1200"),
  rule("invoicing.revenue", "4-1100"),
  rule("bills.payable", "2-1100"),
  rule("bills.expense", "6-1100"),
  rule("bills.price-variance", "5-1400"),
  rule("tax.collected", "2-1310"),
  rule("tax.paid", "2-1320"),
  rule("payables.bank", "1-1100"),
  rule("receivables.bank", "1-1100"),
  rule("exchange.gain", "4-1300"),
  rule("exchange.loss", "6-3300"),
  rule("inventory.stock", "1-1300"),
  rule("inventory.goods-received", "2-1200"),
  rule("inventory.cost-of-goods-sold", "5-1100"),
  rule("inventory.capitalised", "1-2100"),
  rule("inventory.adjustment", "5-1200"),
  rule("inventory.scrap", "5-1300"),
  rule("inventory.landed-cost", "2-1210"),
  rule("inventory.variance", "5-1400"),
  rule("inventory.revaluation", "5-1200"),
  rule("inventory.work-in-progress", "1-1400"),
  rule("inventory.transfer", "2-1900"),
  rule("inventory.opening", "3-1800"),
  rule("manufacturing.labour", "5-1500"),
  rule("manufacturing.machine", "5-1500"),
  rule("manufacturing.overhead", "5-1500"),
  rule("manufacturing.consumables", "5-1500"),
  rule("manufacturing.variance", "5-1600"),
  ...Array.map(categories, ([purpose, category, account]) => rule(purpose, account, category)),
];

/**
 * The {@link rules} for accounts with the ids that a ledger gave them. A rule
 * whose account there is not is left out.
 *
 * @example
 * ```ts
 * import * as Account from "@thomasfosterau/effect-biz/ledger/Account";
 * import * as ChartOfAccounts from "@thomasfosterau/effect-biz/au/ChartOfAccounts";
 *
 * const rules = ChartOfAccounts.rulesFor([
 *   { code: "2-1310", id: Account.AccountId.make("gst-collected") },
 * ]);
 *
 * console.log(rules.length, rules[0]?.purpose); // 1 "tax.collected"
 * ```
 */
export const rulesFor = (
  known: ReadonlyArray<Pick<Account.Account, "id" | "code">>,
): ReadonlyArray<AccountMapping.RuleInput> => {
  const ids = HashMap.fromIterable(Array.map(known, ({ code, id }) => [code, id] as const));
  return Array.flatMap(rules, ({ account, ...each }) =>
    Array.map(Option.toArray(HashMap.get(ids, account)), (accountId) => ({ ...each, accountId })),
  );
};
