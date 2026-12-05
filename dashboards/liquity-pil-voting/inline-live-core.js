// Copies live-core.js into dashboard.html, between the LIVE-CORE markers (its own <script>, before the page
// code). Run after editing live-core.js; splice-live-data.js and the fork merge never touch this region.
// Usage: node inline-live-core.js
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, 'dashboard.html');
const core = fs.readFileSync(path.join(__dirname, 'live-core.js'), 'utf8');
const A = '<!-- LIVE-CORE:START -->', B = '<!-- LIVE-CORE:END -->';
const html = fs.readFileSync(file, 'utf8');
const i = html.indexOf(A), j = html.indexOf(B);
if (i < 0 || j < i) throw new Error('LIVE-CORE markers not found in dashboard.html');
const body = '\n<script>\n' + core.replace(/<\/script/gi, '<\\/script') + '</script>\n';
fs.writeFileSync(file, html.slice(0, i + A.length) + body + html.slice(j));
console.log('inlined live-core.js (' + core.length + ' bytes) into dashboard.html');
