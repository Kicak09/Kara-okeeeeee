// Most między ekranem TV a oknem Electrona: pełny ekran bez kliknięcia w okno
// (np. na polecenie z Reżyserki na telefonie).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("salaApp", {
  toggleFullscreen: () => ipcRenderer.invoke("sala:toggle-fullscreen"),
  isFullscreen: () => ipcRenderer.invoke("sala:is-fullscreen"),
  onFullscreenChange: (cb) => ipcRenderer.on("sala:fullscreen-changed", (_e, value) => cb(Boolean(value)))
});
