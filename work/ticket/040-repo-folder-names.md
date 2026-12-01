# 040 Repository folder names in storage locations

Status: open
Raised: 2026-12-01

## Question

In storage layout 2 each repository's folder was named after its title (`My Repo/`), while everything else at the
root is a lowercase identifier (`_workspace/`, `denotation.json`, `permissions.json`) and repositories have had a
lowercase identifier `name` since 0.4. Which should name the folder?

## Options

1. **Identifier name** (`my_repo/`), title as fallback (recommended, taken as the default for 0.4.1). Renaming the title no
   longer moves the folder; changing the identifier does. Existing title folders move once on the next sync.
2. Title, as before (readable, but mixed case and spaces at the root).
3. A setting per workspace.

Also asked: the owner said "check what is stored locally". The session had no access to the owner's machine; the
expected root of a folder location is `denotation.json`, `permissions.json`, `_workspace/` and one folder per repository.
Anything else there (e.g. a leftover `pages/` or `rows/` from layout 1, or a `My Repo (abc123)` duplicate) is worth
reporting.
