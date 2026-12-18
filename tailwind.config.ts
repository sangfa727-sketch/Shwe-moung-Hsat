import type { Config } from "tailwindcss";

/**
 * Palette B — နနွင်း Turmeric (chosen by the user 2026-12-19, replacing
 * dark brown/black + gold). Ivory background, turmeric primary with dark
 * text on it, deep teal bars/hero, warm dark text. Status colours stay
 * distinct: success green, warning amber-brown, danger red.
 */
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#2e2417",
        muted: "#7d6f5a",
        line: "#f0dfc0",
        ivory: "#fff9ee",
        primary: {
          DEFAULT: "#b97a08",
          bright: "#f5be3c",
          pale: "#fbe3a1",
          soft: "#fbf0d3",
          ink: "#3a2a08",
        },
        teal: { DEFAULT: "#0c4a48", accent: "#0f5e5c", soft: "#e3efec" },
        danger: { DEFAULT: "#b42318", soft: "#fdecea" },
        warning: { DEFAULT: "#b45309", soft: "#fdf0dd" },
        success: { DEFAULT: "#2e8b57", soft: "#e2f2e7" },
      },
      fontFamily: { sans: ["system-ui", "-apple-system", "'Segoe UI'", "Roboto", "'Noto Sans Myanmar'", "sans-serif"] },
    },
  },
  plugins: [],
};
export default config;
