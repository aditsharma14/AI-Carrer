import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { findBrokenLinks } = require("../../ops/docs/check-links");
const ROOT = path.resolve(__dirname, "../..");

// Phase 8: a link in a Markdown file that points at a file that is not there is a failing test, and every document in docs/ is in the index.
describe("the link checker", () => {
  const write = (dir, rel, text) => {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  it("finds a link to a missing file, with its line, and ignores what it should", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "links-"));
    write(
      dir,
      "a.md",
      [
        "# A",
        "[ok](b.md)",
        "[gone](missing.md)",
        "[web](https://example.test/x)",
        "[top](#a)",
        "[with anchor](b.md#part)",
        "`[code](nope.md)`",
        "```",
        "[fenced](nope2.md)",
        "```",
        "[folder](sub/)",
      ].join("\n"),
    );
    write(dir, "b.md", "# B");
    write(dir, "sub/c.md", "[up](../a.md) [bad](../zzz.md)");
    write(dir, "node_modules/x/readme.md", "[skipped](nothing.md)");
    const broken = findBrokenLinks(dir)
      .map((b) => `${b.file}:${b.line} ${b.link}`)
      .sort();
    expect(broken).toEqual(["a.md:3 missing.md", "sub/c.md:1 ../zzz.md"]);
  });
});

describe("the repository documents", () => {
  it("have no broken relative links", () => {
    expect(findBrokenLinks(ROOT)).toEqual([]);
  });
  it("are all in the docs index", () => {
    const index = fs.readFileSync(path.join(ROOT, "docs", "README.md"), "utf8");
    const missing = fs
      .readdirSync(path.join(ROOT, "docs"))
      .filter(
        (f) =>
          f.endsWith(".md") && f !== "README.md" && !index.includes(`](${f})`),
      );
    expect(missing).toEqual([]);
  });
});
