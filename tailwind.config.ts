import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#14231c",
        pine: { DEFAULT: "#0c5b3e", dark: "#083d2a", soft: "#e3f0e8" },
        gold: { DEFAULT: "#c98a12", soft: "#f7ead0" },
        cream: "#faf6ee",
      },
      fontFamily: { sans: ["system-ui", "-apple-system", "'Segoe UI'", "Roboto", "'Noto Sans Myanmar'", "sans-serif"] },
    },
  },
  plugins: [],
};
export default config;
