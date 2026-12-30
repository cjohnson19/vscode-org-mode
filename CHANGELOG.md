# Change Log
All notable changes to VS Code Org Mode will be documented in this file.

## [1.1.0-SNAPSHOT]
### Added
- Org's key layout: `TAB`, `S-TAB`, `RET`, `M-RET`, `M-S-RET`, the arrow keys with `alt` and `shift`, and `C-c C-c` act on what the cursor is on, and Org's `C-c` chords are bound (`ctrl+c` on macOS, `ctrl+alt+o` everywhere). The README lists them.
- Visibility cycling for subtrees and the whole file, and startup visibility
- Heading commands: insert at point, insert TODO headings, move subtrees, move between headings
- Plain lists: insert, move, indent and renumber items; checkboxes and statistics cookies
- TODO sequences per file, fast state selection, `CLOSED` logging, priorities, tags and properties
- Org's date prompt, timestamp shifting by field, inactive timestamps, `SCHEDULED` and `DEADLINE`
- Tables: alignment, cell motion, create and convert, rows, columns and rules
- Source blocks: execute with results, header arguments, tangle, edit in a separate editor, structure templates
- Capture with templates, refile, archive
- Store and insert links, `id:` links, descriptive link display
- Agenda: day and week views, TODO list, tag and property matches, custom commands
- HTML export and the export dispatcher
- Markdown and plain text export (ASCII, Latin-1 or UTF-8)
- Clocking: one running clock shown in the status bar and kept across window reloads, clock cancel, clock history, totals per heading, `CLOCK` lines in a `LOGBOOK` drawer, and clocking out when a task is done
- Repeating tasks move to their next date when marked done
- Logging of state changes, rescheduling and deadline changes with a timestamp or a note, and `C-c C-z` to add a note to an entry
- Cut, copy and paste subtrees, sort entries, list items and table rows, sparse trees, turning lines into headings or list items, list bullet cycling, and drawer insertion
- Table formulas: `#+TBLFM:` lines are recalculated for a row, a table or the whole file, with references, ranges, remote references, named fields, durations and formats. `C-c +` sums a column.
- Angle-bracket and plain links can be followed
- Emphasis command that replaces and removes markers, and strike-through
- Highlighting for priorities, tags, cookies, planning lines, drawers, tables, lists and blocks
### Changed
- `alt+left` and `alt+right` promote and demote headings, indent list items and move table columns, as in Org. Changing a TODO state or a date is now on `shift+left` and `shift+right`.
- `org.timestamp` asks for a date instead of inserting today's
- The emphasis commands insert an empty pair when nothing is selected
- "Org: Verbose" is now titled "Org: Verbatim"
- `org.clockin`, `org.clockout` and `org.updateclock` act on the entry the cursor is in, where they used to type a timestamp at the cursor. The total is now right for a clock that crosses midnight.
- Requires VS Code 1.87 or later
### Removed
- The settings `org.clockInOutSeparator`, `org.clockTotalSeparator` and `org.addLeftZero`. Clock lines are now written in Org's own format.

## [1.0.0]
### Added
- folding
- source block coloration (#+BEGIN_SRC)
- outline view
- e2e automated tests
- code coverage

## [0.5.0]
### Added
- clock in/clock out function courtesy of @BoredMai
  - org.clockin &rarr; ctrl+alt+o | ctrl+i
  - org.clockout &rarr; ctrl+alt+o | ctrl+o
  - org.updateclock &rarr; ctrl+alt+o | ctrl+u
### Changed
- comment and link pattern matching updated by @chaseadamsio
- fix for insert region of block snippets also courtesy of @chaseadamsio

*Apologies for the odd version jump, it was assumed that "vsce publish minor" would follow the version numbering already established in some way. It didnt.*

## [0.1.3] - 2017-05-27
### Changed
- Stop auto-closing single quotes
- Complete metamorphosis

## [0.1.2] - 2017-04-14
### Changed
- Fix issue #53
- Attempt fix for issue #62
- Change description

## [0.1.1] - 2017-04-10
### Added
- Add screenshots to README
### Changed
- Fix issue #55
- Set extension category to "Languages"

## [0.1.0] - 2017-04-08
- Initial release
