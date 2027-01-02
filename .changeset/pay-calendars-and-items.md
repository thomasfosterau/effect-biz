---
"@thomasfosterau/effect-biz": minor
---

Add `./payroll`: a company's pay calendars, with the periods they come to (`payroll/PayCalendars`), its pay items (`payroll/PayItems`), and employees' pay setups (`payroll/PaySetups`): what is in each of their pays, which accounts their net pay goes into, and what they declared for their tax. `PaySetups.periodPay` and `payroll/StandardPay` work out what a contract comes to in a pay period, in parts where it changed. `payroll/PayCalculation` works out a pay from that, hours and leave, down to the net, with how each line came to what it is, and what is owed after a back-dated raise. `payroll/PayrollRules` is the port that a country's rules fill: how each item is treated, its financial year, and what is withheld and contributed. Served over JSON:API and RPC by `./payroll/HttpApi` and `./payroll/Rpc`.
