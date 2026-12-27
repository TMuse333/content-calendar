import type { Metadata } from "next";
import { DbBanner } from "@/components/DbBanner";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { AppShell } from "@/components/layout";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Strategy",
  description: "Content orchestration platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased dark`}>
      <body className="min-h-full bg-slate-950 text-white">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
        <DbBanner />
      </body>
    </html>
  );
}
