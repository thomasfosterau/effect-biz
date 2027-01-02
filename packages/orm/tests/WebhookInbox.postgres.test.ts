/** Integration: the webhook inbox, on Postgres. */
import { postgres } from "./databases.ts";
import { webhookInboxSuite } from "./webhookInboxSuite.ts";

webhookInboxSuite(postgres);
