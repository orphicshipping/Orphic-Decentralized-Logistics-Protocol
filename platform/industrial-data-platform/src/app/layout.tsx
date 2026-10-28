import type { Metadata } from "next";
import { headers } from "next/headers";

import { WorkbenchShell } from "@/components/workbench-shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "NotationsOS",
  description:
    "Internal terminal for one platform and three product lines. The ledger writes admission receipts. Qualification candidates are refused. Production release is NO-GO.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Nonces are request-specific; fixture/static prerendering cannot reuse them.
  await headers();
  return (
    <html lang="en">
      <body className="antialiased">
        <WorkbenchShell>{children}</WorkbenchShell>
      </body>
    </html>
  );
}
