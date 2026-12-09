import { cryptoRandom } from "@werewolf-gm/game-engine";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button, Card, ErrorText, Screen, ui } from "../../components/ui";
import { ConnectionTest } from "../../features/p2p/connection-test";
import { describeDevice } from "../../features/p2p/diagnostics";
import styles from "../../features/p2p/p2p.module.css";
import { QrScanner } from "../../features/p2p/QrScanner";
import {
  buildReport,
  peerLabel,
  PHASE_LABELS,
  type PeerSnapshot,
  type TestRole,
  type TestSnapshot,
} from "../../features/p2p/report";
import { ja } from "../../i18n/ja";

const t = ja.connectionTest;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function isStandalone(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia("(display-mode: standalone)").matches;
}

/** 相手に読んでもらう接続情報（QR コードと、カメラが使えないとき用の文字）。 */
function CodeDisplay(props: { code: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <>
      <div className={styles.qrBox} data-testid="signal-qr">
        <QRCodeSVG
          value={props.code}
          level="L"
          size={320}
          marginSize={4}
          bgColor="#ffffff"
          fgColor="#000000"
          title={t.qrTitle}
        />
      </div>
      <details className={styles.details}>
        <summary>{t.text.give}</summary>
        <textarea
          className={styles.codeText}
          readOnly
          value={props.code}
          data-testid="signal-text"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button variant="secondary" onClick={() => void copyText(props.code).then(setCopied)}>
          {copied === true ? t.text.copied : t.text.copy}
        </Button>
        {copied === false && <p className={ui.muted}>{t.text.copyFailed}</p>}
      </details>
    </>
  );
}

/** 相手の接続情報を文字で受け取る（カメラが使えないとき）。 */
function CodeInput(props: { onSubmit: (text: string) => Promise<string | null> }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const result = await props.onSubmit(value);
    setBusy(false);
    setError(result);
    if (result === null) setValue("");
  };
  return (
    <details className={styles.details}>
      <summary>{t.text.receive}</summary>
      <textarea
        className={styles.codeText}
        value={value}
        placeholder={t.text.placeholder}
        aria-label={t.text.placeholder}
        data-testid="signal-input"
        onChange={(event) => setValue(event.target.value)}
      />
      <Button
        variant="secondary"
        disabled={busy || value.trim() === ""}
        onClick={() => void submit()}
      >
        {t.text.load}
      </Button>
      <ErrorText message={error} />
    </details>
  );
}

function PhaseTag(props: { peer: PeerSnapshot }) {
  const tone =
    props.peer.phase === "OPEN"
      ? styles.phaseOk
      : props.peer.phase === "FAILED" || props.peer.phase === "CLOSED"
        ? styles.phaseBad
        : "";
  return <span className={`${styles.phase} ${tone}`}>{PHASE_LABELS[props.peer.phase]}</span>;
}

function PeerStats(props: { peer: PeerSnapshot }) {
  const { peer } = props;
  const p = t.peer;
  return (
    <>
      {peer.silent && peer.phase === "OPEN" && <p className={ui.banner}>{p.silent}</p>}
      <dl className={styles.stats}>
        <dt>{p.device}</dt>
        <dd>{peer.remoteDevice ?? p.unknown}</dd>
        {peer.connectMs !== null && (
          <>
            <dt>{p.connectTime}</dt>
            <dd>{p.seconds(peer.connectMs)}</dd>
          </>
        )}
        <dt>{p.route}</dt>
        <dd>{peer.route ?? p.undecided}</dd>
        <dt>{p.rtt}</dt>
        <dd>
          {peer.rtt === null
            ? "-"
            : p.rttValue(peer.rtt.lastMs, peer.rtt.averageMs, peer.rtt.maxMs)}
        </dd>
        <dt>{p.pings}</dt>
        <dd>
          {peer.pingsSent} / {peer.pongsReceived} / {peer.lost}
        </dd>
        <dt>{p.messages}</dt>
        <dd>
          {peer.messagesOut} / {peer.messagesIn}
        </dd>
        {peer.lastMessage !== null && (
          <>
            <dt>{p.lastMessage}</dt>
            <dd data-testid="last-message">{peer.lastMessage}</dd>
          </>
        )}
      </dl>
      <ErrorText message={peer.error} />
    </>
  );
}

