"use client";

// A day's picture: the drawn image when there is one, otherwise (no image AI, a failed drawing, or a
// signed URL that expired after an hour) the scene's example illustration. Same box as Art (.art).

import { useState } from "react";
import Art from "./Art";

export default function Picture({ scene, imageUrl, alt, imageError = false }) {
  const [failedUrl, setFailedUrl] = useState(null);
  if (imageError || (imageUrl && failedUrl === imageUrl)) return <PictureError />;
  if (!imageUrl) return <Art scene={scene} />;
  // eslint-disable-next-line @next/next/no-img-element -- signed Storage URLs; next/image would need a remote pattern and re-host them
  return <img className="art art-img" src={imageUrl} alt={alt ?? ""} loading="lazy" onError={() => setFailedUrl(imageUrl)} />;
}

// Same square as a picture, so calendar tiles, picking tiles and exhibition rows keep their shape.
// Small boxes show only the sign (globals.css .art-error); screen readers always get the full message.
function PictureError() {
  return (
    <span className="art art-error" role="img" aria-label="그림을 불러오지 못했어요. 화면을 새로고침해 주세요.">
      <svg className="art-error-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2.5" />
        <path d="M3 16l5-5 4 4 2-2 7 6" />
        <path d="M4 3l16 18" />
      </svg>
      <span className="art-error-text" aria-hidden="true">그림을 불러오지 못했어요</span>
      <span className="art-error-hint" aria-hidden="true">화면을 새로고침해 주세요</span>
    </span>
  );
}
