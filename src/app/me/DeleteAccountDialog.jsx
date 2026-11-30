"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import s from "./me.module.css";

/**
 * Account deletion in its own dialog, apart from the other settings. The native modal keeps
 * focus inside and closes on Escape; the page behind stays visible (no dimmed backdrop).
 * While the deletion runs, it cannot be dismissed.
 */
export function DeleteAccountDialog({ social }) {
  const router = useRouter();
  const { deleteAccount } = useStore();
  const [password, setPassword] = useState(""); // social accounts type '탈퇴' here instead
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dialog = useRef(null), opener = useRef(null), title = useRef(null), field = useRef(null);
  const pressedOutside = useRef(false);
  const titleId = useId(), descriptionId = `${titleId}-desc`;
  const close = () => { if (!busy) dialog.current?.close(); };
  // A click on the backdrop and one on the card's own border both target the <dialog>, and so
  // does a drag that starts inside the card and ends outside it. Only a press that starts and
  // ends outside the card's box closes it.
  const outside = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
  };

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await deleteAccount(social ? { confirm: password.trim() } : { password });
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "탈퇴하지 못했어요");
      setBusy(false);
      field.current?.focus(); // back to the field, ready to retry
    }
  }

  return (
    <>
      <button
        ref={opener}
        type="button"
        className={s.dangerLink}
        aria-haspopup="dialog"
        // Start on the title, not the password field: a phone keyboard would cover the card at once.
        onClick={() => { setError(null); dialog.current?.showModal(); title.current?.focus(); }}
      >
        회원탈퇴
      </button>
      <dialog
        ref={dialog}
        className={s.deleteDialog}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onCancel={(e) => { if (busy) e.preventDefault(); }}
        onPointerDown={(e) => { pressedOutside.current = outside(e); }}
        onClick={(e) => {
          if (e.target === e.currentTarget && pressedOutside.current && outside(e)) close();
          pressedOutside.current = false;
        }}
        onClose={() => {
          // Chrome lets a repeated Escape or back gesture close a modal even after cancel was
          // prevented. While deleting, reopen it so the result (or an error) stays visible.
          if (busy) { dialog.current?.showModal(); return; }
          setPassword(""); setError(null); opener.current?.focus();
        }}
      >
        <form className={s.deleteBody} onSubmit={submit}>
          <div className={s.deleteHead}>
            <span className={s.deleteIcon} aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />
                <path d="M12 9v4M12 17h.01" />
              </svg>
            </span>
            <h2 id={titleId} ref={title} tabIndex={-1}>정말 탈퇴할까요?</h2>
          </div>
          <p id={descriptionId} className={s.deleteText}>
            지금까지 쓴 조각·그림·전시와 휴지통까지 바로 지워지고 <strong>되돌릴 수 없어요.</strong>
          </p>
          <label className="field">
            {social ? "확인을 위해 '탈퇴'를 입력해 주세요" : "비밀번호 확인"}
            <input
              className="input"
              type={social ? "text" : "password"}
              autoComplete={social ? "off" : "current-password"}
              placeholder={social ? "탈퇴" : undefined}
              ref={field}
              required
              readOnly={busy}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <div className={s.dangerActions}>
            <button type="button" className="btn ghost" onClick={close} disabled={busy}>
              취소
            </button>
            <button type="submit" className={`btn ${s.dangerBtn}`} disabled={busy || (social ? password.trim() !== "탈퇴" : !password)}>
              {busy ? "지우는 중…" : "탈퇴하기"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
