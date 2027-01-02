import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import type * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
import type * as Formula from "@thomasfosterau/effect-biz/configurator/Formula";
import type * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import { decimal, money, unit } from "../catalogue/fixtures.ts";

const input = (group: string): Formula.Formula => ({ _tag: "Input", group });
const value = (amount: string): Formula.Formula => ({ _tag: "Value", value: decimal(amount) });

/** The square metres of a top, from millimetres. */
const area: Formula.Formula = {
  _tag: "Product",
  of: [input("width"), input("depth"), value("0.000001")],
};

/** What a desk is made of and where. */
export interface Parts {
  readonly oak: Product.VariantId;
  readonly glass: Product.VariantId;
  readonly leg: Product.VariantId;
  readonly drawer: Product.VariantId;
  readonly centre: WorkCentre.WorkCentreId;
}

/**
 * A desk of any width and depth. A glass top needs steel legs, is no wider
 * than 1800 mm and holds no drawer, and a wide desk is a deep one.
 */
export const desk = ({
  oak,
  glass,
  leg,
  drawer,
  centre,
}: Parts): Required<Omit<ConfigurableProduct.CreateInput, "productId">> => ({
  skuPrefix: "DESK",
  groups: [
    {
      _tag: "Number",
      code: "width",
      name: "Width",
      unit: "mm",
      minimum: decimal("900"),
      maximum: decimal("2400"),
      step: decimal("100"),
      default: decimal("1200"),
    },
    {
      _tag: "Number",
      code: "depth",
      name: "Depth",
      unit: "mm",
      minimum: decimal("600"),
      maximum: decimal("900"),
      step: decimal("50"),
    },
    {
      _tag: "Options",
      code: "top",
      name: "Top",
      isRequired: true,
      options: [
        {
          code: "oak",
          name: "Oak",
          isDefault: true,
          effects: {
            components: [{ variantId: oak, quantity: area, unit: unit("MTK"), operation: "CUT" }],
          },
        },
        {
          code: "glass",
          name: "Glass",
          effects: {
            prices: [{ amounts: [money("200")], times: area }],
            components: [{ variantId: glass, quantity: area, unit: unit("MTK"), operation: "CUT" }],
            operations: [{ code: "POLISH", runMinutes: value("30") }],
          },
        },
      ],
    },
    {
      _tag: "Options",
      code: "legs",
      name: "Legs",
      isRequired: true,
      options: [
        { code: "wood", name: "Wood", isDefault: true },
        { code: "steel", name: "Steel", effects: { prices: [{ amounts: [money("80")] }] } },
      ],
    },
    {
      _tag: "Options",
      code: "extras",
      name: "Extras",
      isMultiple: true,
      options: [
        {
          code: "drawer",
          name: "Drawer",
          effects: {
            prices: [{ amounts: [money("120.50")] }],
            components: [{ variantId: drawer, quantity: value("1"), unit: unit("EA") }],
            operations: [{ code: "ASSEMBLE", runMinutes: value("20") }],
          },
        },
        { code: "cable", name: "Cable tray" },
      ],
    },
  ],
  rules: [
    {
      _tag: "Requires",
      when: { _tag: "Chosen", group: "top", option: "glass" },
      group: "legs",
      options: ["steel"],
      reason: "A glass top needs steel legs",
    },
    {
      _tag: "Excludes",
      when: { _tag: "Chosen", group: "top", option: "glass" },
      group: "extras",
      options: ["drawer"],
      reason: "A drawer can't hang from glass",
    },
    {
      _tag: "Limits",
      when: { _tag: "Chosen", group: "top", option: "glass" },
      group: "width",
      maximum: value("1800"),
      reason: "Glass comes no wider than 1800 mm",
    },
    {
      _tag: "Limits",
      when: { _tag: "Between", group: "width", minimum: decimal("2000") },
      group: "depth",
      minimum: { _tag: "Difference", from: input("width"), less: value("1300") },
      reason: "A wide desk must be a deep one",
    },
  ],
  effects: {
    // A pair of legs at one end, and another for each 1200 mm or part of it.
    components: [
      {
        variantId: leg,
        quantity: {
          _tag: "Product",
          of: [
            value("2"),
            {
              _tag: "Sum",
              of: [
                value("1"),
                { _tag: "Count", of: input("width"), per: decimal("1200"), round: "up" },
              ],
            },
          ],
        },
        unit: unit("EA"),
        operation: "ASSEMBLE",
      },
    ],
  },
  operations: [
    {
      code: "CUT",
      workCentreId: centre,
      runMinutes: { _tag: "Product", of: [area, value("10")] },
    },
    { code: "POLISH", workCentreId: centre, isOptional: true },
    { code: "ASSEMBLE", workCentreId: centre, setupMinutes: value("5"), runMinutes: value("20") },
  ],
});
