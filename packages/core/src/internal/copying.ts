/** Copying what a class made, to make another of. */

import * as Struct from "effect/Struct";

/** The fields of an entity or a value, as a plain record. */
export const fieldsOf = <A extends object>(self: A): { readonly [K in keyof A]: A[K] } =>
  Struct.omit(self, []);
