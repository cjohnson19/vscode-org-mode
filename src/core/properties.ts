import { CommandContext, EditResult } from "./edit";
import { Headline, OrgData } from "./element-types";
import {
  deleteProperty,
  planningOf,
  propertiesOf,
  propertyDrawerOf,
  setProperty,
} from "./entry";
import { allHeadlines, ancestorsOf, ownerAtCursor } from "./selection";
import { timestampsIn } from "./timestamp";

export type PropertyOwner = Headline | OrgData;

/** Properties Org computes from the entry instead of reading from its drawer. */
export const SPECIAL_PROPERTIES = [
  "ALLTAGS",
  "BLOCKED",
  "CLOCKSUM",
  "CLOCKSUM_T",
  "CLOSED",
  "DEADLINE",
  "FILE",
  "ITEM",
  "PRIORITY",
  "SCHEDULED",
  "TAGS",
  "TIMESTAMP",
  "TIMESTAMP_IA",
  "TODO",
];

/** `org-default-properties` and the effort property: names offered even when the file has none. */
export const DEFAULT_PROPERTIES = [
  "Effort",
  "ARCHIVE",
  "CATEGORY",
  "SUMMARY",
  "DESCRIPTION",
  "CUSTOM_ID",
  "LOCATION",
  "LOGGING",
  "COLUMNS",
  "VISIBILITY",
  "TABLE_EXPORT_FORMAT",
  "TABLE_EXPORT_FILE",
  "EXPORT_OPTIONS",
  "EXPORT_TEXT",
  "EXPORT_FILE_NAME",
  "EXPORT_TITLE",
  "EXPORT_AUTHOR",
  "EXPORT_DATE",
  "UNNUMBERED",
  "ORDERED",
  "NOBLOCKING",
  "COOKIE_DATA",
  "LOG_INTO_DRAWER",
  "REPEAT_TO_STATE",
  "CLOCK_MODELINE_TOTAL",
  "STYLE",
  "HTML_CONTAINER_CLASS",
  "ORG-IMAGE-ACTUAL-WIDTH",
];

const sameKey = (a: string, b: string): boolean =>
  a.toUpperCase() === b.toUpperCase();

const isSpecial = (key: string): boolean =>
  SPECIAL_PROPERTIES.some((special) => sameKey(special, key));

/** Org reads the value `nil` as the property being unset. */
const notNil = (value: string | null): string | null =>
  value === null || value === "nil" ? null : value;

interface LocalValues {
  base: string | null;
  /** Values of `KEY+` lines, which extend the base value. */
  extra: string[];
}

const localValues = (owner: PropertyOwner, key: string): LocalValues => {
  const properties = propertiesOf(owner);
  const base = properties.filter((property) => sameKey(property.key, key));
  return {
    base: base.length > 0 ? base[base.length - 1].value : null,
    extra: properties
      .filter((property) => sameKey(property.key, `${key}+`))
      .map((property) => property.value),
  };
};

const fileProperty = (ctx: CommandContext, key: string): string | null => {
  const name = Object.keys(ctx.settings.properties).find((candidate) =>
    sameKey(candidate, key),
  );
  return name === undefined ? null : ctx.settings.properties[name];
};

/**
 * The value `org-entry-get-with-inheritance` finds: the nearest entry up the
 * outline that sets `key`, then the file's drawer, then `#+PROPERTY:` lines,
 * with every `KEY+` met on the way appended.
 */
const inheritedValue = (
  ctx: CommandContext,
  owner: PropertyOwner,
  key: string,
): string | null => {
  const lineage: PropertyOwner[] =
    owner.type === "headline"
      ? [owner, ...ancestorsOf(ctx, owner).reverse(), ctx.tree]
      : [owner];
  const found = lineage.findIndex(
    (candidate) => localValues(candidate, key).base !== null,
  );
  const searched = found === -1 ? lineage : lineage.slice(0, found + 1);
  const base =
    found === -1 ? fileProperty(ctx, key) : localValues(lineage[found], key).base;
  const values = [
    ...(base === null ? [] : [base]),
    ...searched.reverse().flatMap((candidate) => localValues(candidate, key).extra),
  ];
  return values.length > 0 ? values.join(" ") : null;
};

