import { useState } from "react";
import { ui } from "../../components/ui";
import { ja } from "../../i18n/ja";

/** ホーム画面に追加したアプリとして開いているか。 */
function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
}

/**
 * ホーム画面への追加の案内（phase2-plan 2.5）。
 * iPhone の Safari は、しばらく使わないサイトの保存データを消すことがある。ホーム画面に追加すると消えにくくなる。
 */
export function InstallGuide() {
  const [standalone] = useState(isStandalone);
  if (standalone) return null;
  const g = ja.pwa.install;
  return (
    <details className={ui.card}>
      <summary className={ui.cardTitle}>{g.title}</summary>
      <p className={ui.muted}>{g.why}</p>
      <p>
        <strong>{g.iphone}</strong>
      </p>
      <ol>
        {g.iphoneSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p>
        <strong>{g.android}</strong>
      </p>
      <ol>
        {g.androidSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className={ui.muted}>{g.firstTime}</p>
    </details>
  );
}
