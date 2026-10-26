import type { Metadata } from "next";
import { IBM_Plex_Mono, Newsreader, Public_Sans } from "next/font/google";

import { WorkbenchShell } from "@/components/workbench-shell";
import "./globals.css";

const sans = Public_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
});

const heading = Newsreader({
  subsets: ["latin"],
  variable: "--font-heading",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-ibm-mono",
});

export const metadata: Metadata = {
  title: "NotationsOS",
  description:
    "Internal terminal for one platform and three product lines. The ledger writes admission receipts. Qualification candidates are refused. Production release is NO-GO.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${heading.variable} ${mono.variable} antialiased`}>
        <WorkbenchShell>{children}</WorkbenchShell>
      </body>
    </html>
  );
}
