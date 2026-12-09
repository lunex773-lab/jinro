import { createBrowserRouter } from "react-router";
import { AppLayout } from "./AppLayout";
import { GmHomePage } from "../routes/gm/GmHomePage";
import { GmRoomPage } from "../routes/gm/GmRoomPage";
import { HomePage } from "../routes/HomePage";
import { JoinCodePage } from "../routes/join/JoinCodePage";
import { JoinNamePage } from "../routes/join/JoinNamePage";
import { NotFoundPage } from "../routes/NotFoundPage";
import { OfflinePlayPage } from "../routes/offline/OfflinePlayPage";
import { OfflineSetupPage } from "../routes/offline/OfflineSetupPage";
import { PlayerRoomPage } from "../routes/play/PlayerRoomPage";

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { path: "/", element: <HomePage /> },
      { path: "/gm", element: <GmHomePage /> },
      { path: "/gm/rooms/:roomId", element: <GmRoomPage /> },
      { path: "/join", element: <JoinCodePage /> },
      { path: "/join/:code", element: <JoinNamePage /> },
      { path: "/play/:roomId", element: <PlayerRoomPage /> },
      { path: "/offline/new", element: <OfflineSetupPage /> },
      { path: "/offline/play", element: <OfflinePlayPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
