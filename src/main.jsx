import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
const MiniApp = lazy(() => import("./MiniApp.jsx"));
const AdminConsole = lazy(() => import("./AdminConsole.jsx"));
const Workspace = lazy(() => import("./Workspace.jsx"));
const admin = location.pathname.startsWith("/gestao-interna");
const live = location.pathname.startsWith("/miniapp");
if (live) {
  document.title = "Cyara · Almoxarifado";
  for (const [rel, href] of [
    ["manifest", "/miniapp/app.webmanifest"],
    ["apple-touch-icon", "/miniapp/icons/apple-touch-icon.png"],
  ]) {
    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    document.head.append(link);
  }
  const theme = document.createElement("meta");
  theme.name = "theme-color";
  theme.content = "#f7f9fb";
  document.head.append(theme);
  const apple = document.createElement("meta");
  apple.name = "apple-mobile-web-app-capable";
  apple.content = "yes";
  document.head.append(apple);
}
createRoot(document.getElementById("root")).render(
  <MotionConfig reducedMotion="user">
    <Suspense
      fallback={
        <p style={{ padding: 32, fontFamily: "system-ui", color: "#315779" }}>
          Carregando Cyara…
        </p>
      }
    >
      {admin ? <AdminConsole /> : live ? <MiniApp /> : <Workspace />}
    </Suspense>
  </MotionConfig>,
);
