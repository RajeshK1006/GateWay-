import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SiteHeader } from "@/components/site-header";
import { clerkAppearance } from "@/lib/auth/clerk-appearance";
import { SIGN_IN_PATH, SIGN_UP_PATH } from "@/lib/auth/routes";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  applicationName: "LLM Gateway",
  title: {
    default: "LLM Gateway",
    template: "%s | LLM Gateway",
  },
  description:
    "An OpenAI-compatible LLM gateway with metadata-only request logging.",
};

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#0F0F0F",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <ClerkProvider
          appearance={clerkAppearance}
          signInUrl={SIGN_IN_PATH}
          signUpUrl={SIGN_UP_PATH}
          afterSignOutUrl="/"
        >
          <div className="fixed top-4 left-4 z-50 -translate-y-24 focus-within:translate-y-0">
            <a
              href="#main-content"
              className="type-control inline-flex h-8 items-center rounded-md bg-primary px-3 text-primary-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              Skip to content
            </a>
          </div>
          <SiteHeader />
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}
