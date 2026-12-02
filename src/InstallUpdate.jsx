import React,{ useEffect, useState } from "react";
export default function InstallUpdate({ busy }) {
  const [waiting, setWaiting] = useState(null);
  useEffect(() => {
    if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
    let active = true;
    let detach = () => {};
    navigator.serviceWorker
      .register("/miniapp/sw.js", {
        scope: "/miniapp/",
        updateViaCache: "none",
      })
      .then((reg) => {
        if (!active) return;
        const updateNotice = () => {
          if (active) setWaiting(reg.active ? reg.waiting : null);
        };
        const trackInstallation = () => {
          const worker = reg.installing;
          worker?.addEventListener("statechange", updateNotice);
        };
        const controllerChanged = () => updateNotice();
        updateNotice();
        trackInstallation();
        reg.addEventListener("updatefound", trackInstallation);
        navigator.serviceWorker.addEventListener("controllerchange", controllerChanged);
        detach = () => {
          reg.removeEventListener("updatefound", trackInstallation);
          navigator.serviceWorker.removeEventListener("controllerchange", controllerChanged);
        };
      })
      .catch(() => {});
    return () => {
      active = false;
      detach();
    };
  }, []);
  if (!waiting) return null;
  return (
    <div className="feedback app-update-notice" role="status">
      <span>Nova versão disponível.</span>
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
