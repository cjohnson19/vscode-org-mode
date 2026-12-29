import { ObjectNode } from "./object-types";
import { ObjectOptions, parseObjects } from "./objects";

const MARKUP = ["bold", "italic", "strike-through", "underline", "link"];

/**
 * `org-sort-remove-invisible`: text as it reads on screen, without emphasis
 * markers and with links as their descriptions.
 */
export const visibleText = (text: string, options: ObjectOptions = {}): string => {
  const show = (node: ObjectNode): string => {
    if (node.type === "plain-text") return node.value;
    const blank = " ".repeat(node.postBlank);
    if (node.type === "code" || node.type === "verbatim") return node.value + blank;
    if (node.children.length > 0 && MARKUP.includes(node.type)) {
      return node.children.map(show).join("") + blank;
    }
    if (node.type === "link") return node.rawLink + blank;
    return text.slice(node.begin, node.end);
  };
  return parseObjects(text, "paragraph", { ...options, offset: 0 }).map(show).join("");
};
