import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gigbareng",
  description: "Play songs together with friends in synchronized multi-stem rooms.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
