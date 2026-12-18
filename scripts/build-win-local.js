// Buduje instalator Windows (.exe) na Linuksie lub macOS bez Wine.
// Na Windowsie i w GitHub Actions używaj zwykłego: npm run build:win
//
// electron-builder potrzebuje Wine do dwóch rzeczy; obie zastępujemy czystym JS:
//  1) ikona i opis pliku .exe  -> build/afterPack.js (biblioteka resedit),
//  2) wyjęcie deinstalatora z instalatora -> wbudowany czytnik electron-buildera,
//     którego normalnie używa tylko na macOS.
const macosVersion = require("app-builder-lib/out/util/macosVersion");
macosVersion.isMacOsCatalina = () => true;

const { build, Platform, Arch } = require("electron-builder");

process.env.SALA_EDIT_EXE_WITH_JS = "1";

build({
  targets: Platform.WINDOWS.createTarget("nsis", Arch.x64),
  publish: "never",
  config: {
    ...require("../package.json").build,
    win: { ...require("../package.json").build.win, signAndEditExecutable: false }
  }
}).then(
  (files) => console.log("\nGotowe:\n" + files.map((f) => "  " + f).join("\n")),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
