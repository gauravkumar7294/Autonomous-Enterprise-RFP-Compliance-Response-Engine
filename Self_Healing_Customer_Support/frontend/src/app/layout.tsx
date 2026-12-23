import type { Metadata } from "next";
import { Figtree, Red_Hat_Display } from "next/font/google";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", display: "swap" });
const redhat = Red_Hat_Display({ subsets: ["latin"], variable: "--font-redhat", display: "swap" });

export const metadata: Metadata = {
  title: "Support Copilot · AI agents for support & CRM execution",
  description: "A fleet of AI agents that diagnose tickets, propose guarded actions and keep a human in the loop.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${figtree.variable} ${redhat.variable}`}>
      <body className="flex h-full flex-col">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