function HostPeerCard(props: { peer: PeerSnapshot; test: ConnectionTest; onScan: () => void }) {
  const { peer, test } = props;
  return (
    <section
      className={ui.card}
      data-testid="peer-card"
      data-slot={peer.slot}
      data-phase={peer.phase}
    >
      <div className={styles.peerHead}>
        <h3 className={ui.cardTitle}>{peerLabel("HOST", peer.slot)}</h3>
        <PhaseTag peer={peer} />
      </div>
      {peer.phase === "PREPARING" && <p className={ui.muted}>{t.host.preparing}</p>}
      {peer.phase === "SHOWING_CODE" && peer.code !== null && (
        <>
          <p>{t.host.step1}</p>
          <CodeDisplay code={peer.code} />
          <p>{t.host.step2}</p>
          <Button onClick={props.onScan}>{t.host.scanAnswer}</Button>
          <CodeInput onSubmit={(text) => test.acceptAnswer(text)} />
        </>
      )}
      {(peer.phase === "CONNECTING" ||
        peer.phase === "OPEN" ||
        peer.phase === "CLOSED" ||
        peer.phase === "FAILED") && <PeerStats peer={peer} />}
      {(peer.phase === "CLOSED" || peer.phase === "FAILED") && (
        <Button variant="secondary" onClick={() => void test.retryGuest(peer.slot)}>
          {t.host.retry}
        </Button>
      )}
    </section>
  );
}

function HostView(props: { snapshot: TestSnapshot; test: ConnectionTest; onScan: () => void }) {
  const { snapshot, test } = props;
  const preparing = snapshot.peers.some((p) => p.phase === "PREPARING");
  const open = snapshot.peers.some((p) => p.phase === "OPEN");
  return (
    <>
      <Card title={t.roleHost}>
        {snapshot.peers.length === 0 && <p className={ui.muted}>{t.host.empty}</p>}
        <div className={ui.stack}>
          <Button disabled={preparing} onClick={() => void test.addGuest()}>
            {t.host.addGuest}
          </Button>
          <Button variant="secondary" disabled={!open} onClick={() => test.sendText()}>
            {t.host.sendAll}
          </Button>
        </div>
      </Card>
      {snapshot.peers.map((peer) => (
        <HostPeerCard
          key={`${peer.slot}-${peer.attempt}`}
          peer={peer}
          test={test}
          onScan={props.onScan}
        />
      ))}
    </>
  );
}

function GuestView(props: { snapshot: TestSnapshot; test: ConnectionTest; onScan: () => void }) {
  const { snapshot, test } = props;
  const peer = snapshot.peers[0];
  if (peer === undefined) {
    return (
      <Card title={t.roleGuest}>
        <p className={ui.muted}>{t.guest.scanFirst}</p>
        <Button onClick={props.onScan}>{t.guest.scanOffer}</Button>
        <CodeInput onSubmit={(text) => test.acceptOffer(text)} />
      </Card>
    );
  }
  return (
    <section
      className={ui.card}
      data-testid="peer-card"
      data-slot={peer.slot}
      data-phase={peer.phase}
    >
      <div className={styles.peerHead}>
        <h3 className={ui.cardTitle}>{t.roleGuest}</h3>
        <PhaseTag peer={peer} />
      </div>
      {peer.phase === "PREPARING" && <p className={ui.muted}>{t.guest.preparing}</p>}
      {peer.phase === "SHOWING_CODE" && peer.code !== null && (
        <>
          <p>{t.guest.showAnswer}</p>
          <CodeDisplay code={peer.code} />
          <p className={ui.muted}>{t.guest.waiting}</p>
        </>
      )}
      {(peer.phase === "OPEN" || peer.phase === "CLOSED" || peer.phase === "FAILED") && (
        <PeerStats peer={peer} />
      )}
      {peer.phase === "OPEN" && <Button onClick={() => test.sendText()}>{t.guest.send}</Button>}
      {peer.phase !== "PREPARING" && (
        <>
          <Button variant="secondary" onClick={props.onScan}>
            {t.guest.rescan}
          </Button>
          <CodeInput onSubmit={(text) => test.acceptOffer(text)} />
        </>
      )}
    </section>
  );
}

