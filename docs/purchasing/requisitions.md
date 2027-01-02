# Requisitions

A requisition is what somebody asks the company to buy. It is not yet an order: it says what is needed, about what it costs, and who might supply it.

## Lines

A line asks for a variant from the catalogue, or something staff describe. It may name a supplier, and a destination other than the rest's: a warehouse, a project, or a customer who receives it straight from the supplier.

A line can have `dimensions`, such as its cost centre or its project. They go with it to a request for quotation and to the [order](orders.md), and one for a sales order that a supplier ships has those of that order's line. Nothing here checks them.

`estimatedPrice` is what one is expected to cost. A variant without one gets the price of the supplier who is turned to first. Every line needs an estimate before the requisition is submitted (`purchasing.no-estimate`), because the approval goes by what they come to.

## Approval

`submit` asks the [workflow module](../workflow/approvals.md) for an approval. The company's policy for `PurchaseRequisition.ENTITY` sees the total, the department, the cost centre and the products' categories. When no step applies, the requisition is approved at once. It takes `approval-request:request` beside the command's own action.

`PurchasingSubscriber.applyDecisions` then brings the decision. `revise` makes a requisition that was submitted, approved or rejected a draft again, to change and submit once more; what waited for approval is withdrawn.

| Status      | When                                            |
| ----------- | ----------------------------------------------- |
| `draft`     | It can still change.                            |
| `submitted` | It waits for approval.                          |
| `approved`  | It may be bought.                               |
| `rejected`  | An approver said no.                            |
| `sourced`   | Every line is on an order.                      |
| `closed`    | Staff closed it: nothing more is bought for it. |

The status follows from the requisition, and nothing sets it.

## From requisition to order

- `PurchaseOrders.createFromRequisition` makes a draft [order](orders.md) for each supplier and destination.
- `RequestsForQuotation.create` asks several suppliers for a [quote](quotations.md) first.

A line is in one request, or on one order, at a time (`purchasing.already-sourced`). It is free again once its line is removed from a draft or cancelled whole, or the request is closed without a winner.

## Where they come from

`source` says it: `manual`, `replenishment` and `planning` ([suggestions](replenishment.md) that were accepted), or `dropship` ([a sales order](orders.md#from-the-supplier-to-the-customer)).

## Events

`purchasing.requisition.created`, `.updated`, `.submitted`, `.approved`, `.rejected`, `.sourced`, `.closed`, `.archived` and `.restored`. Each carries ids, and no justification or note.
