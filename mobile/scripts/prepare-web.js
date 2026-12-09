// Builds mobile/www = the web UI + everything it needs to run completely offline:
//   vendor/   onnxruntime-web (WASM), the tokenizer library, Cairo font
//   models/   the Moonshine Arabic ONNX model (downloaded by server/download_model.py)
//   config.js engine = 'local' (on-device recognition, no server)
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const webSrc = path.join(root, '..', 'web');
const www = process.env.AZKAR_WWW_DIR || path.join(root, 'www');
const modelSrc = process.env.AZKAR_MODEL_DIR || path.join(root, '..', 'server', 'models', 'moonshine-ar');
const MODEL_FILES = ['encoder_q8.onnx', 'decoder_q8.onnx', 'tokenizer.json'];

const missing = MODEL_FILES.filter((f) => !fs.existsSync(path.join(modelSrc, f)));
if (missing.length) {
  console.error(`\nModel files missing in ${modelSrc}: ${missing.join(', ')}\n` +
    'Run:  pip install huggingface_hub && python server/download_model.py\n');
  process.exit(1);
}

fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(webSrc, www, { recursive: true });
const vendor = path.join(www, 'vendor');
fs.mkdirSync(vendor, { recursive: true });

// --- onnxruntime-web (WASM only: smaller than the all-in-one bundle) ---
const ortDist = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
for (const f of ['ort.wasm.min.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  fs.copyFileSync(path.join(ortDist, f), path.join(vendor, f));
}

// --- tokenizer library -> single browser script exposing window.AzkarTokenizer ---
esbuild.buildSync({
  stdin: { contents: "export * from '@huggingface/tokenizers';", resolveDir: root, loader: 'js' },
  bundle: true, minify: true, format: 'iife', globalName: 'AzkarTokenizer', platform: 'browser',
  outfile: path.join(vendor, 'tokenizer.js'),
});

// --- Cairo font (Arabic + Latin subsets), so the UI looks the same offline ---
const fontPkg = path.join(root, 'node_modules', '@fontsource', 'cairo');
fs.mkdirSync(path.join(vendor, 'fonts'), { recursive: true });
let css = '';
for (const subset of ['arabic', 'latin']) {
  for (const w of [400, 600, 700]) {
    css += fs.readFileSync(path.join(fontPkg, `${subset}-${w}.css`), 'utf8').replace(/url\(\.\/files\//g, 'url(fonts/');
    const f = `cairo-${subset}-${w}-normal.woff2`;
    fs.copyFileSync(path.join(fontPkg, 'files', f), path.join(vendor, 'fonts', f));
  }
}
css = css.replace(/,\s*url\([^)]*\.woff\)\s*format\("woff"\)/g, '');   // woff2 only
fs.writeFileSync(path.join(vendor, 'fonts.css'), css);

// --- model ---
const modelDst = path.join(www, 'models', 'moonshine-ar');
fs.mkdirSync(modelDst, { recursive: true });
for (const f of MODEL_FILES) fs.copyFileSync(path.join(modelSrc, f), path.join(modelDst, f));

// --- engine switch + index.html wiring ---
fs.writeFileSync(path.join(www, 'config.js'), "window.AZKAR_ENGINE = 'local';\n");
const indexPath = path.join(www, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
html = html.replace(/\s*<link rel="preconnect"[^>]*>/g, '')
           .replace(/\s*<link href="https:\/\/fonts\.googleapis\.com[^>]*>/g, '')
           .replace('<link rel="stylesheet" href="style.css">', '<link rel="stylesheet" href="vendor/fonts.css">\n  <link rel="stylesheet" href="style.css">')
           .replace('<script src="config.js"></script>',
                    '<script src="vendor/ort.wasm.min.js"></script>\n<script src="vendor/tokenizer.js"></script>\n<script src="config.js"></script>');
if (html.includes('googleapis') || !html.includes('vendor/ort.wasm.min.js')) throw new Error('index.html patching failed');
fs.writeFileSync(indexPath, html);

const mb = (p) => (fs.statSync(p).size / 1048576).toFixed(1);
console.log(`www ready (model ${MODEL_FILES.map((f) => mb(path.join(modelDst, f)) + ' MB').join(' + ')})`);
