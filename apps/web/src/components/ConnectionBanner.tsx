import { ja } from "../i18n/ja";
import type { ConnectionStatus } from "../services/room-socket";
import { ui } from "./ui";

export function ConnectionBanner(props: { status: ConnectionStatus }) {
  if (props.status === "open") return null;
  const text = {
    connecting: ja.connection.connecting,
    reconnecting: ja.connection.reconnecting,
    closed: ja.connection.closed,
    unauthorized: ja.connection.unauthorized,
  }[props.status];
  return (
    <div role="status" className={ui.banner}>
      {text}
    </div>
  );
}
