import type { Metadata } from "next";
import { Figtree, Red_Hat_Display } from "next/font/google";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", display: "swap" });
const redhat = Red_Hat_Display({ subsets: ["latin"], variable: "--font-redhat", display: "swap" });

export const metadata: Metadata = {
  title: "RevOps Engine · AI agents for outbound, replies and booking",
  description: "Console for the autonomous multi-channel sales and revenue operations engine.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${figtree.variable} ${redhat.variable}`}>
      <body className="min-h-screen">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
