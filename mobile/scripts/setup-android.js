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
const PERMS = [
  ['android.permission.RECORD_AUDIO', ''],
  ['android.permission.MODIFY_AUDIO_SETTINGS', ''],
  // backup file in Documents/AzkarCounter (older Android versions need the storage permission)
  ['android.permission.READ_EXTERNAL_STORAGE', ' android:maxSdkVersion="32"'],
  ['android.permission.WRITE_EXTERNAL_STORAGE', ' android:maxSdkVersion="29"'],
  // keep listening with the screen off: microphone foreground service + notification + CPU wake lock
  ['android.permission.FOREGROUND_SERVICE', ''],
  ['android.permission.FOREGROUND_SERVICE_MICROPHONE', ''],
  ['android.permission.POST_NOTIFICATIONS', ''],
  ['android.permission.WAKE_LOCK', ''],
];
for (const [perm, extra] of PERMS) {
  if (!xml.includes(perm)) xml = xml.replace('</manifest>', `    <uses-permission android:name="${perm}"${extra} />\n</manifest>`);
}
// Android 10 only: let the app use plain file paths in shared storage
if (!xml.includes('requestLegacyExternalStorage')) xml = xml.replace('<application', '<application android:requestLegacyExternalStorage="true"');
if (!xml.includes('MicForegroundService')) {
  xml = xml.replace('</application>',
    '    <service android:name=".MicForegroundService" android:exported="false" android:foregroundServiceType="microphone" />\n    </application>');
}
fs.writeFileSync(manifestPath, xml);

// --- native code: MainActivity + AzkarNative plugin (screen-on, microphone service) ---
const javaDst = path.join(root, 'android/app/src/main/java/com/azkar/counter');
fs.mkdirSync(javaDst, { recursive: true });
fs.cpSync(path.join(root, 'native/android/java'), javaDst, { recursive: true, force: true });
fs.cpSync(path.join(root, 'native/android/res'), res, { recursive: true, force: true });

// --- signing: the SAME key on every build, so a new APK installs over the old app and keeps its data ---
// (a CI runner otherwise creates a brand-new debug key each time, Android refuses the update,
//  the user has to uninstall first, and uninstalling erases the app's data)
const gradlePath = path.join(root, 'android/app/build.gradle');
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (!gradle.includes('azkarSigning')) {
  gradle += `
// azkarSigning — added by mobile/scripts/setup-android.js
android {
    signingConfigs {
        azkar {
            storeFile file("$rootDir/../signing/azkar.keystore")
            storePassword "azkar-counter"
            keyAlias "azkar"
            keyPassword "azkar-counter"
        }
    }
    buildTypes {
        debug { signingConfig signingConfigs.azkar }
        release { signingConfig signingConfigs.azkar }
    }
}
`;
  fs.writeFileSync(gradlePath, gradle);
}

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
