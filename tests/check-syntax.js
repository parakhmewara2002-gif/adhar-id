"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const files = [
  path.join(ROOT, "sw.js"),
  ...fs.readdirSync(path.join(ROOT, "js"))
    .filter(f => f.endsWith(".js"))
    .sort()
    .map(f => path.join(ROOT, "js", f)),
  ...fs.readdirSync(path.join(ROOT, "tests"))
    .filter(f => f.endsWith(".js"))
    .sort()
    .map(f => path.join(ROOT, "tests", f))
];

for (const f of files) {
  execFileSync(process.execPath, ["--check", f], { stdio: "inherit" });
}
console.log(`SYNTAX_OK: ${files.length} files`);
