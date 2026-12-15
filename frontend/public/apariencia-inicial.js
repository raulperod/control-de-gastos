(function () {
  var preferencia = null;
  try {
    preferencia = window.localStorage.getItem("control-gastos:apariencia");
  } catch (e) {}
  var oscuro =
    preferencia === "oscuro" ||
    (preferencia !== "claro" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-esquema", oscuro ? "oscuro" : "claro");
})();
