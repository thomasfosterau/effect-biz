/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of the services as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Dimension from "../Dimension.js";
import * as Dimensions from "../Dimensions.js";
import * as DimensionValue from "../DimensionValue.js";
import * as DimensionValues from "../DimensionValues.js";

const dimensionFields = Dimension.Dimension.fields;

/** What a list of dimensions may be filtered and sorted by. */
export const ListDimensions = Api.listRequest({
  filter: { code: dimensionFields.code, name: dimensionFields.name },
  range: {},
  sort: ["code", "name"],
});

const { dimensionId, code, name } = DimensionValue.DimensionValue.fields;

/** What a list of values may be filtered and sorted by. */
export const ListValues = Api.listRequest({
  filter: { dimensionId, code, name },
  range: {},
  sort: ["code", "name"],
});

/** Runs a call of `Dimensions` as the caller. */
export const withDimensions = <A, E extends BizError.BizError, R>(
  call: (dimensions: Dimensions.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Dimensions.Dimensions.use(call));

/** Runs a list of dimensions. */
export const findDimensions = ({ query, page }: typeof ListDimensions.Type) =>
  withDimensions((dimensions) => dimensions.find(query, page));

/** Runs a call of `DimensionValues` as the caller. */
export const withValues = <A, E extends BizError.BizError, R>(
  call: (values: DimensionValues.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(DimensionValues.DimensionValues.use(call));

/** Runs a list of values. */
export const findValues = ({ query, page }: typeof ListValues.Type) =>
  withValues((values) => values.find(query, page));
