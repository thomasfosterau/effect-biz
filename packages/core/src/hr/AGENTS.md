# `@thomasfosterau/effect-biz/hr`

Human resources: a company's employees, its departments and positions, who reports to whom, the terms people are employed on, the leave they have, and what is done when they start or leave. Guide: [`docs/hr/`](../../../../docs/hr/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/hr/` is the provider that stores it, and nothing here may need it.

Imports core's foundation (`packages/core/src/*.ts`), the party module, the imports module's `Importer` (for the `*Importer` files alone), and effect-auth, an optional peer of core that this module needs. Leave requests (`LeaveRequest*`) alone import workflow, for its approvals. The provider answers its `OrgChart`.

## Invariants

- **`make` validates and authorises**, and a provider does neither. `hire` alone runs as the caller, as it reads and changes the person's party.
- **Who somebody is stays in their party.** An employee never copies a name or a contact detail.
- **A status is worked out (`Employee.statusOn`), never stored**, so nothing has to run on a first or last day. Days are the company's own.
- **One employment by a company on any day for a person**, archived ones counted.
- **`Reporting.managerOf` is the only rule of who reports to whom.** Whoever is not employed today is passed over, and a provider only looks things up for it.
- **Nothing is above itself**: a department, a position or a named manager. Managers and heads may be in another of the tenant's companies; a department and a position are the company's own.
- **Who reports to whom decides who approves**, so `employee:assign` is a permission of its own.
- **A department's code never changes and is never freed**, as approval policies name it.
- **The terms of a day are worked out (`EmploymentContract.termsOn`, `segmentsOf`), never stored**: what a contract started on, and over it each variation up to that day. A variation keeps only the terms it changed, so that a back-dated one changes what comes after it too. None is ever removed or rewritten.
- **One contract for an employee on any day**, archived ones not counted, and none on a day without employment: whoever ends an employment need not end the contract.
- **Every event of a contract says whether it is back-dated**, which back pay starts from.
- **What a kind of employment, an award or a fund means is not decided here**: each is a name that payroll and the leave rules know.
- **Why somebody left is no field of `Employee`**, which many may read, and is in no event: only `Employees.finalPay` gives it.
- **A leave balance is what the entries come to**, never stored. An entry is never changed or removed: what was recorded is reversed, and what a rule made is put right by accruing the same days again (`LeaveRules.correctionsOf`).
- **No rule of how much leave builds up is here**: each is asked of the `LeaveRules` port by name, and answers for all of the days, as if nothing had been accrued for them. `LeaveRules.proportional` is arithmetic, not law.
- **Leave is a service and an API group of its own** (`LeaveTypes`, `LeaveLedger`, `LeaveHttpApi`, `LeaveRpc`), which no host gets unasked, as it must give the rules.
- **Leave requests are a service and an API group of their own** (`LeaveRequests`, `LeaveRequestHttpApi`, `LeaveRequestRpc`), as they need approvals and holiday calendars that the ledger does not.
- **A request's status is always `LeaveRequest.statusOf`**, and its days `LeaveRequest.awayOn`, as the contract and the calendar were when it was submitted.
- **An approved request is in the ledger, a submitted one is not**, and counts against the balance only when another is submitted. Only cancelling the request takes back what it took: `LeaveLedger.reverse` refuses to.
- **`LeaveRequests` is asked whose request it is before anything is authorised**, and whoever may not see it gets `Forbidden`, whether it is there or not.
- **The calendar says that somebody is away, never on what leave or why.**
- **A new term of a contract has a default when it is decoded**, as stored contracts lack it.
- **A checklist keeps its tasks** as the template had them when it started. `nextDueOn` is always `Checklist.nextDue`, and its status is worked out from it.
- **Checklists go by what the employee is, not by what an event says**, so that events which come late or twice do no harm.
- **Nothing runs on the day that a task is due**: the host asks for what is overdue.
- **A personal detail is never in an employee**: it is in `PersonalRecord`, under permissions of its own. A tax number is in the host's `SecretStore` alone, through `TaxNumbers`, which only `TaxNumberImporter` needs and no host gets unasked. Neither is in an event, a log line or an error; `tests/hr/` and `packages/orm/tests/hr/` check it.
- **Both surfaces call `internal/api.ts`**, `internal/leaveApi.ts` or `internal/leaveRequestApi.ts`, and a service's new method goes on each, under one name (`hr.employee.hire`). `tests/hr/Provider.test.ts` checks that they ask the same of a provider.
- **An event carries ids, a department's code, the names of fields and whether the past changed**, never a date, a name or other personal data. `tests/hr/services.test.ts` checks every payload.

## Terms

- **Employee**: one person's employment by one company, from a first day to a last one.
- **Department**: a part of a company, which may be part of another, under a code.
- **Position**: a job, which several people may hold, or nobody. Its **budget** is how many full-time people it is for.
- **Head**: who leads a department.
- **Manager**: who an employee reports to: named, or else by the chart.
- **Contract**: the terms an employee is employed on, from its first day to its last.
- **Variation**: a change of some terms from a day on, past or to come.
- **Segment**: days on end on which one employee's terms were the same.
- **Leave type**: a kind of leave a company gives, and what taking it means.
- **Leave entry**: one change of how much leave of a type somebody has. **Accruing** records what built up over some days.
- **Leave request**: days that somebody asks to be away. Its **days away** are those of them that they work.
- **Template**: what is to be done for those who start, or leave.
- **Checklist**: the same for one employee, with what came of each **task**.
- **Personal record**: an employee's date of birth and emergency contacts.
- **Chart**: the employees, departments and positions of a tenant, as they say who reports to whom.
