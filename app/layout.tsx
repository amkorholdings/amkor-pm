import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Amkor Holdings — Property Manager", description: "AmkorOS property management" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
