import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// vitest and @vitest/coverage-v8 must be the same major version. With vitest 5 and coverage-v8 4 the tests pass but the coverage report reads
// 0% on every file (seen on the vitest 5 Dependabot PR), which fails the coverage gate for a reason that looks like missing tests. Both
// packages are checked in the manifest and, where installed, in node_modules.
const major = (range) => Number(String(range).match(/\d+/)?.[0]);

export function pairingProblems(manifest, installed = {}) {
  const dev = { ...manifest.dependencies, ...manifest.devDependencies };
  const problems = [];
  if (
    dev.vitest &&
    dev["@vitest/coverage-v8"] &&
    major(dev.vitest) !== major(dev["@vitest/coverage-v8"])
  ) {
    problems.push(
      `manifest: vitest ${dev.vitest} but @vitest/coverage-v8 ${dev["@vitest/coverage-v8"]}`,
    );
  }
  if (
    installed.vitest &&
    installed.coverage &&
    major(installed.vitest) !== major(installed.coverage)
  ) {
    problems.push(
      `installed: vitest ${installed.vitest} but @vitest/coverage-v8 ${installed.coverage}`,
    );
  }
  return problems;
}

function installedVersion(dir, name) {
  try {
    return JSON.parse(
      fs.readFileSync(
        path.join(dir, "node_modules", name, "package.json"),
        "utf8",
      ),
    ).version;
  } catch {
    return undefined;
  }
}

describe("vitest and its coverage provider move together", () => {
  it("catches a vitest bump without the coverage provider", () => {
    expect(
      pairingProblems({
        devDependencies: { vitest: "^5.1.2", "@vitest/coverage-v8": "^4.1.12" },
      }),
    ).toHaveLength(1);
    expect(
      pairingProblems({}, { vitest: "5.1.2", coverage: "4.1.12" }),
    ).toHaveLength(1);
  });
  it("accepts matching majors", () => {
    expect(
      pairingProblems(
        {
          devDependencies: {
            vitest: "^4.1.10",
            "@vitest/coverage-v8": "^4.1.12",
          },
        },
        { vitest: "4.1.12", coverage: "4.1.12" },
      ),
    ).toEqual([]);
  });
  for (const dir of ["backend", "frontend"]) {
    it(`${dir} has matching majors`, () => {
      const root = path.resolve(__dirname, "../..", dir);
      const manifest = JSON.parse(
        fs.readFileSync(path.join(root, "package.json"), "utf8"),
      );
      const installed = {
        vitest: installedVersion(root, "vitest"),
        coverage: installedVersion(root, "@vitest/coverage-v8"),
      };
      expect(pairingProblems(manifest, installed)).toEqual([]);
    });
  }
});
