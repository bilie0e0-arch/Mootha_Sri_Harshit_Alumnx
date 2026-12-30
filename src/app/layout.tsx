/**
 * What this file does:
 * Root layout for the entire Next.js app. Loads global styles and sets
 * the page title and metadata for Alumnx AI Labs Assistant.
 */

import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Alumnx AI Labs Assistant",
  description:
    "Knowledge-grounded conversational assistant, resume job matcher, and analytics dashboard for Alumnx AI Labs.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
