import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// My page and the trash scroll a column-flex <main>. Their rounded lists clip with overflow:hidden,
// which drops the flex item's automatic minimum height to 0: without flex-shrink:0 a long page
// squeezes the lists instead of scrolling, hiding rows such as 휴지통, 로그아웃 and 되살리기.
const rule = (file: string, selector: string) => {
  const css = readFileSync(file, "utf8");
  const match = css.match(new RegExp(`^${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`, "m"));
  return match?.[1] ?? "";
};

describe("rounded lists inside scrolling pages", () => {
  test("my page lists keep their full height and let the page scroll", () => {
    expect(rule("src/app/me/me.module.css", ".main")).toMatch(/flex-direction:\s*column/);
    expect(rule("src/app/me/me.module.css", ".list")).toMatch(/overflow:\s*hidden/);
    expect(rule("src/app/me/me.module.css", ".list")).toMatch(/flex-shrink:\s*0/);
  });

  test("trash list keeps its full height so every item's buttons stay reachable", () => {
    expect(rule("src/app/trash/trash.module.css", ".main")).toMatch(/flex-direction:\s*column/);
    expect(rule("src/app/trash/trash.module.css", ".list")).toMatch(/overflow:\s*hidden/);
    expect(rule("src/app/trash/trash.module.css", ".list")).toMatch(/flex-shrink:\s*0/);
  });
});
