# Changelog

All notable changes to EunomiaSync are documented in this file. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). The "Versioning and
release notes" section of `CONTRIBUTING.md` defines how entries are added and how the
release workflow consumes them.

## [Unreleased]

<!-- Add entries as single-line "- <summary>" bullets under one of the six
     change-type headings listed in CONTRIBUTING.md. -->

### Fixed

- A project whose root temporarily stops probing as a repository (for example its `.git` entry is deleted) no longer keeps an external edit of its target file unreported until the window is focused or a sync runs: a partial watch pass that finds the root unavailable now schedules a delayed follow-up pass (about two seconds later) that re-reads the file and reports the marking on its own if the root is back by then; a root that returns later still waits for the next sync, focus, or restart.
- A project folder on an unresponsive mount no longer silences availability updates for every project: each folder probe now runs on its own task under a time budget, a probe that never answers marks its project unavailable with a timeout reason (logged once per recheck), and the other projects' changes keep flowing.
- Confirming the exit dialog during a sync no longer leaves the window impossible to close when the current write hangs on an unresponsive mount: the exit now stops waiting after a fixed budget, records the abandoned wait in the log, and exits anyway.
- Scheme B no longer keeps a project permanently changed when the file's own text contains a marker-shaped line after the end marker: the comparison covers only the managed block, so such a file stops being rewritten on every sync.
