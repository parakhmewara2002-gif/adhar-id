# Third-Party Offline OCR Licenses & Bundled Asset Inventory

All offline OCR components below are bundled locally inside `js/vendor/ocr/` and run completely on-device with zero remote CDN fetches or document uploads.

| Component | Package / Version | File Path | Size | License | SHA-256 |
|---|---|---|---|---|---|
| Tesseract.js Client | `tesseract.js@7.0.0` | `js/vendor/ocr/tesseract.min.js` | 61.5 KB | Apache-2.0 | `000c27d9cd0def655f77b36c72a389c0ab13793aa31cb4d7aab56d09c0afbc7e` |
| Tesseract.js Browser Worker | `tesseract.js@7.0.0` | `js/vendor/ocr/worker.min.js` | 108.7 KB | Apache-2.0 | `576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d` |
| Tesseract WASM Core (LSTM) | `tesseract.js-core@6.1.2` | `js/vendor/ocr/tesseract-core-lstm.wasm.js` | 3.7 MB | Apache-2.0 | `eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680` |
| English LSTM Model (`4.0.0_best_int`) | `@tesseract.js-data/eng@1.0.0` | `js/vendor/ocr/tessdata/eng.traineddata.gz` | 2.8 MB | MIT / Apache-2.0 | `45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91` |
| Hindi (Devanagari) LSTM Model (`4.0.0_best_int`) | `@tesseract.js-data/hin@1.0.0` | `js/vendor/ocr/tessdata/hin.traineddata.gz` | 1.3 MB | MIT / Apache-2.0 | `f3b6a0d320df38d886178cdd727b90dbf9df3db053adb32bd9cf73f0463cda07` |

Total bundled offline OCR footprint (excluding license docs): **~8.1 MB**.
Full license texts are stored in `tesseract.js-LICENSE.md`, `tesseract.js-core-LICENSE.txt`, `tesseract.min.js.LICENSE.txt`, and `worker.min.js.LICENSE.txt`.

## Model Copyright & Attribution Notices
- Tesseract OCR & `tessdata_best` / `tessdata_fast` traineddata models: Copyright 2016-2024 Google Inc. / Tesseract OCR Contributors, licensed under the Apache License, Version 2.0.
- `@tesseract.js-data/eng` and `@tesseract.js-data/hin` packaged traineddata bundles: MIT License (Balearica / jeromewu / naptha/tessdata).
- `tesseract.js` and `tesseract.js-core`: Licensed under the Apache License, Version 2.0.