const inheritedTags = (ctx: CommandContext, headline: Headline): string[] => [
  ...ctx.settings.filetags,
  ...ancestorsOf(ctx, headline).flatMap((ancestor) => ancestor.tags),
  ...headline.tags,
];

const tagString = (tags: string[]): string | null =>
  tags.length > 0 ? `:${tags.join(":")}:` : null;

/** The entry's own text: from its heading to its first subheading. */
const entryText = (ctx: CommandContext, headline: Headline): string => {
  const firstChild = headline.children.find(
    (element) => element.type === "headline",
  );
  return ctx.src.text.slice(headline.begin, firstChild?.begin ?? headline.end);
};

const firstStamp = (
  ctx: CommandContext,
  headline: Headline,
  active: boolean,
): string | null => {
  const planning = planningOf(headline);
  const planned = [planning?.scheduled, planning?.deadline, planning?.closed];
  const match = timestampsIn(entryText(ctx, headline)).find(
    ({ stamp, raw }) => stamp.active === active && !planned.includes(raw),
  );
  return match ? match.raw : null;
};

const specialValue = (
  ctx: CommandContext,
  owner: PropertyOwner,
  key: string,
): string | null => {
  if (owner.type !== "headline") return null;
  const planning = planningOf(owner);
  switch (key.toUpperCase()) {
    case "ITEM":
      return owner.rawValue;
    case "TODO":
      return owner.todoKeyword;
    case "PRIORITY":
      return owner.priority ?? ctx.settings.priorities.default;
    case "TAGS":
      return tagString(owner.tags);
    case "ALLTAGS":
      return tagString(inheritedTags(ctx, owner));
    case "SCHEDULED":
      return planning?.scheduled ?? null;
    case "DEADLINE":
      return planning?.deadline ?? null;
    case "CLOSED":
      return planning?.closed ?? null;
    case "TIMESTAMP":
      return firstStamp(ctx, owner, true);
    case "TIMESTAMP_IA":
      return firstStamp(ctx, owner, false);
    default:
      return null;
  }
};

/**
 * `org-entry-get`: the value of `key` for an entry, special properties
 * included. With `inherit` the search goes up the outline and on to the file's
 * `#+PROPERTY:` lines, as Org does for the properties it inherits. With
 * `literalNil` an inherited value of `nil` comes back as that word, for the
 * properties where it means "off" instead of "not set".
 */
export const entryProperty = (
  ctx: CommandContext,
  owner: PropertyOwner,
  key: string,
  options: { inherit?: boolean; literalNil?: boolean } = {},
): string | null => {
  if (isSpecial(key)) return specialValue(ctx, owner, key);
  if (sameKey(key, "CATEGORY")) {
    return notNil(inheritedValue(ctx, owner, key)) ?? ctx.settings.category;
  }
  if (options.inherit) {
    const inherited = inheritedValue(ctx, owner, key);
    return options.literalNil ? inherited : notNil(inherited);
  }
  const { base, extra } = localValues(owner, key);
  const values = [...(notNil(base) === null ? [] : [base]), ...extra];
  return values.length > 0 ? notNil(values.join(" ")) : null;
};

const unique = (keys: string[]): string[] =>
  keys.filter(
    (key, index) =>
      keys.findIndex((candidate) => sameKey(candidate, key)) === index,
  );

/** An entry's own drawer properties, `KEY+` lines folded into their key. */
export const entryProperties = (
  ctx: CommandContext,
  owner: PropertyOwner,
): { key: string; value: string }[] => {
  const keys = propertiesOf(owner).map(({ key }) => key.replace(/\+$/, ""));
  return unique(keys).flatMap((key) => {
    const value = entryProperty(ctx, owner, key);
    return value === null ? [] : [{ key, value }];
  });
};

const owners = (ctx: CommandContext): PropertyOwner[] => [
  ctx.tree,
  ...allHeadlines(ctx.tree),
];

