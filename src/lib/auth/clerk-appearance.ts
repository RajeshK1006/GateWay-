import type { NextClerkProviderProps } from "@clerk/nextjs/types";

type ClerkAppearance = NonNullable<NextClerkProviderProps["appearance"]>;

/**
 * Clerk appearance mapped to the app's design-system tokens: neutral dark
 * surfaces, restrained blue accent, Geist Sans/Mono, no gradients or extra
 * motion. The auth pages provide the bordered card; Clerk's own card
 * elevation is turned off with its `elevation: "flush"` option.
 */
export const clerkAppearance: ClerkAppearance = {
  cssLayerName: "clerk",
  options: {
    animations: false,
    elevation: "flush",
    socialButtonsVariant: "blockButton",
  },
  variables: {
    colorPrimary: "#006edc",
    colorPrimaryForeground: "#fbfbfb",
    colorDanger: "#f75d59",
    colorSuccess: "#43c07a",
    colorWarning: "#e7b643",
    colorNeutral: "white",
    colorForeground: "#ebebeb",
    colorMuted: "#1f1f1f",
    colorMutedForeground: "#a4a4a4",
    colorBackground: "#181818",
    colorInput: "#232323",
    colorInputForeground: "#ebebeb",
    colorBorder: "#2e2e2e",
    colorRing: "#006edc",
    colorShadow: "#000000",
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif",
    fontFamilyButtons:
      "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif",
    fontFamilyMono: "var(--font-geist-mono), ui-monospace, monospace",
    fontSize: "0.875rem",
    borderRadius: "0.625rem",
  },
  elements: {
    rootBox: "w-full",
    cardBox: "w-full",
    card: "w-full bg-transparent p-0",
    headerTitle: "type-section text-foreground",
    headerSubtitle: "type-secondary text-muted-foreground",
    formFieldLabel: "type-label text-foreground",
    formFieldInput: "text-base text-foreground sm:text-sm",
    formButtonPrimary:
      "type-control bg-primary text-primary-foreground hover:bg-primary/80",
    footerActionText: "type-secondary text-muted-foreground",
    footerActionLink: "type-secondary text-primary hover:text-primary/80",
    socialButtonsBlockButton:
      "type-control border border-border bg-background text-foreground hover:bg-muted",
    dividerText: "type-secondary text-muted-foreground",
  },
};
