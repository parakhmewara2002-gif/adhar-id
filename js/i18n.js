(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahI18n = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const LS_LANG_KEY = "aadhaarPrint.lang";

  const DICT = {
    en: {
      navHome: "Home",
      navAadhaar: "Aadhaar cards",
      navNormal: "Normal print",
      navPdf: "PDF Editor",
      navScanner: "Scanner",
      navPrint: "Print Mgr",
      navProjects: "Projects",
      navTools: "Studio Hub",
      offlinePill: "Offline",
      heroTitle: "Aadhaar Print Pro Studio",
      heroSub: "Precision ID card perspective cropping, A4 photo layout printing, local vector PDF editing, QR/Barcodes, Templates & Batch Studio — zero uploads, zero cloud.",
      btnImportAadhaar: "Import Aadhaar Photos",
      btnImportPhoto: "Import Print Photos",
      btnOpenTools: "Open Studio Hub",
      btnSelectPhotos: "Select photos",
      btnUndo: "Undo",
      btnRedo: "Redo",
      btnPdfSave: "PDF Save",
      btnPrint: "Print",
      btnReset: "Reset",
      secPrintCheck: "Print & Check",
      secPagesSize: "Pages & Size",
      secCardTools: "Selected Card",
      secTextStamps: "Text & Stamps",
      privacyTitle: "Privacy, Storage & Security",
      privacyDesc: "All image cropping, Aadhaar alignment, PDF editing, scanning, QR generation, and batch tools run 100% locally in your browser. Zero uploads, zero telemetry, SVG uploads sanitized/blocked.",
      btnClose: "Close",
      btnCancel: "Cancel",
      btnDone: "Done",
      passAll: "Full Print (Pass 1)",
      passTextOnly: "Text-Only Reprint (2nd Pass)",
      passHint: "2nd Pass active: Cards shown dimmed as alignment guides; Print & PDF output ONLY text overlays.",
      toolsHubTitle: "All-in-One Studio Suite",
      toolsHubSub: "QR & Barcodes · Template & ID Designer · Smart Batch & Quality Lab · Document Library · Signature & Watermark · Backup & Cost Calculator"
    },
    hi: {
      navHome: "होम",
      navAadhaar: "आधार कार्ड",
      navNormal: "फोटो प्रिंट",
      navPdf: "पीडीएफ एडिटर",
      navScanner: "स्कैनर",
      navPrint: "प्रिंट मैनेजर",
      navProjects: "प्रोजेक्ट्स",
      navTools: "स्टूडियो हब",
      offlinePill: "ऑफ़लाइन",
      heroTitle: "आधार प्रिंट प्रो स्टूडियो",
      heroSub: "सटीक आईडी कार्ड क्रॉपिंग, A4 फोटो लेआउट, ऑफ़लाइन पीडीएफ एडिटर, QR/बारकोड, टेम्पलेट्स और बैच स्टूडियो — बिना इंटरनेट अपलोड के।",
      btnImportAadhaar: "आधार फोटो चुनें",
      btnImportPhoto: "प्रिंट फोटो चुनें",
      btnOpenTools: "स्टूडियो हब खोलें",
      btnSelectPhotos: "फोटो चुनें",
      btnUndo: "वापस (Undo)",
      btnRedo: "आगे (Redo)",
      btnPdfSave: "पीडीएफ सेव",
      btnPrint: "प्रिंट",
      btnReset: "रीसेट",
      secPrintCheck: "प्रिंट और जांच",
      secPagesSize: "पेज और साइज",
      secCardTools: "कार्ड टूल्स",
      secTextStamps: "टेक्स्ट और स्टाम्प",
      privacyTitle: "प्राइवेसी, स्टोरेज और सुरक्षा",
      privacyDesc: "सभी क्रॉपिंग, पीडीएफ एडिटिंग, स्कैनिंग और QR कोड आपके डिवाइस पर ही प्रोसेस होते हैं। कोई डेटा बाहर नहीं भेजा जाता।",
      btnClose: "बंद करें",
      btnCancel: "रद्द करें",
      btnDone: "पूरा हुआ",
      passAll: "पूरा प्रिंट (Pass 1)",
      passTextOnly: "सिर्फ़ टेक्स्ट रीप्रिंट (2nd Pass)",
      passHint: "दूसरा पास सक्रिय: कार्ड केवल अलाइनमेंट गाइड हैं; प्रिंट और PDF में सिर्फ़ टेक्स्ट छपेगा।",
      toolsHubTitle: "ऑल-इन-वन स्टूडियो टूल्स",
      toolsHubSub: "QR और बारकोड · टेम्पलेट और ID डिज़ाइनर · बैच और क्वालिटी लैब · डॉक्यूमेंट मैनेजर · सिग्नेचर/वॉटरमार्क · बैकअप और खर्च कैलकुलेटर"
    }
  };

  function getSavedLang(storage) {
    try {
      const st = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      const v = st ? st.getItem(LS_LANG_KEY) : "en";
      return v === "hi" ? "hi" : "en";
    } catch (e) {
      return "en";
    }
  }

  function saveLang(lang, storage) {
    const clean = lang === "hi" ? "hi" : "en";
    try {
      const st = storage || (typeof localStorage !== "undefined" ? localStorage : null);
      if (st) st.setItem(LS_LANG_KEY, clean);
    } catch (e) {}
    return clean;
  }

  function t(lang, key, fallback) {
    const l = lang === "hi" ? "hi" : "en";
    return (DICT[l] && DICT[l][key]) || (DICT.en && DICT.en[key]) || fallback || key;
  }

  return {
    DICT,
    getSavedLang,
    saveLang,
    t
  };
});
