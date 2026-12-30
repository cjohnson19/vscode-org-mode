# VS Code Org Mode

VS Code Org Mode is a port of [Org mode for Emacs](https://orgmode.org/) to Visual Studio Code. Org lets you keep notes, maintain TODO lists, and author documents, all in plain text.

This is a rewrite of [vscode-org-mode](https://github.com/vscode-org-mode/vscode-org-mode), and this repository is a fork of that project. Every command the original had is still here. They were rebuilt on a parser that follows Emacs's `org-element`, and much more of Org was added on top. Most commands are tested against recordings of what Emacs does with the same input.

The rewrite covers the core of Org mode and leaves some of it out. For example, table formulas are not evaluated, and HTML is the only export back-end.

It is not published on the VS Code Marketplace. The Org Mode extension listed there is an old release of the original. See [Installation](#installation) to build this one.

## Features

### Keep Notes

Create outlines:

![outlines](images/screenshots/01_outlines.gif)

Promote and demote items:

![promote_demote](images/screenshots/02_promote_demote.gif)

### Maintain TODO Lists

Create TODOs:

![create todos](images/screenshots/03_create_todos.gif)

Change TODO status:

![cycle todo status](images/screenshots/04_cycle_todo_status.gif)

Customize your TODO Keywords:

![custom todos](images/screenshots/05_customize_todo_keywords.gif)

Insert timestamps:

![timestamps](images/screenshots/06_insert_timestamps.gif)

Modify dates:

![modify dates](images/screenshots/07_modify_dates.gif)

### Author Documents

Style your text:

![style text](images/screenshots/08_style_text.gif)

Add metadata with a snippet:

![add metadata](images/screenshots/09_add_metadata.gif)

Add links with a snippet:

![add links](images/screenshots/10_add_links.gif)

Add comments:

![add comments](images/screenshots/11_add_comments.gif)

### More of Org

- **Folding**: `TAB` rotates a subtree through folded, children and all; `S-TAB` rotates the whole file through overview, contents and all. `#+STARTUP:` and `org.startupFolded` set how a file opens.
- **Structure**: insert, promote, demote and move headings and subtrees; insert, move, indent and renumber list items. Cut, copy and paste subtrees with their levels adjusted. Sort entries, list items and table rows. Turn lines into headings or list items and back, cycle list bullets, and insert drawers.
- **Sparse trees**: `C-c /` folds the file down to the entries that match a regexp, a TODO state, a tag or property search, or a date check.
- **Tasks**: TODO sequences per file (`#+TODO:`), fast state selection, priorities, tags, properties, checkboxes and `[n/m]` cookies, `CLOSED` timestamps. A repeating task moves to its next date when you mark it done. State changes can be logged with a timestamp or a note (`!` and `@` on a keyword in `#+TODO:`, or `#+STARTUP: logdone`), and `C-c C-z` adds a note to an entry. A note is finished with `C-c C-c` and abandoned with `C-c C-k`.
- **Dates**: Org's date prompt (`+2d`, `fri`, `12/25 10am`), timestamps you can shift field by field, `SCHEDULED` and `DEADLINE`.
- **Clocking**: clock in and out of a task from anywhere in it, with one running clock shown in the status bar. There is a clock history, totals per heading, and `CLOCK` lines are kept in a `LOGBOOK` drawer.
- **Tables**: alignment, cell motion, and row, column and rule editing. `#+TBLFM:` formulas are recalculated with `C-c *` and `C-c C-c`, with references, ranges, durations, formats and the common Calc functions (arithmetic, `vsum` and the other vector functions, `if`, rounding, `sin`, `cos`, `tan`, `exp` and `ln`). A formula outside that set, such as an Emacs Lisp formula, leaves the table as it is and says what it could not do.
- **Source blocks**: run a block and insert its results, tangle, edit a block in an editor of its own language. Running code asks first; see `org.babel.confirmEvaluate`.
- **Capture, refile and archive**, with templates in `org.captureTemplates`.
- **Links**: store and insert links, follow bracket, angle and plain links, `id:` links, descriptive link display.
- **Agenda**: day and week views, the TODO list, tag and property matches, custom commands, over the files in `org.agendaFiles`.
- **Export**: HTML, Markdown and plain text (ASCII, Latin-1 or UTF-8), through the export dispatcher.

## Settings

### Keybindings

The keys follow Org mode's. Keys that depend on what the cursor is on, such as `TAB`, `M-RET`, the arrow keys with `alt` and `shift`, and `C-c C-c`, are only taken over where Org gives them a meaning; anywhere else they do what they do in every other file.

Org's `C-c` prefix is `ctrl+c` on macOS. On Windows and Linux, where `ctrl+c` copies, the prefix is `ctrl+alt+o`, which also works on macOS. A few commands that had a `ctrl+alt+o` key before keep it, so for those the key after the prefix differs from Org's.

| Org key | Command | Keys here |
| --- | --- | --- |
| `TAB` | Org: Tab | `tab` |
| `S-TAB` | Org: Shift Tab | `shift+tab` |
| `RET` | Org: Return | `enter` |
| `M-RET` | Org: Meta Return | `alt+enter` |
| `M-S-RET` | Org: Shift Meta Return | `alt+shift+enter` |
| `C-RET` | Org: Insert Heading Respect Content | `ctrl+enter` |
| `C-S-RET` | Org: Insert Todo Heading Respect Content | `ctrl+shift+enter` |
| `M-LEFT` | Org: Meta Left | `alt+left` |
| `M-RIGHT` | Org: Meta Right | `alt+right` |
| `M-UP` | Org: Meta Up | `alt+up` |
| `M-DOWN` | Org: Meta Down | `alt+down` |
| `M-S-LEFT` | Org: Shift Meta Left | `alt+shift+left` |
| `M-S-RIGHT` | Org: Shift Meta Right | `alt+shift+right` |
| `M-S-UP` | Org: Shift Meta Up | `alt+shift+up` |
| `M-S-DOWN` | Org: Shift Meta Down | `alt+shift+down` |
| `S-UP` | Org: Shift Up | `shift+up` |
| `S-DOWN` | Org: Shift Down | `shift+down` |
| `S-LEFT` | Org: Shift Left | `shift+left` |
| `S-RIGHT` | Org: Shift Right | `shift+right` |
| `C-'` | Org: Cycle Agenda Files | `ctrl+'` |
| `C-c C-c` | Org: Ctrl-C Ctrl-C | `ctrl+alt+o ctrl+c`, `ctrl+c ctrl+c` (macOS) |
| `C-c C-c` | Org: Finalize Capture | `ctrl+alt+o ctrl+c`, `ctrl+c ctrl+c` (macOS) |
| `C-c C-k` | Org: Abort Capture | `ctrl+alt+o ctrl+k`, `ctrl+c ctrl+k` (macOS) |
| `C-c C-t` | Org: Change TODO State | `ctrl+alt+o ctrl+t`, `ctrl+c ctrl+t` (macOS) |
| `C-c C-z` | Org: Add Note | `ctrl+alt+o ctrl+z`, `ctrl+c ctrl+z` (macOS) |
| `C-c C-k (writing a note)` | Org: Abort Note | `ctrl+alt+o ctrl+k`, `ctrl+c ctrl+k` (macOS) |
| `C-c C-s` | Org: Schedule | `ctrl+alt+o ctrl+s`, `ctrl+c ctrl+s` (macOS) |
| `C-c C-d` | Org: Deadline | `ctrl+alt+o ctrl+d`, `ctrl+c ctrl+d` (macOS) |
| `C-c .` | Org: Timestamp | `ctrl+alt+o .`, `ctrl+c .` (macOS) |
| `C-c !` | Org: Timestamp Inactive | `ctrl+alt+o shift+1`, `ctrl+c shift+1` (macOS) |
| `C-c C-q` | Org: Set Tags | `ctrl+alt+o ctrl+q`, `ctrl+c ctrl+q` (macOS) |
| `C-c ,` | Org: Set Priority | `ctrl+alt+o ,`, `ctrl+c ,` (macOS) |
| `C-c C-x p` | Org: Set Property | `ctrl+alt+o ctrl+x p`, `ctrl+c ctrl+x p` (macOS) |
| `C-c C-x C-b` | Org: Toggle Checkbox | `ctrl+alt+o ctrl+x ctrl+b`, `ctrl+c ctrl+x ctrl+b` (macOS) |
| `C-c #` | Org: Update Statistics Cookies | `ctrl+alt+o shift+3`, `ctrl+c shift+3` (macOS) |
| `C-c C-w` | Org: Refile | `ctrl+alt+o ctrl+w`, `ctrl+c ctrl+w` (macOS) |
| `C-c C-x C-s` | Org: Archive Subtree | `ctrl+alt+o ctrl+x ctrl+s`, `ctrl+c ctrl+x ctrl+s` (macOS) |
| `C-c $` | Org: Archive Subtree | `ctrl+alt+o shift+4`, `ctrl+c shift+4` (macOS) |
| `C-c C-l` | Org: Insert Link | `ctrl+alt+o ctrl+l`, `ctrl+c ctrl+l` (macOS) |
| `C-c M-l` | Org: Insert Last Stored Link | `ctrl+alt+o alt+l`, `ctrl+c alt+l` (macOS) |
| `C-c C-o` | Org: Open Link at Cursor | `ctrl+alt+o o`, `ctrl+c ctrl+o` (macOS) |
| `C-c C-n` | Org: Next Visible Heading | `ctrl+alt+o ctrl+n`, `ctrl+c ctrl+n` (macOS) |
| `C-c C-p` | Org: Previous Visible Heading | `ctrl+alt+o ctrl+p`, `ctrl+c ctrl+p` (macOS) |
| `C-c C-f` | Org: Forward Heading Same Level | `ctrl+alt+o ctrl+f`, `ctrl+c ctrl+f` (macOS) |
| `C-c C-b` | Org: Backward Heading Same Level | `ctrl+alt+o ctrl+b`, `ctrl+c ctrl+b` (macOS) |
| `C-c C-u` | Org: Outline Up Heading | `ctrl+alt+o shift+u`, `ctrl+c ctrl+u` (macOS) |
| `C-c @` | Org: Mark Subtree | `ctrl+alt+o shift+2`, `ctrl+c shift+2` (macOS) |
| `C-c C-x C-w` | Org: Cut Subtree | `ctrl+alt+o ctrl+x ctrl+w`, `ctrl+c ctrl+x ctrl+w` (macOS) |
| `C-c C-x M-w` | Org: Copy Subtree | `ctrl+alt+o ctrl+x alt+w`, `ctrl+c ctrl+x alt+w` (macOS) |
| `C-c C-x C-y` | Org: Paste Subtree | `ctrl+alt+o ctrl+x ctrl+y`, `ctrl+c ctrl+x ctrl+y` (macOS) |
| `C-c ^` | Org: Sort | `ctrl+alt+o shift+6`, `ctrl+c shift+6` (macOS) |
| `C-c *` | Org: Ctrl-C Star | `ctrl+alt+o shift+8`, `ctrl+c shift+8` (macOS) |
| `C-c - (outside a table)` | Org: Ctrl-C Minus | `ctrl+alt+o -`, `ctrl+c -` (macOS) |
| `C-c C-x d` | Org: Insert Drawer | `ctrl+alt+o ctrl+x d`, `ctrl+c ctrl+x d` (macOS) |
| `C-c /` | Org: Sparse Tree | `ctrl+alt+o /`, `ctrl+c /` (macOS) |
| `C-c \` | Org: Sparse Tree of Tags and Property Matches | `ctrl+alt+o \`, `ctrl+c \` (macOS) |
| `M-g n` | Org: Next Sparse Tree Match | `alt+g n` |
| `M-g p` | Org: Previous Sparse Tree Match | `alt+g p` |
| `C-c C-x C-i` | Org: Clock In | `ctrl+alt+o ctrl+i`, `ctrl+c ctrl+x ctrl+i` (macOS) |
| `C-c C-x C-o` | Org: Clock Out | `ctrl+alt+o ctrl+o`, `ctrl+c ctrl+x ctrl+o` (macOS) |
| `C-c C-x C-q` | Org: Clock Cancel | `ctrl+alt+o ctrl+x ctrl+q`, `ctrl+c ctrl+x ctrl+q` (macOS) |
| `C-c C-x C-j` | Org: Clock Goto | `ctrl+alt+o ctrl+x ctrl+j`, `ctrl+c ctrl+x ctrl+j` (macOS) |
| `C-c C-x C-x` | Org: Clock In Last | `ctrl+alt+o ctrl+x ctrl+x`, `ctrl+c ctrl+x ctrl+x` (macOS) |
| `C-c C-x C-d` | Org: Clock Display | `ctrl+alt+o ctrl+x ctrl+d`, `ctrl+c ctrl+x ctrl+d` (macOS) |
| `C-c C-y` | Org: Update Clock Total | `ctrl+alt+o ctrl+u`, `ctrl+c ctrl+y` (macOS) |
| `C-S-UP` | Org: Clock Timestamps Up | `ctrl+shift+up` |
| `C-S-DOWN` | Org: Clock Timestamps Down | `ctrl+shift+down` |
| `C-c \|` | Org: Create Table Or Convert Region | `ctrl+alt+o shift+\`, `ctrl+c shift+\` (macOS) |
| `C-c -` | Org: Insert Table Horizontal Line | `ctrl+alt+o -`, `ctrl+c -` (macOS) |
| `C-c RET` | Org: Insert Table Horizontal Line And Move | `ctrl+alt+o enter`, `ctrl+c enter` (macOS) |
| `C-c +` | Org: Sum Table Column Or Rectangle | `ctrl+alt+o shift+=`, `ctrl+c shift+=` (macOS) |
| `C-#` | Org: Rotate Table Recalculation Marks | `ctrl+shift+3` |
| `C-c [` | Org: Agenda File To Front | `ctrl+alt+o [`, `ctrl+c [` (macOS) |
| `C-c ]` | Org: Remove File | `ctrl+alt+o ]`, `ctrl+c ]` (macOS) |
| `C-c a` | Org: Agenda | `ctrl+alt+o a`, `ctrl+c a` (macOS) |
| `C-c c` | Org: Capture | `ctrl+alt+o shift+c`, `ctrl+c c` (macOS) |
| `C-c l` | Org: Store Link | `ctrl+alt+o shift+l`, `ctrl+c l` (macOS) |
| `C-c C-v e` | Org: Babel Execute Source Block | `ctrl+alt+o ctrl+v e`, `ctrl+c ctrl+v e` (macOS) |
| `C-c C-v b` | Org: Babel Execute Buffer | `ctrl+alt+o ctrl+v b`, `ctrl+c ctrl+v b` (macOS) |
| `C-c C-v s` | Org: Babel Execute Subtree | `ctrl+alt+o ctrl+v s`, `ctrl+c ctrl+v s` (macOS) |
| `C-c C-v k` | Org: Babel Remove Result | `ctrl+alt+o ctrl+v k`, `ctrl+c ctrl+v k` (macOS) |
| `C-c C-v t` | Org: Babel Tangle | `ctrl+alt+o ctrl+v t`, `ctrl+c ctrl+v t` (macOS) |
| `C-c C-v d` | Org: Babel Demarcate Block | `ctrl+alt+o ctrl+v d`, `ctrl+c ctrl+v d` (macOS) |
| `C-c C-,` | Org: Insert Structure Template | `ctrl+alt+o ctrl+,`, `ctrl+c ctrl+,` (macOS) |
| `C-c C-e` | Org: Export Dispatch | `ctrl+alt+o ctrl+e`, `ctrl+c ctrl+e` (macOS) |
| `C-c C-x C-f` | Org: Emphasize | `ctrl+alt+o ctrl+x ctrl+f`, `ctrl+c ctrl+x ctrl+f` (macOS) |
| `C-c '` | Org: Edit Special | `ctrl+alt+o '`, `ctrl+c '` (macOS) |
| `C-c ' (editing a block)` | Org: Edit Source Exit | `ctrl+alt+o '`, `ctrl+c '` (macOS) |
| `C-c C-k (editing a block)` | Org: Edit Source Abort | `ctrl+alt+o ctrl+k`, `ctrl+c ctrl+k` (macOS) |

`org.agenda`, `org.capture` and `org.storeLink` are bound in Org files only, as Org leaves their global keys to you. To use them from any file, bind them in your `keybindings.json`.

The agenda view has Org's single-letter keys: `n` and `p` to move, `RET` and `TAB` to visit an entry, `t` to change its TODO state, `S-arrows` for priority and date, `f` and `b` to move through time, `d` and `w` for day and week, `r` to refresh and `q` to quit.

With `org.supportShiftSelect` you choose where the shifted arrow keys select text and where they change Org values.

Org's prefix argument has no key here. Where `C-u` changes what a command does, the variant is a command of its own in the Command Palette. For example, Org: Recalculate Table and Org: Iterate Table stand in for `C-u C-c *` and `C-u C-u C-c *`, and Org: Clock In Recent Task for `C-u C-c C-x C-i`.

All of these can be changed in your `keybindings.json` file.

### Custom TODO Keywords

TODO keywords can be customized in `settings.json`. For example:
```json
"org.todoKeywords": [
    "TODO",
    "DONE",
    "WAIT",
    "SCHD"
]
```

## Installation

The rewrite is not on the VS Code Marketplace, so it is built from source. You need [Node.js](https://nodejs.org/) and the `code` command on your `PATH`.

```sh
git clone https://github.com/cjohnson19/vscode-org-mode.git
cd vscode-org-mode
npm install
npx @vscode/vsce package --out org-mode.vsix
code --install-extension org-mode.vsix
```

If you have the Org Mode extension from the Marketplace installed, uninstall or disable it first. Both extensions handle `.org` files and register commands under the same names.

## Activation

The extension can be activated in two ways:
1. Save a file with the extension `.org`.
2. Change the language mode to `Org` by either
    - Clicking the language name in the lower right corner of the window
    - Typing `change language mode` into the command palette
    - Using the default shortcut
        - Linux / Windows: <kbd>ctrl</kbd>+<kbd>k</kbd> <kbd>m</kbd>
        - Mac: <kbd>cmd</kbd>+<kbd>k</kbd> <kbd>m</kbd>

## Contributing

Contributions are welcome as pull requests to [this repository](https://github.com/cjohnson19/vscode-org-mode). Here are basic guidelines for conventions.

### Naming

The full name of this project is `VS Code Org Mode`. It is abbreviated `vscode-org-mode`. In VS Code, the extension is listed as `Org Mode`.

Commands are prefixed with `org.` and followed by camel case, eg `org.insertHeadingRespectContent`. Command titles are prefixed with `Org: ` and followed by capitalized words separated by spaces, eg `Org: Insert Heading Respect Content`.

Filenames use kebab case, eg `header-functions.ts`.

When referring to Org mode for Emacs, we capitalize the "O" and leave the "m" lower case. This follows the usage on [orgmode.org](https://orgmode.org/).

### Code

Use ESLint: `npm run lint`.

### Git

- `master` is used for production deploys.
- `develop` is the main branch into which new features are merged. It is protected from direct pushes, so all changes come from pull requests.
- Features: For all new additions, create a new feature branch. When complete, create a pull request into `develop` for that branch. Optionally, prefix feature branch names with `feature/`.

## Credits

This project started from [vscode-org-mode](https://github.com/vscode-org-mode/vscode-org-mode). Thanks to its authors and contributors for the extension this rewrite grew out of.

Org mode was written for Emacs by Carsten Dominik, with help from [many contributors](https://orgmode.org/org.html#History-and-Acknowledgments). This extension is a port of their work and is not affiliated with the Org mode project. The original extension also drew on [the Spacemacs Org layer](https://github.com/syl20bnr/spacemacs/tree/master/layers/%2Bemacs/org).

The unicorn icon comes from the original project. It is based on an image by [M. Turan Ercan](https://thenounproject.com/mte/) for [the Noun Project](https://thenounproject.com/), made available under the Creative Commons license.

## License

This work is available under the [GNU General Public License v3](https://www.gnu.org/licenses/gpl-3.0.en.html).

## Requirements

VS Code 1.87 or later.

Running a source block needs the program for its language installed, e.g., `python3` for Python or `node` for JavaScript. `org.babel.commands` sets which command runs each language.

## Known Issues

### Colorization

Themes handle colors, bold and italics differently. The default VS Code themes (Dark+ and Light+) were supported first, so some colors may not appear as expected in other themes.

## Release Notes

See [CHANGELOG.md](./CHANGELOG.md).
