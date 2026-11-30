import React from "react";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ state: vi.fn(), ref: vi.fn(), deleteAccount: vi.fn(), replace: vi.fn() }));
vi.mock("react", async () => ({ ...await vi.importActual<typeof import("react")>("react"), useState: mocks.state, useRef: mocks.ref, useId: () => "t" }));
vi.mock("../src/lib/store", () => ({ useStore: () => ({ deleteAccount: mocks.deleteAccount }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
import { DeleteAccountDialog } from "../src/app/me/DeleteAccountDialog";

type Element = React.ReactElement<Record<string, any>>;

// A small hook driver: it calls the dialog's real handlers and re-renders its element tree.
// The browser's <dialog> is replaced by an object that records showModal/close calls.
function mount(social = false) {
  const cells: unknown[] = [], refs: { current: unknown }[] = [];
  let cursor = 0, refCursor = 0, tree: Element;
  mocks.state.mockImplementation((initial: unknown) => {
    const slot = cursor++;
    if (!(slot in cells)) cells[slot] = typeof initial === "function" ? initial() : initial;
    return [cells[slot], (value: unknown) => { cells[slot] = typeof value === "function" ? value(cells[slot]) : value; }];
  });
  mocks.ref.mockImplementation((initial: unknown) => {
    const slot = refCursor++;
    if (!(slot in refs)) refs[slot] = { current: initial };
    return refs[slot];
  });
  const render = () => { cursor = 0; refCursor = 0; tree = DeleteAccountDialog({ social }) as Element; };
  const all = (node: unknown): Element[] => {
    if (Array.isArray(node)) return node.flatMap(all);
    if (!React.isValidElement(node)) return [];
    const element = node as Element;
    return [element, ...all(element.props.children)];
  };
  const text = (node: unknown): string => {
    if (Array.isArray(node)) return node.map(text).join("");
    if (React.isValidElement(node)) return text((node as Element).props.children);
    return typeof node === "string" || typeof node === "number" ? String(node) : "";
  };
  const find = (match: (node: Element) => boolean) => all(tree).find(match);
  render();
  const dialogEl = () => find(node => node.type === "dialog")!;
  const trigger = () => find(node => node.type === "button" && node.props["aria-haspopup"] === "dialog")!;
  const dialog = { showModal: vi.fn(), close: vi.fn() }, opener = { focus: vi.fn() }, title = { focus: vi.fn() };
  dialogEl().props.ref.current = dialog;
  trigger().props.ref.current = opener;
  const titleRef = find(node => node.type === "h2")!.props.ref;
  if (titleRef) titleRef.current = title;
  const input = () => find(node => node.type === "input")!;
  const field = { focus: vi.fn() };
  const inputRef = input().props.ref;
  if (inputRef) inputRef.current = field;
  // Pointer events on the <dialog>: the card's box, and a point given in window coordinates.
  // A click on the backdrop or on the card's own border targets the dialog element itself.
  const card = { getBoundingClientRect: () => ({ left: 16, right: 359, top: 400, bottom: 700 }) };
  const at = (x: number, y: number, target: unknown = card) => ({ clientX: x, clientY: y, target, currentTarget: card });
  const press = (down: ReturnType<typeof at>, up: ReturnType<typeof at>) => {
    dialogEl().props.onPointerDown?.(down);
    dialogEl().props.onClick(up);
  };
  const submitButton = () => find(node => node.type === "button" && node.props.type === "submit")!;
  const cancelButton = () => find(node => node.type === "button" && text(node) === "취소")!;
  const type = (value: string) => { input().props.onChange({ target: { value } }); render(); };
  const submit = () => {
    const pending = find(node => node.type === "form")!.props.onSubmit({ preventDefault: vi.fn() });
    render();
    return Promise.resolve(pending).then(render);
  };
  return { render, find, text, dialogEl, trigger, dialog, opener, title, input, field, at, press, submitButton, cancelButton, type, submit };
}

beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("React", React); });

describe("account deletion dialog", () => {
  test("renders a closed, labelled dialog with the warning and password check", () => {
    const page = mount();
    expect(page.text(page.trigger())).toBe("회원탈퇴");
    const dialog = page.dialogEl();
    expect(dialog.props.open).toBeUndefined();
    expect(dialog.props["aria-labelledby"]).toBe("t");
    const title = page.find(node => node.type === "h2")!;
    expect(title.props.id).toBe("t");
    expect(page.text(title)).toBe("정말 탈퇴할까요?");
    expect(page.text(dialog)).toContain("휴지통");
    expect(page.text(dialog)).toContain("되돌릴 수 없어요");
    expect(page.input().props).toMatchObject({ type: "password", autoComplete: "current-password" });
    expect(page.submitButton().props.disabled).toBe(true);
  });

  test("social accounts confirm by typing 탈퇴", () => {
    const page = mount(true);
    expect(page.input().props).toMatchObject({ type: "text", placeholder: "탈퇴" });
    page.type("탈퇴하");
    expect(page.submitButton().props.disabled).toBe(true);
    page.type("탈퇴");
    expect(page.submitButton().props.disabled).toBe(false);
  });

  test("pressing 회원탈퇴 opens the dialog", () => {
    const page = mount();
    page.trigger().props.onClick();
    expect(page.dialog.showModal).toHaveBeenCalledTimes(1);
  });

  test("opening focuses the title, not the password field, so a phone keyboard does not cover the card", () => {
    const page = mount();
    expect(page.input().props.autoFocus).toBeUndefined();
    const title = page.find(node => node.type === "h2")!;
    expect(title.props.tabIndex).toBe(-1);
    page.trigger().props.onClick();
    expect(page.title.focus).toHaveBeenCalledTimes(1);
  });

  test("screen readers hear the irreversibility warning with the title", () => {
    const page = mount();
    const description = page.dialogEl().props["aria-describedby"];
    expect(description).toBeTruthy();
    expect(page.text(page.find(node => node.props.id === description))).toContain("되돌릴 수 없어요");
  });

  test("a close request the browser forces during deletion reopens the dialog and keeps the input", () => {
    mocks.deleteAccount.mockReturnValue(new Promise(() => {}));
    const page = mount();
    page.type("pw");
    void page.submit();
    page.dialogEl().props.onClose();
    page.render();
    expect(page.dialog.showModal).toHaveBeenCalledTimes(1);
    expect(page.input().props.value).toBe("pw");
    expect(page.opener.focus).not.toHaveBeenCalled();
  });

  test("a click that starts and ends outside the card closes it; one on the card or its border does not", () => {
    const page = mount();
    page.press(page.at(5, 100), page.at(5, 100));
    expect(page.dialog.close).toHaveBeenCalledTimes(1);
    page.press(page.at(100, 500, {}), page.at(100, 500, {}));
    page.press(page.at(16, 500), page.at(16, 500));
    expect(page.dialog.close).toHaveBeenCalledTimes(1);
    const escape = { preventDefault: vi.fn() };
    page.dialogEl().props.onCancel(escape);
    expect(escape.preventDefault).not.toHaveBeenCalled();
  });

  test("dragging from inside the card and releasing outside keeps it open with the typed password", () => {
    const page = mount();
    page.type("pw");
    page.press(page.at(100, 500, {}), page.at(5, 100));
    page.render();
    expect(page.dialog.close).not.toHaveBeenCalled();
    expect(page.input().props.value).toBe("pw");
  });

  test("deleting cannot be dismissed", () => {
    mocks.deleteAccount.mockReturnValue(new Promise(() => {}));
    const page = mount();
    page.type("pw");
    void page.submit();
    const escape = { preventDefault: vi.fn() };
    page.dialogEl().props.onCancel(escape);
    expect(escape.preventDefault).toHaveBeenCalledTimes(1);
    page.press(page.at(5, 100), page.at(5, 100));
    page.cancelButton().props.onClick();
    expect(page.dialog.close).not.toHaveBeenCalled();
    expect(page.cancelButton().props.disabled).toBe(true);
    // Read-only rather than disabled, so a field submitted with Enter keeps its focus.
    expect(page.input().props.readOnly).toBe(true);
    expect(page.input().props.disabled).toBeFalsy();
    expect(page.text(page.submitButton())).toBe("지우는 중…");
  });

  test("a confirmed delete sends the password and goes home", async () => {
    mocks.deleteAccount.mockResolvedValue(undefined);
    const page = mount();
    page.type("pw");
    await page.submit();
    expect(mocks.deleteAccount).toHaveBeenCalledWith({ password: "pw" });
    expect(mocks.replace).toHaveBeenCalledWith("/");
    const social = mount(true);
    social.type("탈퇴");
    await social.submit();
    expect(mocks.deleteAccount).toHaveBeenLastCalledWith({ confirm: "탈퇴" });
  });

  test("a failed delete stays open with the error and can be retried", async () => {
    mocks.deleteAccount.mockRejectedValue(new Error("비밀번호가 맞지 않아요"));
    const page = mount();
    page.type("pw");
    await page.submit();
    expect(page.text(page.find(node => node.props.role === "alert"))).toBe("비밀번호가 맞지 않아요");
    expect(page.submitButton().props.disabled).toBe(false);
    expect(page.text(page.submitButton())).toBe("탈퇴하기");
    expect(page.dialog.close).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(page.field.focus).toHaveBeenCalledTimes(1);
    expect(page.input().props.readOnly).toBe(false);
  });

  test("closing clears the typed password and error", async () => {
    mocks.deleteAccount.mockRejectedValue(new Error("비밀번호가 맞지 않아요"));
    const page = mount();
    page.type("pw");
    await page.submit();
    page.dialogEl().props.onClose();
    page.render();
    expect(page.input().props.value).toBe("");
    expect(page.find(node => node.props.role === "alert")).toBeUndefined();
    expect(page.opener.focus).toHaveBeenCalledTimes(1);
  });

  test("the page behind is not dimmed and the card sits just above the bottom navigation", () => {
    const css = readFileSync("src/app/me/me.module.css", "utf8");
    expect(css).toMatch(/\.deleteDialog::backdrop\s*\{[^}]*background:\s*transparent/);
    expect(css).toMatch(/\.deleteDialog\s*\{[^}]*margin:\s*auto auto 76px/);
  });

  test("inside the phone frame on a tall window the card follows the frame's bottom, not the window's", () => {
    // The frame is min(100dvh - 48px, 932px) tall and centred: its bottom gap is max(24px, 50dvh - 466px).
    const css = readFileSync("src/app/me/me.module.css", "utf8");
    expect(css).toMatch(/\.deleteDialog\s*\{[^}]*margin-bottom:\s*max\(100px,\s*calc\(50dvh - 390px\)\)/);
  });
});
