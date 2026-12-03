import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

// On a 320px phone short Korean labels used to break between syllables ("오늘의 조/각",
// "그림 그리/기", "(일)" alone on a second line). Labels may only break between words, and the
// few that cannot fit at full size get a slightly smaller font below 360px.
const css = (file: string) => readFileSync(file, "utf8");
const rule = (source: string, selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...source.matchAll(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, "g"))].map(m => m[1]).join(";");
};
const narrow = (source: string) => source.match(/@media \(max-width: 359px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";

describe("short labels on a narrow phone", () => {
  test("today's title breaks only between words and fits one line at 320px", () => {
    const today = css("src/app/today/today.module.css");
    expect(rule(today, ".headText h1")).toMatch(/word-break:\s*keep-all/);
    expect(rule(narrow(today), ".headText h1")).toMatch(/font-size:\s*28px/);
  });

  test("the close bar keeps its button on one line and wraps the question by words", () => {
    const today = css("src/app/today/today.module.css");
    expect(rule(today, ".closeBar button")).toMatch(/white-space:\s*nowrap/);
    expect(rule(today, ".closeBar button")).toMatch(/flex-shrink:\s*0/);
    expect(rule(today, ".closeBar span")).toMatch(/word-break:\s*keep-all/);
    expect(rule(today, ".closeBar span")).toMatch(/overflow-wrap:\s*anywhere/);
  });

  test("other short titles and notes break between words (\"다듬어/요\", \"적/어요\", \"세상으/로\", \"전송 정/보\")", () => {
    const keepsWords = (file: string, selector: string) => expect(rule(css(file), selector), `${file} ${selector}`).toMatch(/word-break:\s*keep-all/);
    keepsWords("src/app/profile/profile.module.css", ".title h1");
    keepsWords("src/app/profile/profile.module.css", ".consentBox p");
    keepsWords("src/app/curator/curator.module.css", ".empty strong");
    keepsWords("src/app/exhibition/exhibition.module.css", ".visRow div");
    keepsWords("src/app/gallery/gallery.module.css", ".connection > span:nth-child(2)");
  });

  test("long exhibition titles break between words on my and the public exhibition (\"전/시 제목\")", () => {
    for (const [file, selector] of [["src/app/exhibition/exhibition.module.css", ".title h1"], ["src/app/e/[id]/public.module.css", ".head h1"]]) {
      expect(rule(css(file), selector), file).toMatch(/word-break:\s*keep-all/);
      expect(rule(css(file), selector), file).toMatch(/overflow-wrap:\s*anywhere/);
    }
  });

  test("the style badge under a picture keeps its width beside a long failure message (\"수채/화\")", () => {
    const detail = css("src/app/gallery/[date]/detail.module.css");
    expect(rule(detail, ".badge")).toMatch(/flex-shrink:\s*0/);
    expect(rule(detail, ".badge")).toMatch(/white-space:\s*nowrap/);
  });

  test("buttons and page titles break between words, and a long title shrinks a little below 360px", () => {
    const globals = css("src/app/globals.css");
    expect(rule(globals, ".btn")).toMatch(/word-break:\s*keep-all/);
    expect(rule(globals, ".btn")).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(globals, ".topbar h1")).toMatch(/word-break:\s*keep-all/);
    expect(rule(narrow(globals), ".topbar h1")).toMatch(/font-size:\s*15px/);
  });
});
