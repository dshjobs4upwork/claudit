# Project: <Your Project>

> Root memory file. Everything here loads into context at **every** session start,
> so keep it lean — aim for under ~200 lines. Task-specific detail does NOT belong
> here; it belongs behind the routing table below.

## What this is
One-paragraph orientation: what the project is, the stack, the non-negotiables.
Example: ".NET 9 service, DDD + Clean Architecture, security is priority #1,
tests before code."

## Always-on rules (the short list)
Only the handful of rules that genuinely apply to *every* task. Keep it tight.
- Write tests first; no feature code without a failing test.
- Never log secrets or PII.
- Conventional commits; small PRs.

## Rule routing table (on-demand — these do NOT load at startup)
These are plain path references, **not** `@imports`. Claude reads the specific file
only when a task matches the trigger — so they cost zero tokens until they're needed.

| When the task involves…            | Read this file                          |
| ----------------------------------- | --------------------------------------- |
| Architecture / layering decisions   | `.claude/rules/architecture.md`         |
| Writing or changing tests           | `.claude/rules/testing.md`              |
| Auth, authz, secrets, threat model  | `.claude/rules/security.md`             |
| Naming / schema conventions         | `.claude/rules/naming.md`               |
| Database, migrations, queries       | `.claude/rules/database.md`             |
| CI/CD, pipelines, release           | `.claude/rules/devops.md`               |

> Instruction to Claude: when a task matches a row above, read that file before
> acting. Do not load the others.

## Subtree-scoped rules (also on-demand)
For rules that only matter inside one part of the tree, put a `CLAUDE.md` *inside
that subtree* instead of routing to it from here. Nested CLAUDE.md files are not
loaded at launch — they load only when Claude reads a file in that subtree.

```
src/
  payments/
    CLAUDE.md   <- loads only when Claude works in src/payments/
```

---

## Why this shape (the one-line rationale)
`@import` is for content you want in context *every single session*. A routing table
is for content you want available *only when relevant*. Most rule files are the
second kind, so most rule files should be rows in the table — not imports.

<!--
ANTI-PATTERN, for contrast — do NOT do this for task-specific rules:

    @.claude/rules/architecture.md
    @.claude/rules/testing.md
    @.claude/rules/security.md
    ...

Each @import expands inline at launch and is paid on every session and every
/compact, whether or not the task needs it.
-->
