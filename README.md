# claudit

A tiny, zero-dependency tool that shows you **exactly what Claude Code loads into
context before you type a single word**  and how much of it could be loading on
demand instead.

If your Claude Code sessions feel heavy or your token usage is climbing, the cause
is often a tidy-looking `CLAUDE.md` that quietly `@imports` a stack of rule files.
Those imports load **every session**, whether the task needs them or not.

## The 30-second version

Two documented facts about how Claude Code loads memory:

1. `CLAUDE.md` files load into the context window at the **start of every session**.
2. Splitting rules into `@path` imports helps organization but **does not reduce
   context**  imported files expand inline and load at launch. Nested `CLAUDE.md`
   files in subdirectories, by contrast, load **only when** Claude reads a file in
   that subtree.

So the lever is simple: anything you `@import` is eager (paid every session);
anything you reference by path in a routing table, or tuck into a subtree
`CLAUDE.md`, is on-demand (free until needed). Most rule files should be the
second kind.

## Usage

No install, no dependencies  if you run Claude Code, you already have Node.

```bash
# audit the current project
node claudit.js

# audit a specific path
node claudit.js ~/dev/my-service

# machine-readable
node claudit.js --json

# skip your global ~/.claude user memory
node claudit.js --no-user
```

It reads files only. It never writes, edits, or sends anything anywhere.

## What you get

- Estimated tokens loaded at session start, and what % of a 200k window that is.
- A flag for every `@import` chain (the eager loads).
- A flag for memory files over ~200 lines (which can reduce instruction adherence).
- A ranked list of the biggest contributors, so you know what to cut first.
- A separate count of nested `CLAUDE.md` files already loading on demand  the
  "free" column.

Token counts are estimates (~4 chars/token). The exact numbers aren't the point;
the **ranking** and the **eager-vs-on-demand split** are what you act on.

## The fix

See [`CLAUDE.routing-template.md`](./CLAUDE.routing-template.md) for the shape that
usually wins: a lean root file, a routing table of plain path references for
task-specific rules, and subtree-scoped `CLAUDE.md` files for anything local to one
part of the tree.

## License

MIT. Use it, fork it, ship it.

---

## Need someone to just fix it?

`claudit` finds the bleed. Acting on it  deciding what's truly always-on, designing
the routing table, splitting rules into the right subtrees, and verifying the new
load  is the part teams rarely have time for.

I do **fixed-scope Claude Code context audits**: I review your setup and hand back a
prioritized, ready-to-apply fix plan within one week. One flat fee, no open-ended
hours.

**Reach me:** dshjobs4upwork@proton.me · [LinkedIn](https://www.linkedin.com/in/darlene-santiago-9a4626413)