function ReportCard(props: { snapshot: TestSnapshot; device: string }) {
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    const report = buildReport(props.snapshot, {
      createdAt: new Date().toLocaleString("ja-JP", { timeZoneName: "short" }),
      device: props.device,
      userAgent: navigator.userAgent,
      standalone: isStandalone(),
      online: navigator.onLine,
      appVersion: __APP_BUILD__,
    });
    setText(report);
    setCopied(await copyText(report));
  };
  return (
    <Card title={t.report.title}>
      <p className={ui.muted}>{t.report.note}</p>
      <Button onClick={() => void copy()}>{t.report.copy}</Button>
      {copied !== null && (
        <p className={ui.muted} role="status">
          {copied ? t.report.copied : t.report.failed}
        </p>
      )}
      {text !== null && (
        <textarea
          className={styles.codeText}
          readOnly
          value={text}
          rows={10}
          data-testid="report-text"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </Card>
  );
}

function LogCard(props: { snapshot: TestSnapshot }) {
  return (
    <Card title={t.logTitle}>
      <ol className={styles.log} data-testid="test-log">
        {props.snapshot.log.slice(-60).map((entry, index) => (
          <li key={`${entry.at}-${index}`}>
            +{(entry.at / 1000).toFixed(1)}s {entry.text}
          </li>
        ))}
      </ol>
    </Card>
  );
}

function WakeLockCard(props: { snapshot: TestSnapshot; test: ConnectionTest }) {
  const status = props.snapshot.wakeLock;
  if (status === "UNSUPPORTED") {
    return <p className={ui.muted}>{t.wakeLock.unsupported}</p>;
  }
  return (
    <>
      <label className={styles.toggle}>
        <input
          type="checkbox"
          checked={status === "ON"}
          onChange={(event) => void props.test.setWakeLock(event.target.checked)}
        />
        {t.wakeLock.label}
      </label>
      {status === "ERROR" && <p className={ui.muted}>{t.wakeLock.error}</p>}
    </>
  );
}

/** 1 回分のテスト。やり直すときは丸ごと作り直す。 */
function ConnectionTestRun(props: { onRestart: () => void }) {
  const [device] = useState(() => describeDevice(navigator.userAgent, navigator.maxTouchPoints));
  const [test] = useState(
    () => new ConnectionTest({ now: () => Date.now(), random: cryptoRandom(), device }),
  );
  const snapshot = useSyncExternalStore(test.subscribe, test.getSnapshot);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    test.start();
    return () => test.dispose();
  }, [test]);

  const choose = (role: TestRole) => test.chooseRole(role);
  const onScan = async (text: string): Promise<string | null> => {
    const result =
      snapshot.role === "HOST" ? await test.acceptAnswer(text) : await test.acceptOffer(text);
    if (result === null) setScanning(false);
    return result;
  };

  return (
    <>
      {snapshot.role === null ? (
        <Card title={t.chooseRole}>
          <p className={ui.muted}>{t.intro}</p>
          <p className={ui.muted}>{t.noServer}</p>
          <h3 className={ui.label}>{t.checksTitle}</h3>
          <ol className={styles.checks}>
            {t.checks.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
          <div className={ui.stack}>
            <Button onClick={() => choose("HOST")}>{t.becomeHost}</Button>
            <Button variant="secondary" onClick={() => choose("GUEST")}>
              {t.becomeGuest}
            </Button>
          </div>
        </Card>
      ) : snapshot.role === "HOST" ? (
        <HostView snapshot={snapshot} test={test} onScan={() => setScanning(true)} />
      ) : (
        <GuestView snapshot={snapshot} test={test} onScan={() => setScanning(true)} />
      )}

      {snapshot.role !== null && (
        <>
          <WakeLockCard snapshot={snapshot} test={test} />
          <ReportCard snapshot={snapshot} device={device} />
          <LogCard snapshot={snapshot} />
          <Button
            variant="danger"
            onClick={() => {
              if (window.confirm(t.restartConfirm)) props.onRestart();
            }}
          >
            {t.restart}
          </Button>
        </>
      )}

      {scanning && snapshot.role !== null && (
        <QrScanner
          title={snapshot.role === "HOST" ? t.host.scanAnswer : t.guest.scanOffer}
          onScan={onScan}
          onClose={() => setScanning(false)}
          onNote={(text) => test.note(text)}
        />
      )}
    </>
  );
}

/** 端末同士の接続テスト（Phase 3 の最初の工程。ホスト方式の実機確認用）。 */
export function ConnectionTestPage() {
  const [generation, setGeneration] = useState(0);
  return (
    <Screen title={t.title} backTo="/">
      <ConnectionTestRun key={generation} onRestart={() => setGeneration((g) => g + 1)} />
      <p className={ui.muted}>{t.version(__APP_BUILD__)}</p>
    </Screen>
  );
}
