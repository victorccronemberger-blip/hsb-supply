import React,{ useEffect, useState } from "react";
export default function InstallUpdate({ busy }) {
  const [waiting, setWaiting] = useState(null);
  useEffect(() => {
    if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
    let active = true;
    navigator.serviceWorker
      .register("/miniapp/sw.js", {
        scope: "/miniapp/",
        updateViaCache: "none",
      })
      .then((reg) => {
        if (reg.waiting && active) setWaiting(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const next = reg.installing;
          next?.addEventListener("statechange", () => {
            if (
              next.state === "installed" &&
              navigator.serviceWorker.controller &&
              active
            )
              setWaiting(next);
          });
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!waiting) return null;
  return (
    <div className="feedback" role="status">
      <span>Uma nova versão do Cyara está pronta.</span>
      <button
        className="subtle-button"
        disabled={busy}
        onClick={() => {
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            () => location.reload(),
            { once: true },
          );
          waiting.postMessage({ type: "ACTIVATE_UPDATE" });
        }}
      >
        Atualizar aplicativo
      </button>
    </div>
  );
}
