const { app, BrowserWindow, Menu, shell, powerSaveBlocker, dialog, ipcMain } = require("electron");
const path = require("path");
const { startServer } = require("./server");

let mainWindow = null;
let httpServer = null;
let serverPort = null;
let sleepBlockerId = null;

// Druga kopia aplikacji uruchomiłaby drugi serwer na innym porcie, a kody QR
// wskazywałyby wtedy różne adresy. Zamiast tego pokazujemy już otwarte okno.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  // Muzyka w poczekalni i dźwięki (werble, fanfary) mają grać bez klikania w okno.
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

  app.whenReady().then(boot);
}

async function boot() {
  try {
    const { server, port } = await startServer({
      port: 8080,
      publicDir: path.join(__dirname, "public"),
      dataDir: app.getPath("userData")
    });
    httpServer = server;
    serverPort = port;
  } catch (err) {
    dialog.showErrorBox(
      "Sala Projekcyjna 35mm",
      "Nie udało się uruchomić serwera Wi-Fi (porty 8080–8090 są zajęte).\n\n" + (err && err.message ? err.message : String(err))
    );
    app.quit();
    return;
  }

  // Ekran TV nie może zgasnąć ani się wygasić w trakcie wieczoru.
  sleepBlockerId = powerSaveBlocker.start("prevent-display-sleep");

  buildMenu();
  createWindow();

  app.on("activate", () => {
    if (!mainWindow) createWindow();
  });
}

function buildMenu() {
  const template = [
    {
      label: "Sala 35mm",
      submenu: [
        { role: "togglefullscreen", label: "Pełny ekran" },
        { role: "reload", label: "Odśwież" },
        { type: "separator" },
        {
          label: "Otwórz Reżyserkę w przeglądarce",
          click: () => shell.openExternal(`http://127.0.0.1:${serverPort}/host`)
        },
        { type: "separator" },
        { role: "toggleDevTools", label: "Narzędzia deweloperskie" },
        { role: "quit", label: "Zakończ" }
      ]
    },
    {
      // Bez tego menu skróty Cmd+C / Cmd+V nie działają w polach tekstowych na macOS.
      label: "Edycja",
      submenu: [
        { role: "undo", label: "Cofnij" },
        { role: "redo", label: "Ponów" },
        { type: "separator" },
        { role: "cut", label: "Wytnij" },
        { role: "copy", label: "Kopiuj" },
        { role: "paste", label: "Wklej" },
        { role: "selectAll", label: "Zaznacz wszystko" }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#0A090C",
    title: "Sala Projekcyjna 35mm — Video Karaoke",
    icon: path.join(__dirname, "public", "icon-512.png"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
      backgroundThrottling: false
    }
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());

  const notifyFullscreen = () => {
    if (mainWindow) mainWindow.webContents.send("sala:fullscreen-changed", mainWindow.isFullScreen());
  };
  mainWindow.on("enter-full-screen", notifyFullscreen);
  mainWindow.on("leave-full-screen", notifyFullscreen);

  // Linki prowadzące poza aplikację otwieramy w zwykłej przeglądarce.
  const isAppUrl = (url) => url.startsWith(`http://127.0.0.1:${serverPort}/`);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url) && /^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.loadURL(`http://127.0.0.1:${serverPort}/tv`);

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

ipcMain.handle("sala:toggle-fullscreen", () => {
  if (!mainWindow) return false;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
  return mainWindow.isFullScreen();
});
ipcMain.handle("sala:is-fullscreen", () => Boolean(mainWindow && mainWindow.isFullScreen()));

function shutdown() {
  if (sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId)) {
    powerSaveBlocker.stop(sleepBlockerId);
  }
  sleepBlockerId = null;
  if (httpServer) {
    try { httpServer.close(); } catch (_) {}
    httpServer = null;
  }
}

app.on("window-all-closed", () => {
  shutdown();
  app.quit();
});

app.on("before-quit", shutdown);
