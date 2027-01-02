---
"@thomasfosterau/effect-biz": minor
---

Add `./hr`: a company's employees, departments and positions, and who reports to whom. `hr/Employees` hires people, puts them in the business, and ends or takes back the end of their employment; a status follows from the dates (`Employee.statusOn`), so nothing has to run on a first or last day. `hr/Reporting` is the one rule of who an employee's manager is: the one they were given, or else by position, or else the head of their department. Events carry ids and field names, and no personal data.

`sql/SqlRepository` can now store an entity that has no fields but its id and audit fields.
