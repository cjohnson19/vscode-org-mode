import { OrgElement } from "./element-types";
import { Source, contentEnd, lineAt } from "./source";

/** The line an element opens on, after any `#+NAME:`-style keywords. */
export const firstLine = (src: Source, element: OrgElement): number =>
  lineAt(src, element.postAffiliated);

/** The last line of an element, which may be one of the blank lines after it. */
export const lastLine = (src: Source, element: OrgElement): number =>
  lineAt(src, element.end - 1);

/** The last line of an element that is not blank. */
export const lastTextLine = (src: Source, element: OrgElement): number =>
  contentEnd(src, lastLine(src, element) + 1, 0) - 1;
