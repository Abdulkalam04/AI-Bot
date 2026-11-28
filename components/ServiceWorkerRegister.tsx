"use client";

import { useEffect } from "react";
import { captureInstallPrompt } from "@/lib/install";

const DEV_CLEANUP_FLAG = "puddle-sw-dev-cleanup";

/** Removes every service worker and Cache Storage entry for this origin. */
async function removeServiceWorkers(): Promise<boolean> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((reg) => reg.unregister()));
  if ("caches" in window) {
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  }
  return registrations.length > 0;
}

export default function ServiceWorkerRegister() {
  useEffect(() => captureInstallPrompt(), []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // Development: never let a service worker serve stale pages or bundles.
    // A worker left over from a production run on the same origin is removed with its caches,
    // and if it was controlling this page, the page reloads once so it comes fresh from the dev server.
    if (process.env.NODE_ENV !== "production") {
      const wasControlled = !!navigator.serviceWorker.controller;
      void removeServiceWorkers()
        .then((removed) => {
          let alreadyReloaded = false;
          try {
            alreadyReloaded = sessionStorage.getItem(DEV_CLEANUP_FLAG) === "1";
            if (removed && wasControlled && !alreadyReloaded) sessionStorage.setItem(DEV_CLEANUP_FLAG, "1");
            else sessionStorage.removeItem(DEV_CLEANUP_FLAG);
          } catch {
            alreadyReloaded = true; // no sessionStorage: don't risk a reload loop
          }
          if (removed && wasControlled && !alreadyReloaded) window.location.reload();
        })
        .catch(() => {
          // ignore: nothing to clean up
        });
      return;
    }

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore registration failures in unsupported/restricted environments
      });
    };
    // This effect usually runs after the window "load" event has already fired.
    if (document.readyState === "complete") {
      register();
      return;
    }
    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
