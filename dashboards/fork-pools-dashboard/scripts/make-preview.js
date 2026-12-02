// Wraps fork-pools.html in the skeleton the Artifact platform adds at publish time (same as the PIL dashboard's
// make-preview.js) for a local preview. Usage: node scripts/make-preview.js [light|dark] -> _preview[-theme].html
const fs = require("fs");
const path = require("path");
const theme = process.argv[2];
const content = fs.readFileSync(path.join(__dirname, "..", "fork-pools.html"), "utf8");
const skeleton = '<!doctype html><html' + (theme ? ' data-theme="' + theme + '"' : '') + '><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><style>:root{color-scheme:light}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#faf9f5;color:#141413}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>\n';
const name = theme ? "_preview-" + theme + ".html" : "_preview.html";
fs.writeFileSync(path.join(__dirname, "..", name), skeleton + content + "</body></html>\n");
console.log("wrote", name);
