---
"@osstack/cli": patch
---

`--help` and `-h` now print usage and exit 0 with no daemon RPC, DB open or file write for `task`, `serve`, `health`, `status`, `stats`, `killswitch`, `init`, `dashboard`/`cockpit`, `kanban`, `loop`, `daily`, `autonomy`, `stack`, `config`, `skills`, `hermes`, `supervise`, `feedback`, `adversarial`, `meta`, `evaluator`, `policy`, `steward` and `improve`. Before, `osstack task submit --help` submitted a task with the prompt "--help". Unknown flags for `task`, `init` and `kanban create` now exit 2; put `--` before prompt words that start with `--`.
