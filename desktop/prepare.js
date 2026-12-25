// Gets the desktop app ready to run or package:
//  - builds the web app (../dist) and copies it to www-tv/
//  - takes the window shell (main.js, preload.js, engine.js, ota.js, mac-update.js, fetch-engine.cjs, adhoc-sign.cjs) from Nimbus (../nimbus/desktop,
//    the git submodule), so both apps share one desktop shell; package.json says "nimbusFlavor": "tv"
//  - keeps the version in step with ../package.json
// NIMBUS_REBUILD=0 skips the web build when ../dist already exists.
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const root = path.join(__dirname, "..");
const shell = path.join(root, "nimbus", "desktop");
if (!fs.existsSync(path.join(shell, "main.js"))) {
  console.error("nimbus/ submodule missing: run  git submodule update --init");
  process.exit(1);
}
const version = require(path.join(root, "package.json")).version;
const dist = path.join(root, "dist");
if (!fs.existsSync(path.join(dist, "index.html")) || process.env.NIMBUS_REBUILD !== "0") {
  execSync("npm run build", { cwd: root, stdio: "inherit" });
}
const www = path.join(__dirname, "www-tv");
fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(dist, www, { recursive: true });
for (const f of ["main.js", "preload.js", "engine.js", "ota.js", "mac-update.js", "fetch-engine.cjs", "adhoc-sign.cjs"]) fs.copyFileSync(path.join(shell, f), path.join(__dirname, f));
const pkgPath = path.join(__dirname, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
if (pkg.version !== version) {
  pkg.version = version;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
}
fs.mkdirSync(path.join(__dirname, "build"), { recursive: true });
fs.copyFileSync(path.join(root, "public", "icon-512.png"), path.join(__dirname, "build", "icon.png"));
console.log(`Prepared Nimbus TV ${version} desktop files`);
