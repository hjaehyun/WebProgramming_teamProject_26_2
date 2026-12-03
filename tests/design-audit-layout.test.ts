import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = (file: string) => readFileSync(file, "utf8");
const rule = (source: string, selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...source.matchAll(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, "g"))].map(m => m[1]).join(";");
};

describe("today's outcome column on a phone", () => {
  // .outcome is display:contents, so its children are items of the scrolling .feed column. Without
  // flex-shrink:0 a long day squeezed the 하루연결 button from 52px to 28px.
  test("the picture card and the 하루연결 button keep their height in the scrolling feed", () => {
    const today = css("src/app/today/today.module.css");
    expect(rule(today, ".feed")).toMatch(/flex-direction:\s*column/);
    expect(rule(today, ".journal, .outcome")).toMatch(/display:\s*contents/);
    expect(rule(today, ".outcome > *")).toMatch(/flex-shrink:\s*0/);
  });
});

describe("readable small text", () => {
  const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const lum = (h: string) => hex(h).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const color = (source: string, selector: string, property = "color") => rule(source, selector).match(new RegExp(`(?:^|;)\\s*${property}:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? "";

  test("the faint text color meets 4.5:1 on the page background", () => {
    const globals = css("src/app/globals.css");
    const token = (name: string) => globals.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1] ?? "";
    expect(contrast(token("faint"), token("bg"))).toBeGreaterThanOrEqual(4.5);
  });

  test("labels on the cartoon and 하루연결 cards meet 4.5:1", () => {
    const pairs: [string, string, string, string][] = [
      ["src/app/gallery/gallery.module.css", ".connection small", ".connection", "background"],
      ["src/app/gallery/gallery.module.css", ".connection > span:nth-child(2) > span", ".connection", "background"],
      ["src/app/gallery/gallery.module.css", ".cartoon > span:nth-child(2) > span", ".cartoon", "background"],
      ["src/app/gallery/[date]/detail.module.css", ".connectionLink small", ".connectionLink", "background"],
      ["src/app/gallery/[date]/detail.module.css", ".connectionLink > span > span", ".connectionLink", "background"],
      ["src/app/connection/connection.module.css", ".sectionHeading > span", ".paper", "background"],
      ["src/app/connection/connection.module.css", ".overline", ".paper", "background"],
      ["src/app/connection/connection.module.css", ".viewModes button", ".viewModes", "background"],
      ["src/app/cartoon/cartoon.module.css", ".colophon p", ".paper", "background"],
      ["src/app/cartoon/cartoon.module.css", ".sections a", ".paper", "background"],
    ];
    for (const [file, text, box, property] of pairs) {
      const source = css(file);
      expect(contrast(color(source, text), color(source, box, property)), `${file} ${text}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("no text is set below 11px (the small frame's em base is not text)", () => {
    const files = ["src/app/cartoon/cartoon.module.css", "src/app/connection/connection.module.css", "src/app/desktop.css", "src/app/exhibition/pick/pick.module.css", "src/app/gallery/[date]/detail.module.css", "src/app/gallery/gallery.module.css", "src/components/news-image.module.css"];
    for (const file of files) expect(css(file), file).not.toMatch(/font-size:\s*(?:[0-9]|10)(?:\.\d+)?px/);
    expect(rule(css("src/components/Framed.module.css"), ".sm.diary .top")).toMatch(/font-size:\s*11px/);
  });
});

describe("하루만평 first screen on a phone", () => {
  // The masthead used to push the cartoon below a 390x844 screen. The edition line repeats the tab's
  // own subtitle, so it only shows on a PC; the date controls share one height with 하루연결.
  test("the edition line shows only beside the PC date form", () => {
    const cartoon = css("src/app/cartoon/cartoon.module.css");
    expect(rule(cartoon, ".editionTag")).toMatch(/display:\s*none/);
    expect(rule(cartoon, ':global([data-layout="desktop"]) .editionTag')).toMatch(/display:\s*inline-flex/);
  });

  test("both 하루세상 screens use 44px date controls", () => {
    const cartoon = css("src/app/cartoon/cartoon.module.css");
    const connection = css("src/app/connection/connection.module.css");
    expect(rule(cartoon, ".datePicker input")).toMatch(/min-height:\s*44px/);
    expect(rule(cartoon, ".dateForm button")).toMatch(/min-height:\s*44px/);
    expect(rule(connection, ".dateCard select")).toMatch(/min-height:\s*44px/);
    expect(rule(connection, ".dateRow button")).toMatch(/min-height:\s*44px/);
  });
});
