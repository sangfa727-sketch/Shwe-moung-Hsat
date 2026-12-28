import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "mm.shwemonghsat.owner",
  appName: "Shwe Mong Hsat Owner",
  webDir: "out",
  bundledWebRuntime: false,
  android: {
    allowMixedContent: false,
  },
};

export default config;
