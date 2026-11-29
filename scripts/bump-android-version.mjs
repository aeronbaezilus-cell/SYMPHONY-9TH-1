import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const propsPath = path.resolve(__dirname, '..', 'android', 'gradle.properties');

if (fs.existsSync(propsPath)) {
  const raw = fs.readFileSync(propsPath, 'utf8');
  const codeMatch = raw.match(/^SYMPHONY_VERSION_CODE=(\d+)/m);
  const nameMatch = raw.match(/^SYMPHONY_VERSION_NAME=([^\r\n]+)/m);
  const currentCode = codeMatch ? parseInt(codeMatch[1], 10) : 1;
  const nextCode = currentCode + 1;
  const nextName = `1.1.${nextCode}`;

  let updated = raw;
  if (codeMatch) {
    updated = updated.replace(/^SYMPHONY_VERSION_CODE=\d+/m, `SYMPHONY_VERSION_CODE=${nextCode}`);
  } else {
    updated += `\nSYMPHONY_VERSION_CODE=${nextCode}\n`;
  }
  if (nameMatch) {
    updated = updated.replace(/^SYMPHONY_VERSION_NAME=[^\r\n]+/m, `SYMPHONY_VERSION_NAME=${nextName}`);
  } else {
    updated += `SYMPHONY_VERSION_NAME=${nextName}\n`;
  }
  fs.writeFileSync(propsPath, updated, 'utf8');
  console.log(`Bumped Android version to ${nextName} (versionCode ${nextCode})`);
}
