/** Tailwind kompilowany lokalnie (zamiast cdn.tailwindcss.com), żeby TV działał bez internetu. */
module.exports = {
  content: ["./public/**/*.html"],
  theme: {
    extend: {
      // Strony używają też stopni spoza domyślnej skali Tailwinda (np. bg-[#0A090C]/92).
      opacity: { 48: "0.48", 72: "0.72", 88: "0.88", 92: "0.92", 94: "0.94" }
    }
  },
  plugins: []
};
