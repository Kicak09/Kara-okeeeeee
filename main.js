const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("path");
const { startServer } = require("./server");

let mainWindow = null;
let httpServer = null;

async function createWindow() {
  const { server, port } = await startServer({
    port: 8080,
    publicDir: path.join(__dirname, "public"),
    dataDir: app.getPath("userData")
  });
  httpServer = server;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#0A090C",
    title: "Sala Projekcyjna 35mm — Video Karaoke",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Minimalne menu aplikacji (z szybkim skrótem Pełny Ekran / DevTools)
  const template = [
    {
      label: "Sala 35mm",
      submenu: [
        { role: "togglefullscreen", label: "Pełny ekran" },
        { role: "reload", label: "Odśwież" },
        { type: "separator" },
        {
          label: "Otwórz Reżyserkę w przeglądarce",
          click: () => shell.openExternal(`http://127.0.0.1:${port}/host`)
        },
        { type: "separator" },
        { role: "toggleDevTools", label: "Narzędzia deweloperskie" },
        { role: "quit", label: "Zakończ" }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));

  mainWindow.loadURL(`http://127.0.0.1:${port}/tv`);

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (httpServer) {
    try { httpServer.close(); } catch (_) {}
  }
  app.quit();
});

app.on("before-quit", () => {
  if (httpServer) {
    try { httpServer.close(); } catch (_) {}
  }
});
