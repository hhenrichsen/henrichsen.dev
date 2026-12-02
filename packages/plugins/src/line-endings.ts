export function withLfEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}
