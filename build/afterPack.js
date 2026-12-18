const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName === "darwin") return signMacAdHoc(context);
  if (context.electronPlatformName === "win32" && process.env.SALA_EDIT_EXE_WITH_JS === "1") {
    return editWindowsExe(context);
  }
};

// Bez płatnego certyfikatu Apple electron-builder nie podpisuje aplikacji, a niepodpisana
// aplikacja na Macach z procesorem Apple (M1/M2/M3...) zgłasza "jest uszkodzona".
// Podpis ad-hoc ("-") to naprawia: wtedy wystarczy jednorazowo zezwolić na otwarcie.
function signMacAdHoc(context) {
  if (process.env.CSC_LINK || process.env.CSC_NAME) return; // prawdziwy certyfikat podpisze sam builder
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
}

// Tylko przy budowaniu instalatora Windows poza Windowsem (scripts/build-win-local.js):
// ikona i opis pliku .exe ustawiane w czystym JS zamiast przez rcedit uruchamiany w Wine.
async function editWindowsExe(context) {
  const ResEdit = require("resedit");
  const info = context.packager.appInfo;
  const exePath = path.join(context.appOutDir, `${info.productFilename}.exe`);
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  const iconPath = await context.packager.getIconPath();
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
  const group = res.entries.find((e) => e.type === 14);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    group ? group.id : 1,
    group ? group.lang : 1033,
    iconFile.icons.map((i) => i.data)
  );

  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  const lang = vi.getAllLanguagesForStringValues()[0] || { lang: 1033, codepage: 1200 };
  const [major, minor, patch] = info.version.split(".").map((n) => parseInt(n, 10) || 0);
  vi.setFileVersion(major, minor, patch, 0, lang.lang);
  vi.setProductVersion(major, minor, patch, 0, lang.lang);
  vi.setStringValues(lang, {
    FileDescription: info.description || info.productName,
    ProductName: info.productName,
    CompanyName: info.companyName || info.productName,
    LegalCopyright: info.copyright,
    InternalName: info.productName,
    OriginalFilename: "",
    FileVersion: info.version,
    ProductVersion: info.version
  });
  vi.removeStringValue(lang, "SquirrelAwareVersion");
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
}
