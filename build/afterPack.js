// Bez płatnego certyfikatu Apple electron-builder nie podpisuje aplikacji, a niepodpisana
// aplikacja na Macach z procesorem Apple (M1/M2/M3...) zgłasza "jest uszkodzona".
// Podpis ad-hoc ("-") to naprawia: wtedy wystarczy jednorazowo zezwolić na otwarcie.
const { execFileSync } = require("child_process");
const path = require("path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;
  if (process.env.CSC_LINK || process.env.CSC_NAME) return; // prawdziwy certyfikat podpisze sam builder
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
};
