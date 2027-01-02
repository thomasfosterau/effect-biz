import * as PaymentTermEvent from "@thomasfosterau/effect-biz/payment-terms/PaymentTermEvent";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as Module from "./Module.ts";

export const paymentTerms = Module.make({
  catalogues: [PaymentTerms.actions],
  staff: PaymentTerms.actions.ids,
  trail: PaymentTermEvent.auditTrail,
});
