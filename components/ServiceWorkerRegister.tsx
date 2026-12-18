"use client";

import { useEffect } from "react";

/**
 * Registers the service worker that keeps app entry on the latest UI.
 *
 * The worker itself is network-first for the HTML shell (public/sw.js).
 * This component also checks for a newer worker on entry, when the app
 * returns to the foreground, and when connectivity returns — then
 * activates it and reloads once, so an installed app never sits on the
 * previous version until a manual refresh.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;

    const onControllerChange = () => {
      // First-ever install also fires this; only an actual update
      // (there was already a controller) needs the one-time reload.
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    let registration: ServiceWorkerRegistration | null = null;
    const checkForUpdate = () => {
      void registration?.update().catch(() => { /* offline — next entry retries */ });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") checkForUpdate();
    };

    navigator.serviceWorker
      .register(`${basePath}/sw.js`, { scope: `${basePath}/`, updateViaCache: "none" })
      .then((reg) => {
        registration = reg;
        const activateWaiting = () => {
          reg.waiting?.postMessage({ type: "SKIP_WAITING" });
        };
        activateWaiting();
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed") activateWaiting();
          });
        });
        checkForUpdate();
      })
      .catch(() => { /* unsupported / insecure context — app still works online */ });

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", checkForUpdate);
    window.addEventListener("focus", checkForUpdate);

    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", checkForUpdate);
      window.removeEventListener("focus", checkForUpdate);
    };
  }, []);

  return null;
}
