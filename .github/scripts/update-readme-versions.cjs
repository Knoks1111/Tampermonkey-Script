const fs = require('node:fs');
const path = require('node:path');

function updateReadme(root) {
  const file = path.join(root, 'README.md');
  const before = fs.readFileSync(file, 'utf8');
  const after = before.replace(/^.*raw\.githubusercontent\.com.*$/gm, line => {
    const url = line.match(/https:\/\/raw\.githubusercontent\.com\/[^\s)]+/);
    if (!url || !/\(v[^)]+\)/.test(line)) return line;
    const filename = decodeURIComponent(new URL(url[0]).pathname.split('/').pop());
    if (!filename.endsWith('.user.js')) return line;
    const script = fs.readFileSync(path.join(root, filename), 'utf8');
    const version = script.match(/^\/\/\s*@version\s+(\S+)\s*$/m)?.[1];
    if (!version) throw new Error(`@version introuvable : ${filename}`);
    return line.replace(/\(v[^)]+\)/, `(v${version})`);
  });
  if (after !== before) fs.writeFileSync(file, after, 'utf8');
  return after !== before;
}

module.exports = { updateReadme };
if (require.main === module) {
  console.log(updateReadme(path.resolve(__dirname, '../..'))
    ? 'Versions du README mises à jour.' : 'Versions du README déjà à jour.');
}
