# Quick start

EunomiaSync stores instructions for AI agents in one local library and, on an explicit sync command, builds an `AGENTS.md` or `CLAUDE.md` file in each selected Git project — you write a rule once and assign it to the projects that need it. When you start with no projects yet, the main window shows the empty state with the "Add project" and "Scan folder" buttons. Both paths end in the same place: your projects as the columns of the assignment matrix.

#### Add a project

The "Add project" button in the toolbar (Ctrl/Cmd+Shift+N) opens the system folder picker. Pick a folder that is the root of a Git repository — a folder with a `.git` directory. If the picked folder lies inside a repository, the app offers the repository root instead. A folder without `.git` is rejected with the `E_NOT_A_REPO` error. If the path is already registered, a message tells you so; if the project is archived, the app offers to restore it.

A new project copies the defaults from the settings: its own write scheme, the target file name (`AGENTS.md` or `CLAUDE.md`), and the extra files. You can change all of it later in the project's settings. The project appears as a column in the assignment matrix.

#### Or scan for repositories

"Scan folder" scans the folder or drive you pick and lists every repository found under it. While the scan runs, you see the number of folders checked, the repositories found so far, and the current path; a "Cancel" button stops the scan, and a canceled scan adds no projects.

The result has three groups: "New" (with checkboxes, checked by default), "Already added", and "Skipped" — each skipped row carries a reason and a short hint on how to fix it. "Add selected" adds the checked repositories in one step. Scanning the same folder again creates no duplicates, and "Scan again" starts a fresh pass.

The scan depth and the skipped folder names come from the settings; the "Projects and scanning" article describes them, together with what to do when macOS asks for folder access during a scan.

#### Write an instruction

The "New instruction" button (Ctrl/Cmd+N) opens the editor. Give the instruction a name and write the text of its main variant, named `Main`. The text is Markdown: the "Preview" tab shows how it will render, and a character counter tracks the length. Markdown warnings — for example, an unclosed code fence — are shown but never block saving.

#### Assign it to projects

In the assignment matrix, the rows are the library's items — instructions and section headings; heading rows have no cells — and the columns are your projects. A click — or the Space key — on a cell assigns the instruction's main variant to that project; the cell's inline select switches the assignment to another variant. To assign one instruction to many projects at once, select the row and use "Assign to projects…", which opens a dialog with a multi-select of projects.

Every change is saved to the database right away. Project files are not touched — nothing on disk changes until you run a sync.

#### Run the first sync

The "Run sync" button sits in the panel pinned under the matrix and is visible at any scroll position (Ctrl/Cmd+Shift+Enter). The run covers all active projects. Before any file is written, backups of the existing target files are created and checked; the write itself is atomic — killing the process never leaves a partly written file.

While the sync runs, a live "k of N" counter shows the progress. When it finishes, a summary opens with the outcome ("success" or "partial") and the per-project results grouped into "Written", "Unchanged", "Skipped", and "Failed", each with the path and the reason; skipped and failed rows carry their error code and a short hint.

The content EunomiaSync writes ends with a `<!-- Created by EunomiaSync … -->` creation marker. If a new build matches the file on disk apart from the marker line, the file is not rewritten — it is reported as "Unchanged".
