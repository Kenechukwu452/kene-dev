// Theme toggle, "Save CV as PDF" and footer year.
(function () {
  var root = document.documentElement;

  // ---- Theme ----
  function currentTheme() {
    if (root.dataset.theme) return root.dataset.theme;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.querySelectorAll(".theme-toggle").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var next = currentTheme() === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem("theme", next); } catch (e) {}
    });
  });

  // ---- Print / save as PDF ----
  document.querySelectorAll(".print-cv").forEach(function (btn) {
    btn.addEventListener("click", function () { window.print(); });
  });

  // ---- Footer year ----
  document.querySelectorAll(".year").forEach(function (el) {
    el.textContent = new Date().getFullYear();
  });
})();
