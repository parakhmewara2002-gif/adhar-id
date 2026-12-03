# Project Notes
- Run the offline verification suite with `for f in sw.js js/*.js tests/run-tests.js; do node --check "$f" || exit 1; done && node /workspace/tests/run-tests.js`.
- PDF Editor modules (`js/vendor/pdf-lib.min.js`, `js/vendor/pdf.min.js`, `js/vendor/pdf.worker.min.js`, `js/pdf-*.js`) are lazy-loaded on demand by `js/pdf-loader.js` when opening the PDF Editor tab and pre-cached in `sw.js`.
