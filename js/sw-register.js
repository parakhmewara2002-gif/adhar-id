(function () {
  "use strict";
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").then(function (reg) {
      reg.addEventListener("updatefound", function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", function () {
          if (nw.state === "installed" && navigator.serviceWorker.controller) {
            window.dispatchEvent(new CustomEvent("adah-sw-update"));
          }
        });
      });
    }).catch(function () {});

    // Finish saving all files for offline use; retried on every launch and when the net returns
    var fill = function () {
      navigator.serviceWorker.ready.then(function (reg) {
        if (reg.active) reg.active.postMessage({ type: "CACHE_ALL" });
      });
    };
    fill();
    window.addEventListener("online", fill);
  }
})();
