# Modules that read each other

Sales needs a customer's terms, and inventory a product's unit. Each module asks the other's services (`Parties`, `Products`), not its tables, so that any provider of them will do. It asks as a system principal of its own. Whoever places an order needs permission to place it, and no other for what sales looks up.

The host's policies must allow it. Each module exports what it asks as `lookUp`, and `LookUp.policies` makes the policies:

```ts
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as LookUp from "@thomasfosterau/effect-biz-orm/LookUp";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Sales from "@thomasfosterau/effect-biz-orm/sales/Sales";

const authorizer = Auth.Authorizer.Authorizer.layer({
  policies: [
    // Your own, and:
    ...LookUp.policies([Sales.lookUp, Catalogue.lookUp]),
  ],
  model: Authorization.model({
    principals: ["User", Auth.System.entityType],
    catalogues: [Parties.actions, Profiles.customerActions, Products.actions],
  }),
});

console.log(Sales.lookUp);
// {
//   name: "sales.look-up",
//   actions: [ "party:read", "customer-profile:read", "product:read", "product:list" ],
// }
```

Without them, a command that needs such a read fails with `Unavailable`, and a warning in the log names the principal. A subscriber's event is tried again.

| `lookUp` of | Principal | Actions |
| --- | --- | --- |
| `Catalogue` | `catalogue.look-up` | `party:read`, `customer-profile:read` |
| `Crm` | `crm.look-up` | `party:read`, `party:list`, `customer-profile:list` |
| `Service` | `service.look-up` | `party:read`, `party:list`, `customer-profile:read` |
| `service/SalesLink` (`customerRecords`) | `service.show-sales` | `party:list`, `sales-order:list`, `sales-return:list` |
| `Sales` | `sales.look-up` | `party:read`, `customer-profile:read`, `product:read`, `product:list` |
| `Purchasing` | `purchasing.look-up` | `party:read`, `supplier-profile:read`, `product:list`, `unit:list`, `supplier-product:list` |
| `PurchasingSubscriber` (`lastPrices`) | `purchasing.record-last-prices` | `supplier-product:read`, `supplier-product:update` |
| `Inventory` | `inventory.look-up` | `product:list`, `unit:list` |
| `inventory/SalesLink` | `inventory.follow-sales` | `sales-order:read` |
| `inventory/PurchasingLink` | `inventory.follow-purchases` | `purchase-order:read` |
| `Bills` | `bills.look-up` | `party:read` |
| `bills/InventoryLink` | `bills.clear-receipts` | `purchase-order:read`, `purchase-return:read`, `stock-receipt:read`, `stock:read` |
| `Payables` | `payables.look-up` | `party:read` |
| `payables/BillsLink` | `payables.follow-bills` | `bill:read` |
| `payables/PurchasingLink` | `payables.record-order-payments` | `bill:read` |
| `Invoicing` | `invoicing.work-out` | `party:read`, `customer-profile:read`, `product:list`, `payment-term:read`, `tax-code:read`, `tax-code:list`, `tax-settings:read` |
| `Receivables` | `receivables.look-up` | `party:read`, `customer-profile:read` |
| `receivables/InvoicingLink` | `receivables.follow-invoices` | `invoice:read`, `invoice:record-paid`, `credit-note:read` |
| `Manufacturing` | `manufacturing.look-up` | `product:list`, `unit:list` |
| `manufacturing/Planning` | `manufacturing.plan` | `product:list`, `unit:list`, `supplier-product:list`, `warehouse:read`, `stock:read`, `stock-reservation:read`, `incoming-stock:read`, `replenishment-rule:list`; to apply a plan, `work-order:list`, `work-order:create`, `work-order:update`, `work-order:cancel`; and for the workflow, `planning-run:run`, `planning-run:apply` |
| `manufacturing/PurchasingLink` | `manufacturing.request-purchases` | `planning-run:read`, `product:list`, `unit:list`, `purchase-order:list`, `purchase-requisition:list`, `purchase-suggestion:list`, `purchase-suggestion:suggest`, `purchase-suggestion:dismiss` |
| `Configurator` | `configurator.configure` | `product:read`, `product:list`, `product:update`, `unit:list`, `pricing:quote`; `read`, `create`, `activate` and `retire` of `bill-of-materials` and `routing`; `work-centre:read` |
| `configurator/SalesLink` | `configurator.make-to-order` | `sales-order:read`, `warehouse:list`, `work-order:list`, `work-order:create` |
| `Hr` | `hr.look-up` | `party:read`, `party:list` |
| `Assets` | `assets.look-up` | `employee:read`, `department:read`, `warehouse:read`, `stock-location:read` |
| `Acquisitions` | `assets.capitalise` | `stock:withdraw` |
| `Payroll` | `payroll.look-up` | `employee:read`, `employment-contract:list`, `payee-account:read` |

A module's layer needs the services that it asks, so give it the modules beneath it, whichever provider they have.

Some calls are made as the caller, who needs the permission: those that change another module's records for them, such as `Leads.convert`, those that ask for approval, and those whose guide says so.
