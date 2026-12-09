import { useEffect, useState } from "react";
import { ja } from "../i18n/ja";
import { ui } from "./ui";

/**
 * 画面プライバシー（v1.0.0 11.4 / UNAS 7.2）。
 * バックグラウンドへ移ったら秘密情報を覆い、戻ってきても本人がタップするまで隠したままにする。
 */
export function PrivacyShield(props: { enabled: boolean }) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!props.enabled) return;
    const hide = () => {
      if (document.visibilityState === "hidden") setHidden(true);
    };
    const hideNow = () => setHidden(true);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", hideNow);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", hideNow);
    };
  }, [props.enabled]);

  if (!props.enabled || !hidden) return null;
  return (
    <button type="button" className={ui.shield} onClick={() => setHidden(false)}>
      <strong>{ja.privacy.hidden}</strong>
      <span className={ui.muted}>{ja.privacy.reveal}</span>
    </button>
  );
}
