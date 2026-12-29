import * as assert from "assert";
import {
  ArchiveResult,
  DEFAULT_ARCHIVE_LOCATION,
  archiveLocationFor,
  archiveSubtree,
  parseArchiveLocation,
} from "../../src/core/archive";
import { CommandContext, EditResult, applyChanges } from "../../src/core/edit";
import { headlineAt } from "../../src/core/entry";
import { OracleCase, oracleCases, run } from "./support/oracle";

type ArchiveCase = OracleCase & {
  /** The other file's text before; null for a file that does not exist. Absent when archiving in place. */
  archive?: string | null;
  heading?: string;
  /** `org-archive-location` for the case. */
  location?: string;
};

const SOURCE = "/tmp/oracle/notes.org";

const archive =
  (entry: ArchiveCase, seen: { result?: ArchiveResult | null }) =>
  (ctx: CommandContext): EditResult | undefined => {
    const headline = headlineAt(ctx.src, ctx.tree, ctx.cursor);
    if (headline === null) return undefined;
    const inPlace = entry.archive === undefined;
    const location = inPlace
      ? parseArchiveLocation(
          archiveLocationFor(ctx.src, ctx.tree, ctx.settings, headline, entry.location || undefined),
          "notes.org",
        )
      : { file: "notes.org_archive", heading: entry.heading ?? "" };
    const result = archiveSubtree({
      src: ctx.src,
      tree: ctx.tree,
      settings: ctx.settings,
      cursor: ctx.cursor,
      file: SOURCE,
      now: ctx.now,
      location,
      archive: inPlace
        ? null
        : {
            text: entry.archive ?? "",
            isNew: entry.archive === null,
            needsModeLine: true,
            sourcePath: SOURCE,
          },
    });
    seen.result = result;
    return result ? { changes: result.source, cursor: result.cursor } : undefined;
  };

suite("archive agrees with Emacs", () =>
  (oracleCases("archive") as ArchiveCase[]).forEach((entry) =>
    test(entry.name, () => {
      const seen: { result?: ArchiveResult | null } = {};
      const { output } = run(archive(entry, seen), entry.input, entry);
      assert.strictEqual(output, entry.output);
      if (entry.archive !== undefined && entry.value !== undefined) {
        assert.strictEqual(
          applyChanges(entry.archive ?? "", [seen.result.archive]),
          entry.value,
        );
      }
    }),
  ));

suite("archive locations", () => {
  test("%s stands for the file name in both parts", () => {
    assert.deepStrictEqual(parseArchiveLocation("archive/%s_old::* From %s", "notes.org"), {
      file: "archive/notes.org_old",
      heading: "* From notes.org",
    });
  });

  test("an empty file part means the file itself", () => {
    assert.deepStrictEqual(parseArchiveLocation("::* Done", "notes.org"), {
      file: null,
      heading: "* Done",
    });
  });

  test("a location needs its ::", () => {
    assert.strictEqual(parseArchiveLocation("notes_archive.org", "notes.org"), null);
  });

  test("the default is a sibling _archive file", () => {
    assert.deepStrictEqual(parseArchiveLocation(DEFAULT_ARCHIVE_LOCATION, "notes.org"), {
      file: "notes.org_archive",
      heading: "",
    });
  });
});
