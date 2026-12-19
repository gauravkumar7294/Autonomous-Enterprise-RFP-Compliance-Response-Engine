import type { Metadata, Viewport } from "next";
import { Albert_Sans, DM_Serif_Display, JetBrains_Mono } from "next/font/google";
import { AppShell } from "@/components/AppShell";
import "./globals.css";

const albert = Albert_Sans({ subsets: ["latin"], variable: "--font-albert", display: "swap", weight: ["400", "500", "600", "700"] });
const dmserif = DM_Serif_Display({ subsets: ["latin"], variable: "--font-dmserif", display: "swap", weight: "400", style: ["normal", "italic"] });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap", weight: ["400", "500"] });

export const metadata: Metadata = {
  title: { default: "Clearmatch · AI Invoice Reconciliation", template: "%s · Clearmatch" },
  description: "AI-powered 3-way match of purchase orders, bills of lading and invoices, with an AP copilot and human-in-the-loop review.",
};

export const viewport: Viewport = { themeColor: "#013c4a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${albert.variable} ${dmserif.variable} ${mono.variable}`}>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
