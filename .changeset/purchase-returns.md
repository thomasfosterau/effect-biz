---
"@thomasfosterau/effect-biz": minor
---

Send accepted goods back to a supplier. `purchasing/PurchaseReturns` keeps returns: which lines of an order, how much, why, and whether the supplier is to credit or replace them. Sending one takes the goods out of stock through the new port `purchasing/ReturnedGoods`, and lowers what may be billed of the order. `PurchaseOrder.returns`, `OrderLine.returned` and `MatchLine.returned` say what went back, and supplier bills are matched to what was kept. It is served by `ReturnGroup` in `purchasing/HttpApi`, `ReturnRpcs` in `purchasing/Rpc` and both clients.

Match a supplier's credit note to the return it is for. `Bill.returnId` names a `PurchaseReturn`, and `submit` approves the credit note at once when it is for no more than went back, at no less than it cost, within the company's tolerances (`Matching.matchCredit`). Any other still goes to the approval policy. The return's `credits` say which credit notes it has, and its status is `credited` once they cover it, with the events `purchasing.return.credited` and `.credit-voided`. `MatchData.returns`, `BillQuery.returnIds` and `BillInput.returnId` are new.
