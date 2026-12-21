// Production Backend API Configuration
// Automatically uses local Flask (:5001) during local development,
// and the deployed HTTPS backend URL in production.
(function () {
  var h = window.location && window.location.hostname ? window.location.hostname : "";
  var isLocal = (
    h === "" ||
    h === "localhost" ||
    h === "127.0.0.1" ||
    h.startsWith("192.168.") ||
    h.startsWith("10.")
  );
  if (!isLocal) {
    // Updated automatically when backend URL is provisioned
    var prodUrl = "__CROPY_PROD_API_BASE__";
    if (prodUrl && !prodUrl.startsWith("__")) {
      window.CROP_API_BASE = prodUrl;
    }
  }
})();
