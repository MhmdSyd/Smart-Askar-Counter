// One command to get a ready-to-build Android project:
//   1. builds mobile/www (UI + offline engine + model)
//   2. creates mobile/android (first time only)
//   3. permissions (microphone), launcher icons, splash screens from mobile/resources
//   4. cap sync
// Safe to run repeatedly. Used locally (npm run android:setup) and by the GitHub workflow.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });

run('node scripts/prepare-web.js');
if (!fs.existsSync(path.join(root, 'android'))) run('npx cap add android');

const res = path.join(root, 'android/app/src/main/res');

// --- permissions ---
const manifestPath = path.join(root, 'android/app/src/main/AndroidManifest.xml');
let xml = fs.readFileSync(manifestPath, 'utf8');
for (const perm of ['android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS']) {
  if (!xml.includes(perm)) xml = xml.replace('</manifest>', `    <uses-permission android:name="${perm}" />\n</manifest>`);
}
fs.writeFileSync(manifestPath, xml);

// --- launcher icons (legacy + round + adaptive) ---
fs.cpSync(path.join(root, 'resources/android/res'), res, { recursive: true, force: true });
for (const stale of ['drawable-v24/ic_launcher_foreground.xml', 'drawable/ic_launcher_background.xml']) {
  fs.rmSync(path.join(res, stale), { force: true });        // Capacitor's default vector icon
}

// --- splash screens: replace every template splash.png with the one of the same size ---
const pngSize = (f) => { const b = fs.readFileSync(f); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };
for (const dir of fs.readdirSync(res).filter((d) => d.startsWith('drawable'))) {
  const target = path.join(res, dir, 'splash.png');
  if (!fs.existsSync(target)) continue;
  const src = path.join(root, 'resources/android/splash', pngSize(target) + '.png');
  if (fs.existsSync(src)) fs.copyFileSync(src, target);
  else console.warn('no splash image for', dir, pngSize(target));
}

run('npx cap sync android');
console.log('Android project ready: mobile/android');
