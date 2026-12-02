// Builds the web app for Vercel: `npm run build:web`, then `vercel deploy dist --prod`.
// 1. Exports the Expo web bundle (single-page app) into dist/.
// 2. Moves assets out of dist/assets/node_modules, because the Vercel CLI never
//    uploads folders named node_modules (that is why icons were missing).
// 3. Adds home-screen tags so "Add to Home Screen" opens it like an app.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('dist');
// Keep the Vercel project link (dist/.vercel) so redeploys go to the same site.
const link = path.join(dist, '.vercel');
const savedLink = path.resolve('.vercel-link-tmp');
if (fs.existsSync(link)) fs.cpSync(link, savedLink, { recursive: true });
fs.rmSync(dist, { recursive: true, force: true });
execSync('npx expo export -p web --output-dir dist', { stdio: 'inherit' });
if (fs.existsSync(savedLink)) {
  fs.cpSync(savedLink, link, { recursive: true });
  fs.rmSync(savedLink, { recursive: true, force: true });
}

const from = path.join(dist, 'assets', 'node_modules');
const to = path.join(dist, 'assets', 'vendor');
if (fs.existsSync(from)) fs.renameSync(from, to);

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (/\.(js|css|html|json|map)$/.test(entry.name)) {
      const text = fs.readFileSync(p, 'utf8');
      if (text.includes('assets/node_modules/')) {
        fs.writeFileSync(p, text.replaceAll('assets/node_modules/', 'assets/vendor/'));
      }
    }
  }
}
walk(dist);

const indexPath = path.join(dist, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
const head = [
  '<link rel="manifest" href="/manifest.webmanifest" />',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
  '<meta name="apple-mobile-web-app-title" content="Pickup GT" />',
  '<meta name="theme-color" content="#ffffff" />',
].join('\n    ');
if (!html.includes('rel="manifest"')) html = html.replace('</head>', `    ${head}\n  </head>`);
html = html.replace('width=device-width, initial-scale=1, shrink-to-fit=no', 'width=device-width, initial-scale=1, viewport-fit=cover');
fs.writeFileSync(indexPath, html);

const leftover = [];
(function check(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules') leftover.push(p);
      else check(p);
    }
  }
})(dist);
if (leftover.length) throw new Error(`Still have node_modules folders in dist: ${leftover.join(', ')}`);
console.log('\nWeb build ready in dist/. Deploy with: vercel deploy dist --prod');
