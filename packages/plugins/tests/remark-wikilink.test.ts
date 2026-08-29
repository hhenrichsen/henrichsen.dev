import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { remarkWikilink, type WikilinkOptions } from "../src/remark-wikilink";

const ENTRIES: Record<string, { href: string; title: string }> = {
  "building-a-new-site": { href: "/blog/2025/building-a-new-site", title: "Building a new site" },
};

async function render(source: string, options: WikilinkOptions = {}): Promise<string> {
  const warnings: string[] = [];
  const processor = unified()
    .use(remarkParse)
    .use(remarkWikilink, {
      resolve: (slug) => ENTRIES[slug],
      onWarning: (message) => warnings.push(message),
      ...options,
    })
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify);
  const file = await processor.process(source);
  return String(file);
}

async function warningsFor(source: string): Promise<string[]> {
  const warnings: string[] = [];
  await render(source, { onWarning: (message) => warnings.push(message) });
  return warnings;
}

describe("remarkWikilink", () => {
  it("takes the target's title as the default text", async () => {
    const html = await render("Read [[building-a-new-site]] first.");
    expect(html).toContain(
      '<a href="/blog/2025/building-a-new-site" class="garden-link">Building a new site</a>',
    );
  });

  it("uses the alias when one is authored", async () => {
    const html = await render("Read [[building-a-new-site|the rebuild post]].");
    expect(html).toContain(">the rebuild post</a>");
  });

  it("resolves a heading fragment the way rehype-slug does and labels it §", async () => {
    const html = await render("See [[building-a-new-site#Expressive Code]].");
    expect(html).toContain('href="/blog/2025/building-a-new-site#expressive-code"');
    expect(html).toContain(">§ Expressive Code</a>");
  });

  it("keeps an alias on a heading link", async () => {
    const html = await render("See [[building-a-new-site#Expressive Code|the details]].");
    expect(html).toContain('href="/blog/2025/building-a-new-site#expressive-code"');
    expect(html).toContain(">the details</a>");
  });

  it("renders an unresolved slug visibly, as a span rather than an anchor", async () => {
    const html = await render("A link to [[not-planted]] here.");
    expect(html).toContain(
      '<span class="garden-link garden-link--broken" title="Unresolved link: not-planted">not-planted</span>',
    );
    expect(html).not.toContain('href="not-planted"');
  });

  it("warns once per unresolved link, naming the file and the link", async () => {
    const warnings = await warningsFor("[[not-planted]] and [[still-nothing]].");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("[[not-planted]]");
    expect(warnings[1]).toContain("[[still-nothing]]");
  });

  it("leaves the surrounding text intact around several links in one paragraph", async () => {
    const html = await render("A [[building-a-new-site]] b [[building-a-new-site|c]] d.");
    expect(html).toContain("<p>A <a");
    expect(html).toContain("</a> b <a");
    expect(html).toContain("</a> d.</p>");
  });

  it("never touches wikilink syntax inside code", async () => {
    const html = await render("Write `[[slug]]` like this.");
    expect(html).toContain("<code>[[slug]]</code>");
    expect(html).not.toContain("garden-link");
  });

  it("renders a leftover embed as a plain link, which is the depth-1 guard", async () => {
    const html = await render("Inline ![[building-a-new-site]] embed.");
    expect(html).toContain('<a href="/blog/2025/building-a-new-site" class="garden-link">');
    expect(html).not.toContain("!<a");
  });

  it("leaves an Obsidian attachment embed exactly as authored", async () => {
    const html = await render("![[Pasted image 20240902230240.png]]");
    expect(html).toContain("![[Pasted image 20240902230240.png]]");
    expect(await warningsFor("![[Pasted image 20240902230240.png]]")).toEqual([]);
  });

  it("takes its class names from options", async () => {
    const html = await render("[[building-a-new-site]] and [[missing]].", {
      className: "wiki",
      brokenClassName: "wiki--gone",
    });
    expect(html).toContain('class="wiki"');
    expect(html).toContain('class="wiki wiki--gone"');
  });
});
