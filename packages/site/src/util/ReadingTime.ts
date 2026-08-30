import calculateReadingTime from "reading-time";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";

/** Whole minutes a body takes to read, or undefined when it is too short. */
export const getReadingMinutes = (text: string): number | undefined => {
  if (!text || !text.length) return undefined;
  try {
    const { minutes } = calculateReadingTime(toString(fromMarkdown(text)));
    return minutes && minutes > 0 ? Math.ceil(minutes) : undefined;
  } catch {
    return undefined;
  }
};

export const getReadingTime = (text: string): string | undefined => {
  const minutes = getReadingMinutes(text);
  return minutes === undefined ? undefined : `${minutes} min read`;
};
