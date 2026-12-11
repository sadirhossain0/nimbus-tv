/*
 * The LG TV side of Nimbus TV's local web server (see server.js). The launcher page calls "start";
 * the server then keeps running while the app is in use and stops itself after a quiet spell.
 * ES5 only (webOS 1-4 run Node.js 0.10 / 0.12).
 */
var Service = require("webos-service");
var path = require("path");
var pkg = require("./package.json");
var server = require("./server.js");

var service = new Service(pkg.name);
var running = null; // the http server, once listening
var keepAlive = null; // stops webos-service ending this service after 5 idle seconds
var lastHit = Date.now();
var IDLE_MS = 15 * 60 * 1000; // the app pings every minute while it's open

function stop() {
  if (running) {
    try {
      running.close();
    } catch (e) {}
    running = null;
  }
  if (keepAlive) {
    service.activityManager.complete(keepAlive, function () {});
    keepAlive = null;
  }
}

setInterval(function () {
  if (running && Date.now() - lastHit > IDLE_MS) stop();
}, 60 * 1000);

service.register("start", function (message) {
  lastHit = Date.now();
  if (running) return message.respond({ returnValue: true, port: server.PORT, already: true });
  server.start(path.join(__dirname, "www"), function () { lastHit = Date.now(); }, function (err, s) {
    if (err) {
      return message.respond({
        returnValue: false,
        errorCode: err.code === "EADDRINUSE" ? 2 : 1,
        errorText: err.code === "EADDRINUSE"
          ? "Port " + server.PORT + " is in use by another app on this TV."
          : "Couldn't start: " + (err.message || err)
      });
    }
    running = s;
    if (!keepAlive) {
      service.activityManager.create("keepAlive", function (activity) {
        keepAlive = activity;
      });
    }
    message.respond({ returnValue: true, port: server.PORT });
  });
});
