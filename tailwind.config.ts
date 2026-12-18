import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#26180f",
        espresso: { DEFAULT: "#2b1a10", deep: "#170d07", soft: "#f3e7d3" },
        gold: { DEFAULT: "#b57e1e", bright: "#d9a441", pale: "#f3d27a", soft: "#f8ecd2" },
        chili: { DEFAULT: "#b8401f", soft: "#fbe9e0" },
        fresh: { DEFAULT: "#2e7d4f", soft: "#e2f2e7" },
        cream: "#fffaf0",
      },
      fontFamily: { sans: ["system-ui", "-apple-system", "'Segoe UI'", "Roboto", "'Noto Sans Myanmar'", "sans-serif"] },
    },
  },
  plugins: [],
};
export default config;
