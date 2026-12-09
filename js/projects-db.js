(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AdahProjects = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const React = root.React;
  const h = React ? React.createElement : null;
  const { useState, useEffect, useRef } = React || {};
  const St = root.AdahState || {};
  const I = St.I || {};

  const DB_NAME = "aadhaar_studio_v2";
  const DB_VER = 1;
  const STORE_PROJECTS = "projects";
  const STORE_AUTOSAVE = "autosave";
  const FALLBACK_KEY = "aadhaarPrint.projectsFallback";
  const AUTOSAVE_FALLBACK_KEY = "aadhaarPrint.autosaveFallback";

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("no_idb"));
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_AUTOSAVE)) {
          db.createObjectStore(STORE_AUTOSAVE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("idb_open_error"));
    });
  }

  async function idbOp(storeName, mode, fn, fallbackFn) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        if (req) {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        } else {
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        }
      });
    } catch (e) {
      return fallbackFn ? fallbackFn() : null;
    }
  }

  function readFallbackProjects() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(FALLBACK_KEY) : null;
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function writeFallbackProjects(arr) {
    try {
      localStorage.setItem(FALLBACK_KEY, JSON.stringify(arr));
    } catch (e) {
      throw new Error("Project save nahi hua: browser storage full ya band hai.");
    }
  }

  async function listProjects() {
    const res = await idbOp(STORE_PROJECTS, "readonly", s => s.getAll(), readFallbackProjects);
    return (res || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  async function saveProject(proj) {
    const entry = {
      id: proj.id || ("prj_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6)),
      name: String(proj.name || "Untitled Studio Preset").slice(0, 64),
      mode: proj.mode || "aadhaar",
      updatedAt: Date.now(),
      summary: String(proj.summary || ""),
      settings: proj.settings || {}
    };
    await idbOp(STORE_PROJECTS, "readwrite", s => s.put(entry), () => {
      const all = readFallbackProjects().filter(x => x.id !== entry.id);
      all.unshift(entry);
      writeFallbackProjects(all.slice(0, 40));
    });
    return entry;
  }

  async function deleteProject(id) {
    await idbOp(STORE_PROJECTS, "readwrite", s => s.delete(id), () => {
      writeFallbackProjects(readFallbackProjects().filter(x => x.id !== id));
    });
  }

  async function renameProject(id, newName) {
    const all = await listProjects();
    const target = all.find(p => p.id === id);
    if (!target) return null;
    return saveProject({ ...target, name: String(newName || target.name).slice(0, 64) });
  }

  async function duplicateProject(id) {
    const all = await listProjects();
    const target = all.find(p => p.id === id);
    if (!target) return null;
    return saveProject({
      ...target,
      id: undefined,
      name: (target.name + " (Copy)").slice(0, 64)
    });
  }

  async function saveAutosave(payload) {
    const entry = { id: "latest", updatedAt: Date.now(), payload };
    return idbOp(STORE_AUTOSAVE, "readwrite", s => s.put(entry), () => {
      try { if (typeof localStorage !== "undefined") localStorage.setItem(AUTOSAVE_FALLBACK_KEY, JSON.stringify(entry)); } catch (e) {}
    });
  }

  async function loadAutosave() {
    return idbOp(STORE_AUTOSAVE, "readonly", s => s.get("latest"), () => {
      try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(AUTOSAVE_FALLBACK_KEY) : null;
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    });
  }

  async function clearAutosave() {
    return idbOp(STORE_AUTOSAVE, "readwrite", s => s.delete("latest"), () => {
      try { if (typeof localStorage !== "undefined") localStorage.removeItem(AUTOSAVE_FALLBACK_KEY); } catch (e) {}
    });
  }

  async function getStorageEstimate() {
    try {
      if (root.navigator && root.navigator.storage && root.navigator.storage.estimate) {
        const est = await root.navigator.storage.estimate();
        return { usage: est.usage || 0, quota: est.quota || 0 };
      }
    } catch (e) {}
    return { usage: 0, quota: 0 };
  }

  async function hashPinSha256(pin) {
    const raw = String(pin || "");
    if (root.crypto && root.crypto.subtle && typeof TextEncoder !== "undefined") {
      const buf = new TextEncoder().encode("adah_pin_salt_v2:" + raw);
      const digest = await root.crypto.subtle.digest("SHA-256", buf);
      return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
    }
    let h1 = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      h1 ^= raw.charCodeAt(i);
      h1 = Math.imul(h1, 16777619);
    }
    return "fnv_" + (h1 >>> 0).toString(16);
  }

  function ProjectsStudio({ currentSnapshot, onApplySettings, onClearSessionData }) {
    const [projects, setProjects] = useState([]);
    const [nameInput, setNameInput] = useState("");
    const [storageInfo, setStorageInfo] = useState({ usage: 0, quota: 0 });
    const [msg, setMsg] = useState("");
    const importInp = useRef(null);

    const refresh = async () => {
      const [list, est] = await Promise.all([listProjects(), getStorageEstimate()]);
      setProjects(list);
      setStorageInfo(est);
    };

    useEffect(() => { refresh(); }, []);

    const handleSaveCurrent = async () => {
      const nm = nameInput.trim() || ("Studio Config " + new Date().toLocaleTimeString());
      await saveProject({
        name: nm,
        mode: currentSnapshot.tab || "aadhaar",
        summary: currentSnapshot.summary || "Layout, spacing, texts & photo studio configuration",
        settings: currentSnapshot.settings || {}
      });
      setNameInput("");
      setMsg("Project preset saved to IndexedDB (sensitive images excluded for privacy).");
      refresh();
    };

    const handleExportJson = () => {
      const payload = {
        app: "AadhaarPrintProStudioV2",
        exportedAt: new Date().toISOString(),
        settings: currentSnapshot.settings || {},
        projects
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "studio-settings-backup-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setMsg("Settings backup exported as JSON.");
    };

    const handleImportJson = async file => {
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        setMsg("Settings JSON file exceeds 2 MB limit.");
        return;
      }
      try {
        const rawParsed = JSON.parse(await file.text());
        const parsed = St.sanitizeJsonValue ? St.sanitizeJsonValue(rawParsed) : rawParsed;
        if (!parsed || parsed.app !== "AadhaarPrintProStudioV2" || typeof parsed.settings !== "object" || Array.isArray(parsed.settings)) {
          setMsg("Invalid studio settings JSON schema.");
          return;
        }
        if (typeof onApplySettings === "function") onApplySettings(parsed.settings);
        if (Array.isArray(parsed.projects)) {
          for (const pr of parsed.projects.slice(0, 20)) {
            if (!pr || typeof pr !== "object") continue;
            await saveProject({
              id: typeof pr.id === "string" ? pr.id.slice(0, 48) : undefined,
              name: typeof pr.name === "string" ? pr.name.slice(0, 80) : "Imported Project",
              mode: typeof pr.mode === "string" ? pr.mode.slice(0, 24) : "aadhaar",
              summary: typeof pr.summary === "string" ? pr.summary.slice(0, 140) : "",
              settings: (pr.settings && typeof pr.settings === "object" && !Array.isArray(pr.settings)) ? pr.settings : {}
            });
          }
          await refresh();
        }
        setMsg("Settings backup imported and applied ✓");
      } catch (e) {
        setMsg("Failed to parse JSON settings file.");
      }
    };

    const fmtBytes = n => n < 1024 ? (n + " B") : n < 1048576 ? ((n / 1024).toFixed(1) + " KB") : ((n / 1048576).toFixed(2) + " MB");

    return h("div", { className: "studio-shell" },
      h("input", { type: "file", accept: "application/json,.json", hidden: true, ref: importInp, onChange: e => { handleImportJson(e.target.files[0]); e.target.value = ""; } }),
      h("div", { className: "bar" },
        h("div", { className: "bar-title" },
          h("h1", null, "Workspace Projects & Backup"),
          h("small", null, "IndexedDB Local Storage · Settings Export/Import · Session Hygiene")
        ),
        h("div", { className: "btns" },
          h("button", { onClick: handleExportJson }, I.save || null, "Export JSON"),
          h("button", { onClick: () => importInp.current && importInp.current.click() }, I.folder || null, "Import JSON"),
          typeof onClearSessionData === "function" && h("button", {
            className: "danger",
            onClick: () => {
              if (root.confirm("Clear active session photos, undo history & temporary autosave?")) onClearSessionData();
            }
          }, I.trash || null, "Wipe Session")
        )
      ),

      msg && h("div", { className: "busy-bar", role: "status" }, msg),

      h("div", { className: "studio-panel" },
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" } },
          h("input", {
            type: "text",
            value: nameInput,
            placeholder: "Save current studio setup as preset (e.g. PVC Aadhaar 8-Up)",
            style: { flex: 1, minWidth: 220 },
            onChange: e => setNameInput(e.target.value)
          }),
          h("button", { className: "p", onClick: handleSaveCurrent }, I.save || null, "Save Project Preset")
        ),
        h("div", { className: "note" },
          "Browser Storage Used: ", h("strong", null, fmtBytes(storageInfo.usage)),
          storageInfo.quota ? (" / " + fmtBytes(storageInfo.quota)) : "",
          " · Privacy Rule: Raw ID card images stay in volatile session memory only unless printed/exported by you."
        )
      ),

      projects.length === 0 ? h("div", { className: "onboard" },
        h("h2", null, "No Saved Project Presets Yet"),
        h("p", { className: "note", style: { margin: 0 } }, "Save frequently used card sizes, spacing, stamps, and photo print layouts locally in IndexedDB for 1-click recall.")
      ) : h("div", { className: "projects-list" },
        projects.map(p => h("div", { key: p.id, className: "project-card" },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 } },
            h("strong", null, p.name),
            h("span", { className: "studio-badge" }, p.mode)
          ),
          h("span", { className: "note" }, p.summary || "Saved workspace configuration"),
          h("span", { className: "note" }, "Updated: " + new Date(p.updatedAt || Date.now()).toLocaleString()),
          h("div", { className: "btns" },
            h("button", { className: "sm p", onClick: () => { if (onApplySettings) onApplySettings(p.settings); setMsg("Loaded project '" + p.name + "' ✓"); } }, "Load"),
            h("button", { className: "sm", onClick: async () => {
              const next = root.prompt("Rename project preset:", p.name);
              if (next && next.trim()) { await renameProject(p.id, next.trim()); refresh(); }
            } }, "Rename"),
            h("button", { className: "sm", onClick: async () => { await duplicateProject(p.id); refresh(); } }, I.dup || "Copy"),
            h("button", { className: "sm danger", onClick: async () => {
              if (root.confirm("Delete preset '" + p.name + "'?")) { await deleteProject(p.id); refresh(); }
            } }, I.trash || "Del")
          )
        ))
      )
    );
  }

  return {
    listProjects,
    saveProject,
    deleteProject,
    renameProject,
    duplicateProject,
    saveAutosave,
    loadAutosave,
    clearAutosave,
    getStorageEstimate,
    hashPinSha256,
    ProjectsStudio
  };
});
