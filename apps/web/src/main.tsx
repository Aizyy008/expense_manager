import { missingConfig } from './lib/env';

function showConfigError(missing: string[]) {
  const root = document.getElementById('root')!;
  root.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText =
    'max-width:520px;margin:15vh auto;padding:28px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff;border:1px solid #e5e7eb;border-radius:16px;color:#111827;line-height:1.5';
  const h = document.createElement('h1');
  h.textContent = 'This app is not configured yet';
  h.style.cssText = 'font-size:20px;margin:0 0 8px';
  const p = document.createElement('p');
  p.textContent = 'The site was built without these settings. Add them in the hosting dashboard (for Vercel: Settings, Environment Variables) and redeploy:';
  p.style.cssText = 'margin:0 0 12px;color:#4b5563';
  const ul = document.createElement('ul');
  ul.style.cssText = 'margin:0;padding-left:20px;font-family:ui-monospace,monospace;font-size:14px';
  for (const m of missing) {
    const li = document.createElement('li');
    li.textContent = m;
    ul.appendChild(li);
  }
  box.append(h, p, ul);
  root.appendChild(box);
}

if (missingConfig.length) showConfigError(missingConfig);
else void import('./bootstrap');
