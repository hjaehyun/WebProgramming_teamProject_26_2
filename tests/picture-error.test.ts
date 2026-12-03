import React, { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("../src/components/Art", () => ({ default: () => createElement("svg", { className: "art" }) }));
let Picture: typeof import("../src/components/Picture").default;
beforeAll(async () => {
  vi.stubGlobal("React", React);
  Picture = (await import("../src/components/Picture")).default;
});

// A picture that cannot be loaded used to become a full sentence with no box: it was cut off in a
// 48px calendar tile, spilled over a picking tile and left a short gap in the exhibition grid.
describe("a picture that cannot be loaded", () => {
  test("keeps the square picture box and says the whole message to screen readers", () => {
    const html = renderToStaticMarkup(createElement(Picture, { scene: "day", imageUrl: null, imageError: true, alt: "산책" }));
    expect(html).toMatch(/^<span class="art art-error" role="img" aria-label="그림을 불러오지 못했어요. 화면을 새로고침해 주세요.">/);
    expect(html).not.toContain('class="loading"');
    expect(html).toContain("<svg");
  });

  test("hides its short text in small boxes and keeps only the sign", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.art-error\s*\{[^}]*aspect-ratio:\s*1/);
    expect(css).toMatch(/\.art-error\s*\{[^}]*container-type:\s*inline-size/);
    expect(css).toMatch(/@container \(max-width: \d+px\)\s*\{\s*\.art-error-text\s*\{[^}]*display:\s*none/);
  });
});
