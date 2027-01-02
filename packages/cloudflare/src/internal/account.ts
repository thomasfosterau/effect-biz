import * as Config from "effect/Config";
import * as Schema from "effect/Schema";

/** The Cloudflare account and its API token, from the variables that Cloudflare's own tools read. */
export const account = /* @__PURE__ */ Config.all({
  accountId: /* @__PURE__ */ Config.NonEmptyString("CLOUDFLARE_ACCOUNT_ID"),
  apiToken: /* @__PURE__ */ Config.schema(
    /* @__PURE__ */ Schema.Redacted(Schema.NonEmptyString),
    "CLOUDFLARE_API_TOKEN",
  ),
});