/** The property names the file's drawers use, `KEY+` counted as `KEY`. */
export const usedPropertyKeys = (ctx: CommandContext): string[] =>
  unique(
    owners(ctx).flatMap((owner) =>
      propertiesOf(owner).map(({ key }) => key.replace(/\+$/, "")),
    ),
  );

/** `org-buffer-property-keys` with defaults: the names to offer when setting a property. */
export const propertyKeys = (ctx: CommandContext): string[] => {
  const used = [
    ...DEFAULT_PROPERTIES,
    ...Object.keys(ctx.settings.properties),
    ...usedPropertyKeys(ctx),
  ];
  const bare = used
    .filter((key) => /._ALL$/.test(key))
    .map((key) => key.slice(0, -4));
  return unique([...used, ...bare]).sort((a, b) =>
    a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0,
  );
};

/** Splits a `KEY_ALL` value into its choices; double quotes hold a choice with spaces together. */
const allowedChoices = (value: string): string[] =>
  (value.match(/"(?:[^"\\]|\\.)*"|\S+/g) ?? []).map((choice) =>
    choice.startsWith('"') ? choice.slice(1, -1).replace(/\\(.)/g, "$1") : choice,
  );

/**
 * The values to offer for `key`: the choices its `KEY_ALL` property allows
 * (inherited, as in Org), or else every value the file already uses for it.
 */
export const propertyValues = (ctx: CommandContext, key: string): string[] => {
  const owner = ownerAtCursor(ctx);
  if (sameKey(key, "TODO")) return [...ctx.settings.todo.all, ""];
  const allowed = entryProperty(ctx, owner, `${key}_ALL`, { inherit: true });
  if (allowed !== null && /\S/.test(allowed)) {
    return allowedChoices(allowed).filter((choice) => choice !== ":ETC");
  }
  const values = owners(ctx).flatMap((candidate) => {
    const value = entryProperty(ctx, candidate, key);
    return value === null ? [] : [value];
  });
  return values.filter((value, index) => values.indexOf(value) === index);
};

const invalidName = (key: string): boolean => key === "" || /\s/.test(key);

/** `org-set-property`: sets `key` on the entry at the cursor, or on the file before the first heading. */
export const setEntryProperty = (
  ctx: CommandContext,
  key: string,
  value: string,
): EditResult => {
  if (invalidName(key)) {
    return { changes: [], message: `Invalid property name: "${key}"` };
  }
  if (isSpecial(key)) {
    return {
      changes: [],
      message: `The ${key} property cannot be set as a drawer property`,
    };
  }
  const owner = ownerAtCursor(ctx);
  if (entryProperty(ctx, owner, key) === value.trim()) return { changes: [] };
  return { changes: setProperty(ctx.src, owner, key, value.trim()) };
};

/** `org-delete-property`: removes `key` from the entry at the cursor. */
export const deleteEntryProperty = (
  ctx: CommandContext,
  key: string,
): EditResult => {
  const changes = deleteProperty(ctx.src, ownerAtCursor(ctx), key);
  return changes.length > 0
    ? { changes, message: `Property "${key}" deleted` }
    : { changes, message: `No property "${key}" in this entry` };
};

/** `org-delete-property-globally`: removes `key` from every entry of the file. */
export const deletePropertyGlobally = (
  ctx: CommandContext,
  key: string,
): EditResult => {
  const perOwner = owners(ctx).map((owner) => deleteProperty(ctx.src, owner, key));
  const touched = perOwner.filter((changes) => changes.length > 0).length;
  return {
    changes: perOwner.flatMap((changes) => changes),
    message: `Property "${key}" removed from ${touched} entries`,
  };
};

/** The names of the drawer properties the entry at the cursor has, for choosing one to delete. */
export const entryPropertyKeys = (ctx: CommandContext): string[] =>
  unique(propertiesOf(ownerAtCursor(ctx)).map(({ key }) => key));

/** True when the cursor is inside a property drawer, where C-c C-c offers property actions. */
export const inPropertyDrawer = (ctx: CommandContext): boolean => {
  const drawer = propertyDrawerOf(ownerAtCursor(ctx));
  return drawer !== null && drawer.begin <= ctx.cursor && ctx.cursor < drawer.end;
};
