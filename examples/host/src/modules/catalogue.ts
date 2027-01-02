import * as AudienceSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/AudienceSubscriber";
import * as CatalogueStorage from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as SupplierProductSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/SupplierProductSubscriber";
import * as AttributeEvent from "@thomasfosterau/effect-biz/catalogue/AttributeEvent";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as CategoryEvent from "@thomasfosterau/effect-biz/catalogue/CategoryEvent";
import * as DiscountRuleEvent from "@thomasfosterau/effect-biz/catalogue/DiscountRuleEvent";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as PriceListEvent from "@thomasfosterau/effect-biz/catalogue/PriceListEvent";
import * as PriceListItemEvent from "@thomasfosterau/effect-biz/catalogue/PriceListItemEvent";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as ProductEvent from "@thomasfosterau/effect-biz/catalogue/ProductEvent";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProductEvent from "@thomasfosterau/effect-biz/catalogue/SupplierProductEvent";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as UnitEvent from "@thomasfosterau/effect-biz/catalogue/UnitEvent";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [
  Units.actions,
  Categories.actions,
  Attributes.actions,
  Products.actions,
  SupplierProducts.actions,
  PriceLists.actions,
  PriceListItems.actions,
  DiscountRules.actions,
  Pricing.actions,
];

export const catalogue = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [CatalogueStorage.lookUp],
  trail: Array.flatten([
    AttributeEvent.auditTrail,
    CategoryEvent.auditTrail,
    DiscountRuleEvent.auditTrail,
    PriceListEvent.auditTrail,
    PriceListItemEvent.auditTrail,
    ProductEvent.auditTrail,
    SupplierProductEvent.auditTrail,
    UnitEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      AudienceSubscriber.repointMerged,
      SupplierProductSubscriber.repointMerged,
      SupplierProductSubscriber.archiveDiscontinued,
    ],
    { concurrency: 1 },
  ),
});
