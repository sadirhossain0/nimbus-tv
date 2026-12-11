/*
 * Nimbus TV on LG TVs: a tiny web server that serves the app from inside the package.
 *
 * The app streams video through a service worker, and service workers don't run on file:// pages,
 * so the app is served from http://127.0.0.1:PORT instead (loopback counts as a secure origin).
 * Written for the oldest Node.js on LG TVs (0.10 on webOS 1-2): ES5 only, core modules only.
 */
var http = require("http");
var fs = require("fs");
var path = require("path");

// Fixed on purpose: the port is part of the page's origin, and the origin is where the app keeps the
// Telegram login and the library. A different port would look like a fresh install. Never change it.
var PORT = 47917;
var HOST = "127.0.0.1";

var TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json"
};

/**
 * Start serving `root`. Calls back once: (null, server) when listening, or (error) when it can't
 * (e.g. the port is taken by something else). `onRequest` is told about every request (idle timer).
 */
function start(root, onRequest, cb) {
  root = path.resolve(root);
  var done = false;
  var server = http.createServer(function (req, res) {
    if (onRequest) onRequest();
    var url = (req.url || "/").split("?")[0].split("#")[0];
    if (url === "/__alive") {
      // The launcher page (a file:// page) asks this from another origin, so it must be allowed to read it.
      res.writeHead(204, { "Cache-Control": "no-store", "X-Nimbus-TV": "1", "Access-Control-Allow-Origin": "*" });
      return res.end();
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      return res.end();
    }
    var rel;
    try {
      rel = decodeURIComponent(url);
    } catch (e) {
      res.writeHead(400);
      return res.end();
    }
    if (rel.charAt(rel.length - 1) === "/") rel += "index.html";
    var file = path.resolve(root, "." + rel);
    // Only files inside the app folder.
    if (file !== root && file.indexOf(root + path.sep) !== 0) {
      res.writeHead(403);
      return res.end();
    }
    fs.stat(file, function (err, st) {
      if (err || !st.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        return res.end("Not found");
      }
      var type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
      // Files under assets/ have the build's hash in their name and never change; everything else
      // (index.html, sw.js, precache.json) must be fetched fresh so a new package shows up at once.
      var hashed = rel.indexOf("/assets/") === 0;
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": st.size,
        "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
        "X-Content-Type-Options": "nosniff"
      });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).pipe(res);
    });
  });
  server.on("error", function (err) {
    if (done) return;
    done = true;
    cb(err);
  });
  server.listen(PORT, HOST, function () {
    if (done) return;
    done = true;
    cb(null, server);
  });
  return server;
}

module.exports = { start: start, PORT: PORT, HOST: HOST };
