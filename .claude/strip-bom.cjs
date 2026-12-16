/** Retire un eventuel BOM UTF-8 des manifestes npm. Script jetable. */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

for (const f of ['backend/package.json', 'package.json', 'package-lock.json']) {
  const full = path.join(root, f);
  const buf = fs.readFileSync(full);
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    fs.writeFileSync(full, buf.subarray(3));
    console.log(f, '-> BOM supprime');
  } else {
    console.log(f, '-> pas de BOM');
  }
}

// Re-serialise le manifeste backend pour normaliser l'indentation.
const pkgPath = path.join(root, 'backend/package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
console.log('\njose declare :', pkg.dependencies.jose);
