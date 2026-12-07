import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/frontend/theme/ThemeProvider";
import "./globals.css";
import "leaflet/dist/leaflet.css";

export const metadata: Metadata = {
  title: "TripSplit — Collaborative Multi-Stop Trip & Expense Settlement",
  description:
    "Plan multi-stop trips, collaborate live with late-joiner fairness, track multi-currency expenses, and settle with minimal transfers.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className="dark">
      <body className="min-h-screen antialiased selection:bg-cyan-500/30 selection:text-cyan-200">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
