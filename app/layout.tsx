import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ရွှေမိုင်းဆတ် — Shwe Mong Hsat · မိုင်းဆတ် အစားအစာ ပို့ဆောင်မှု",
  description: "မိုင်းဆတ်မြို့တွင်း ဆိုင်များမှ အစားအစာ မှာယူပို့ဆောင်မှု — Shwe Mong Hsat",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#170d07",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="my">
      <body>{children}</body>
    </html>
  );
}
