// Headless-Edge check of dashboard.html as published: PIL page, #venues, #forks and #methodology (see ../../shared/edge-check.js).
// Usage: node check-page.js [file=dashboard.html] [--footer=<out.txt>]   (exit 1 if anything is wrong)
const { execFileSync } = require("child_process");
const path = require("path");
const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith("--")) || "dashboard.html";
try {
  process.stdout.write(execFileSync(process.execPath, [path.join(__dirname, "..", "..", "shared", "edge-check.js"), file, "--hash=#venues", "--hash=#strategies", "--hash=#forks", "--hash=#methodology", ...argv.filter((a) => a.startsWith("--"))], { encoding: "utf8" }));
} catch (e) {
  process.stdout.write(String(e.stdout || ""));
  process.exit(1);
}
