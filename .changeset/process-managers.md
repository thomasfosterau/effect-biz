---
"@thomasfosterau/effect-biz": minor
---

Add process managers to `./workflow`. `workflow/ProcessManager` declares a process that spans modules: the event that starts it, the events it awaits and for how long, and steps with what undoes each when the process can't go on. `workflow/Processes` reads what every process did, waits for and ended with, over `ProcessGroup` of `workflow/HttpApi` and `ProcessRpcs` of `workflow/Rpc` too, and a provider keeps it through `workflow/ProcessLog`.
