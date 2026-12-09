import jsQR from "jsqr";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import styles from "./p2p.module.css";

const t = ja.connectionTest.camera;

/** 読み取りの間隔。端末が熱くならない程度にする。 */
const SCAN_INTERVAL_MS = 150;
/** 違う QR コードだったとき、次に読むまで待つ時間（同じ QR を何度も読まないため）。 */
const RETRY_AFTER_REJECT_MS = 1500;
/** 読み取りに使う画像の一辺の上限（大きいほど細かい QR を読めるが、重くなる）。 */
const MAX_DECODE_SIZE = 720;

function cameraSupported(): boolean {
  return typeof navigator.mediaDevices?.getUserMedia === "function";
}

function cameraErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return t.denied;
    case "NotFoundError":
    case "OverconstrainedError":
      return t.notFound;
    case "NotReadableError":
    case "AbortError":
      return t.busy;
    default:
      return t.failed;
  }
}

/**
 * カメラで QR コードを読む（全画面）。
 * 読めた文字は onScan に渡す。onScan が理由（文字列）を返したら読み取りを続け、null を返したら終わる
 * （閉じるのは呼び出し側）。カメラは画面を閉じたときに必ず止める。
 */
export function QrScanner(props: {
  title: string;
  onScan: (text: string) => Promise<string | null>;
  onClose: () => void;
  onNote: (text: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(() =>
    cameraSupported() ? null : t.unavailable,
  );
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const handleScan = useEffectEvent((text: string) => props.onScan(text));
  const note = useEffectEvent((text: string) => props.onNote(text));

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    if (!cameraSupported()) {
      note("カメラを使えない（この端末・ブラウザに機能がない）");
      return;
    }
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    const scan = async () => {
      if (stopped || context === null) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
        // 映像の中央の正方形だけを読む（画面の枠と合わせる）。
        const side = Math.floor(Math.min(video.videoWidth, video.videoHeight) * 0.9);
        const size = Math.min(side, MAX_DECODE_SIZE);
        canvas.width = size;
        canvas.height = size;
        context.drawImage(
          video,
          (video.videoWidth - side) / 2,
          (video.videoHeight - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size,
        );
        const found = jsQR(context.getImageData(0, 0, size, size).data, size, size, {
          inversionAttempts: "dontInvert",
        });
        if (found !== null && found.data !== "") {
          setBusy(true);
          setHint(null);
          const rejection = await handleScan(found.data);
          if (stopped) return;
          setBusy(false);
          if (rejection === null) return;
          setHint(rejection);
          timer = window.setTimeout(() => void scan(), RETRY_AFTER_REJECT_MS);
          return;
        }
      }
      timer = window.setTimeout(() => void scan(), SCAN_INTERVAL_MS);
    };

    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      })
      .then(async (media) => {
        if (stopped) {
          for (const track of media.getTracks()) track.stop();
          return;
        }
        stream = media;
        video.srcObject = media;
        await video.play().catch(() => undefined);
        const settings = media.getVideoTracks()[0]?.getSettings();
        note(`カメラを開始（${settings?.width ?? "?"}×${settings?.height ?? "?"}）`);
        void scan();
      })
      .catch((cause: unknown) => {
        if (stopped) return;
        setError(cameraErrorMessage(cause));
        note(`カメラを使えない（${cause instanceof DOMException ? cause.name : "不明なエラー"}）`);
      });

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      if (stream !== null) for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
    };
  }, []);

  return (
    <div className={styles.scanner} role="dialog" aria-modal="true" aria-label={props.title}>
      <div className={styles.scannerView}>
        <video ref={videoRef} playsInline muted autoPlay data-testid="qr-video" />
        {error === null && <div className={styles.scannerFrame} aria-hidden="true" />}
      </div>
      <div className={styles.scannerPanel}>
        <p className={styles.scannerTitle}>{props.title}</p>
        {error !== null ? (
          <p role="alert" className={ui.error}>
            {error}
          </p>
        ) : (
          <p className={ui.muted} role="status">
            {busy ? t.reading : (hint ?? t.hint)}
          </p>
        )}
        <Button variant="secondary" onClick={props.onClose}>
          {t.close}
        </Button>
      </div>
    </div>
  );
}
