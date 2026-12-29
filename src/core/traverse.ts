import { OrgElement } from "./element-types";

/** Every element under `root` in document order, `root` first. */
export const flattenElements = (root: OrgElement): OrgElement[] => [
  root,
  ...root.children.flatMap(flattenElements),
];

/** The elements whose range holds `offset`, outermost first. */
export const elementsAt = (root: OrgElement, offset: number): OrgElement[] => {
  const child = root.children.find(
    (candidate) => candidate.begin <= offset && offset < candidate.end,
  );
  return child ? [root, ...elementsAt(child, offset)] : [root];
};

/** An element's own fields without its subtree, the shape the oracle dumps. */
export const elementRecord = (element: OrgElement): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(element).filter(([key]) => key !== "children"),
  );
