import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { addDays, todayKey } from "../src/lib/date";

const mocks = vi.hoisted(() => ({ store: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/me" }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.PropsWithChildren) => createElement("a", props, children) }));
vi.mock("../src/lib/store", () => ({ useStore: mocks.store }));
vi.mock("../src/components/Art", () => ({ default: () => null }));
vi.mock("../src/components/ui", () => ({
  Screen: ({ children }: React.PropsWithChildren) => children,
  TopBar: () => null,
  IconNext: () => null,
  BottomNav: () => createElement("nav", { "data-testid": "bottom-nav" }),
}));
let MyPage: typeof import("../src/app/me/page").default;
beforeAll(async () => {
  vi.stubGlobal("React", React);
  MyPage = (await import("../src/app/me/page")).default;
});

const db = {
  account: { kind: "email", provider: "email", email: "writer@example.test", createdAt: "2026-11-01T00:00:00Z" },
  profile: { nick: "작가", style: "water", consent: true, artProfileEnabled: false, artProfile: { gender: "unspecified", ageRange: "unspecified", occupation: "", appearance: "" } },
  artworks: {}, drafts: {}, exhibition: { id: "", title: "나의 하루조각", desc: "", isPublic: false, dates: [] }, deletionPending: false,
};

describe("my page", () => {
  test("keeps the main bottom navigation, like the other signed-in screens", () => {
    mocks.store.mockReturnValue({ db, signOut: vi.fn(), changePassword: vi.fn(), deleteAccount: vi.fn() });
    const html = renderToStaticMarkup(createElement(MyPage));
    expect(html).toContain('data-testid="bottom-nav"');
  });
  test("links to the trash, where deleted fragments and pictures wait 30 days", () => {
    mocks.store.mockReturnValue({ db, signOut: vi.fn(), changePassword: vi.fn(), deleteAccount: vi.fn() });
    const html = renderToStaticMarkup(createElement(MyPage));
    expect(html).toMatch(/<a[^>]*href="\/trash"[^>]*>[\s\S]*?휴지통[\s\S]*?<\/a>/);
  });
  test("counts only finished pictures, and the streak stops at a day whose picture failed", () => {
    const today = todayKey();
    const picture = (date: string, status: string) => ({ date, status, entries: [{ id: date, text: "조각" }] });
    const artworks = Object.fromEntries([
      picture(today, "ready"),
      picture(addDays(today, -1), "failed"),
      picture(addDays(today, -2), "ready"),
      picture(addDays(today, -3), "processing"),
    ].map(a => [a.date, a]));
    mocks.store.mockReturnValue({ db: { ...db, artworks }, signOut: vi.fn(), changePassword: vi.fn(), deleteAccount: vi.fn() });
    const html = renderToStaticMarkup(createElement(MyPage));
    expect(html).toContain("<strong>4</strong><span>모은 조각</span>"); // every fragment still counts
    expect(html).toContain("<strong>2</strong><span>그린 그림</span>");
    expect(html).toMatch(/<strong>1<small>일<\/small><\/strong><span>연속 기록<\/span>/);
  });
  test("회원탈퇴 opens a separate dialog instead of an inline form", () => {
    mocks.store.mockReturnValue({ db, signOut: vi.fn(), changePassword: vi.fn(), deleteAccount: vi.fn() });
    const html = renderToStaticMarkup(createElement(MyPage));
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>회원탈퇴<\/button>/);
    expect(html).toMatch(/<dialog[^>]*>[\s\S]*정말 탈퇴할까요\?[\s\S]*<\/dialog>/);
  });
});
