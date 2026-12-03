/** @type {import("tailwindcss").Config} */
const v = (name) => Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((s) => [s, `rgb(var(--${name}-${s}) / <alpha-value>)`]));

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        neu: { bg: "var(--surface)", light: "#ffffff", dark: "var(--line)", card: "var(--surface-2)" },
        brand: v("brand"),
        // (older classes written as blue or indigo are the app's own blue, not another shade of it)
        blue: v("brand"),
        indigo: v("brand"),
        // the neutral scale follows the theme (it is redefined for dark), so older grey classes stay readable
        slate: v("slate"),
        accent: { 50: "#f5f0ff", 100: "#ede5ff", 200: "#d8c9ff", 300: "#bea3ff", 400: "#a172ff", 500: "#7a5af8", 600: "#6a46ea", 700: "#5b36d4", 800: "#4a2bb0", 900: "#3c238c", 950: "#25145c" },
      },
      fontFamily: {
        sans:  ["Manrope", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        serif: ["Manrope", "ui-sans-serif", "system-ui", "sans-serif"],
        mono:  ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      borderRadius: { xs: "6px", sm: "8px", md: "10px", lg: "12px", xl: "14px", "2xl": "18px", "3xl": "22px" },
      boxShadow: { neu: "var(--shadow-1)", "neu-sm": "var(--shadow-1)", "neu-lg": "var(--shadow-2)", "neu-xl": "var(--shadow-2)", "neu-inset": "none", "neu-inset-sm": "none", "brand-glow": "0 8px 22px -8px rgba(51,102,255,.6)", "brand-glow-sm": "0 4px 12px -4px rgba(51,102,255,.5)", "hover-lift": "var(--shadow-2)", input: "none" },
      keyframes: {
        fadeIn:  { "0%": { opacity: "0", transform: "translateY(4px)" }, "100%": { opacity: "1", transform: "translateY(0)" } },
        popIn:   { "0%": { opacity: "0", transform: "scale(0.97)" }, "100%": { opacity: "1", transform: "scale(1)" } },
        shimmer: { "0%": { backgroundPosition: "-200% 0" }, "100%": { backgroundPosition: "200% 0" } },
      },
      animation: { "fade-in": "fadeIn 0.2s ease-out", "pop-in": "popIn 0.16s ease-out", shimmer: "shimmer 1.8s linear infinite" },
    },
  },
  plugins: [],
};
