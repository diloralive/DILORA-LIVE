const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');

// Include every page needed by the web app and the member social experience.
const files = [
  'index.html',
  'member.html',
  'member-home.html',
  'admin.html',
  'creator.html',
  'offline.html',
  'verify-statement.html',
  'manifest.webmanifest',
  'sw.js'
];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const file of files) {
  const source = path.join(root, file);
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(out, file));
    console.log('Copied ' + file);
  } else {
    console.warn('Optional web page not found: ' + file);
  }
}

for (const dir of ['assets']) {
  const source = path.join(root, dir);
  if (fs.existsSync(source)) {
    fs.cpSync(source, path.join(out, dir), { recursive: true });
  }
}

console.log('DILORA LIVE web files copied to www/.');

// Android APK workflow trigger after SDK package argument fix.
