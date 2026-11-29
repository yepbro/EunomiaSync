# History and versions

The app records versions of instructions and variants. A version is created only on a real change of the snapshot — saving without edits adds nothing (LIB-026…027, D-16).

- Up to `history.max_revisions` versions (200 by default, range 10–1000) are kept per entity; the oldest ones are deleted (D-16).
