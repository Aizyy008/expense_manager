import { toast } from 'sonner';

const UPDATE_CHECK_MS = 15 * 60 * 1000;
const FORM_PATH = /\/(new|edit)(\/|$)/;

function applyUpdate(waiting: ServiceWorker): void {
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  });
  waiting.postMessage({ type: 'SKIP_WAITING' });
}

function offerUpdate(waiting: ServiceWorker): void {
  const busy = FORM_PATH.test(window.location.pathname) || document.querySelector('[role="dialog"]') !== null;
  if (!busy) {
    applyUpdate(waiting);
    return;
  }
  toast('A new version of Grantly is ready', {
    id: 'app-update',
    duration: Infinity,
    description: 'Reload when you have saved your work.',
    action: { label: 'Reload', onClick: () => applyUpdate(waiting) },
  });
}

export function startUpdates(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const run = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) offerUpdate(registration.waiting);
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          installing?.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller && registration.waiting) offerUpdate(registration.waiting);
          });
        });
        const check = () => {
          if (document.visibilityState === 'visible' && navigator.onLine) void registration.update().catch(() => undefined);
        };
        setInterval(check, UPDATE_CHECK_MS);
        document.addEventListener('visibilitychange', check);
      })
      .catch(() => undefined);
  };
  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run, { once: true });
}
