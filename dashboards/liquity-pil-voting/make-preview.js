// Wraps dashboard.html in the same skeleton the Artifact platform adds at publish time, so the local preview
// (npx serve) behaves like the published page ([hidden] rule, reset, color-scheme).
// Usage: node make-preview.js [light|dark]   -> _preview.html (system theme) or _preview-light/dark.html
const fs = require('fs');
const theme = process.argv[2];
const content = fs.readFileSync('dashboard.html', 'utf8');
const skeleton = '<!doctype html><html lang="en"' + (theme ? ' data-theme="' + theme + '"' : '') + '><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><style>:root{color-scheme:light}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#faf9f5;color:#141413}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>\n';
const name = theme ? '_preview-' + theme + '.html' : '_preview.html';
fs.writeFileSync(name, skeleton + content + '</body></html>\n');
console.log('wrote', name);
