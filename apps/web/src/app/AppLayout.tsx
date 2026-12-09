import { Outlet } from "react-router";
import { UpdatePrompt } from "../features/pwa/UpdatePrompt";

/** すべての画面に共通の枠（更新の通知）。 */
export function AppLayout() {
  return (
    <>
      <UpdatePrompt />
      <Outlet />
    </>
  );
}
