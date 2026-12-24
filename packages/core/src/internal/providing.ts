/** What the `make` of every service that has providers checks before it calls one. */

import type * as Provider from "../Provider.js";
import * as BizError from "../BizError.js";
import type * as Revision from "../Revision.js";
import { refuseIf } from "./service.js";

/** Refuses a revision that a provider would not compare, rather than ignore it. */
export const comparing =
  (service: string, { comparesRevisions }: Provider.Capabilities) =>
  (revision?: Revision.Revision) =>
    refuseIf(
      revision !== undefined && !comparesRevisions,
      () => new BizError.Unsupported({ service, feature: "revisions" }),
    );
