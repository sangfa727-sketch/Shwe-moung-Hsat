import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ရွှေမောင်ဆတ် — အစားအစာ ပို့ဆောင်မှု",
  description: "မြို့တွင်း ဆိုင်များမှ အစားအစာ မှာယူပို့ဆောင်မှု",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#083d2a",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="my">
      <body>{children}</body>
    </html>
  );
}
