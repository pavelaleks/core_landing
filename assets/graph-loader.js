/* Loads the map, the graph data and three.js only when the reader gets close to the graph.
   URLs come from data-*-src on this script tag, so the build relinks and versions them. */
(function () {
  "use strict";
  var self = document.currentScript, stage = document.getElementById("graph3d");
  if (!self || !stage) return;
  var url = function (name) { return new URL(self.getAttribute("data-" + name + "-src"), document.baseURI).href; };
  var geo = url("geo"), graph = url("graph"), scene = url("scene");
  var started = false;

  function script(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  function emit(name) { window.dispatchEvent(new Event(name)); }

  function start() {
    if (started) return;
    started = true;
    Promise.all([script(geo), script(graph)])
      .then(function () { emit("core:graph-data"); return import(scene); })
      // Without the 3D scene the page falls back to the flat map, as it does without WebGL.
      .catch(function (e) { console.warn("3D graph unavailable", e); document.documentElement.classList.add("no-webgl"); })
      .then(function () { emit("core:graph-ready"); });
  }

  function watch() {
    if (!("IntersectionObserver" in window)) { start(); return; }
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); start(); }
    }, { rootMargin: "300px 0px" });
    io.observe(stage);
  }
  if (document.readyState === "complete") watch(); else window.addEventListener("load", watch);
})();
