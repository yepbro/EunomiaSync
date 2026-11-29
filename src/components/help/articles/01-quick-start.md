# Quick start

EunomiaSync stores instructions for AI agents in one local library and, on an explicit sync command, builds an `AGENTS.md` or `CLAUDE.md` file in each selected Git project — you write a rule once and assign it to the projects that need it.

1. **Add a project** — pick a folder with `.git`, or run "Scan folder" to find repositories automatically (PRJ-001…007).
2. **Create an instruction** — "New instruction" opens the editor: a name, the text of the `Main` variant, Markdown preview on the "Preview" tab (LIB-002).
3. **Assign it** — click a cell in the assignment matrix; "Assign to projects…" covers many projects at once.
4. **Run sync** — the pinned bottom panel builds and writes the target files. Nothing on disk changes until you run it (G5, OUT-011).

A synced file ends with a `<!-- Created by EunomiaSync … -->` creation marker (D-23); a build identical to the file on disk is not rewritten (D-24).
