# `@thomasfosterau/effect-biz/hr`

Human resources: a company's employees, its departments and positions, and who reports to whom. Guide: [`docs/hr/`](../../../../docs/hr/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/hr/` is the provider that stores it, and nothing here may need it.

Imports core's foundation (`packages/core/src/*.ts`), the party module, and effect-auth, an optional peer of core that this module needs. It does not import workflow: the provider answers its `OrgChart`.

## Invariants

- **`make` validates and authorises**, and a provider does neither. `hire` alone runs as the caller, as it reads and changes the person's party.
- **Who somebody is stays in their party.** An employee never copies a name or a contact detail.
- **A status is worked out (`Employee.statusOn`), never stored**, so nothing has to run on a first or last day. Days are the company's own.
- **One employment by a company on any day for a person**, archived ones counted.
- **`Reporting.managerOf` is the only rule of who reports to whom.** Whoever is not employed today is passed over, and a provider only looks things up for it.
- **Nothing is above itself**: a department, a position or a named manager. Managers and heads may be in another of the tenant's companies; a department and a position are the company's own.
- **Who reports to whom decides who approves**, so `employee:assign` is a permission of its own.
- **A department's code never changes and is never freed**, as approval policies name it.
- **Both surfaces call `internal/api.ts`**, and a service's new method goes on each, under one name (`hr.employee.hire`). `tests/hr/Provider.test.ts` checks that they ask the same of a provider.
- **An event carries ids, a department's code and the names of fields**, never a date, a name or other personal data. `tests/hr/services.test.ts` checks every payload.

## Terms

- **Employee**: one person's employment by one company, from a first day to a last one.
- **Department**: a part of a company, which may be part of another, under a code.
- **Position**: a job, which several people may hold, or nobody. Its **budget** is how many full-time people it is for.
- **Head**: who leads a department.
- **Manager**: who an employee reports to: named, or else by the chart.
- **Chart**: the employees, departments and positions of a tenant, as they say who reports to whom.
