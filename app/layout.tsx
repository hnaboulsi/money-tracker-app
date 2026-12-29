import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { DEMO } from "@/lib/demo";
import "./globals.css";

export const metadata: Metadata = {
  title: "Money",
  description: "Personal money tracker",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Money", statusBarStyle: "black-translucent" },
  robots: { index: false, follow: false },
};
// themeColor is the app background (--bg in app/tokens.css) for each scheme, so launch and the browser chrome match the first screen
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FBFBF9" },
    { media: "(prefers-color-scheme: dark)", color: "#141415" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="antialiased">
      <body className="min-h-dvh font-sans">
        {children}
        {!DEMO && <Analytics />}
      </body>
    </html>
  );
}
