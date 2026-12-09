// Creates the Android project (once), grants it the permissions it needs, and syncs ../web into it.
// Safe to run repeatedly. Used locally (npm run android:setup) and by the GitHub workflow.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });

if (!fs.existsSync(path.join(root, 'android'))) run('npx cap add android');

const manifestPath = path.join(root, 'android/app/src/main/AndroidManifest.xml');
let xml = fs.readFileSync(manifestPath, 'utf8');

for (const perm of ['android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS']) {
  if (!xml.includes(perm)) {
    xml = xml.replace('</manifest>', `    <uses-permission android:name="${perm}" />\n</manifest>`);
  }
}
// The server usually runs on the local network over plain http.
if (!xml.includes('usesCleartextTraffic')) {
  xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
}
fs.writeFileSync(manifestPath, xml);

run('npx cap sync android');
console.log('Android project ready: mobile/android');
