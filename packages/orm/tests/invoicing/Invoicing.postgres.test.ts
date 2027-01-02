/** Integration: stored invoices, on Postgres. */
import { postgres } from "../databases.ts";
import { invoicingSuite } from "./suite.ts";

invoicingSuite(postgres);
