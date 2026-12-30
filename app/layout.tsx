import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";

// On GitHub Pages the app lives under /Shwe-moung-Hsat/; next.config.mjs
// inlines NEXT_PUBLIC_BASE_PATH so manifest/icon URLs resolve there too.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  title: "Big Big · မိုင်းဆတ် အစားအစာ ပို့ဆောင်မှု",
  description: "Big Big — မိုင်းဆတ်မြို့တွင်း ဆိုင်များမှ အစားအစာ မှာယူပို့ဆောင်မှု",
  manifest: `${basePath}/manifest.webmanifest`,
  icons: { icon: `${basePath}/icon.svg` },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0c4a48",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="my">
      <body>
        <style>{`html{background:#fff9ee}body{margin:0;background:radial-gradient(900px 500px at 15% -10%,#ffe9b8,transparent),radial-gradient(800px 500px at 110% 0,#cdeeea,transparent),#fff9ee;color:#2e2417;font-family:system-ui,sans-serif}`}</style>
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
