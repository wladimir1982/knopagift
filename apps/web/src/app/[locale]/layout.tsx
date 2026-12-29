import { LOCALES, isLocale } from "@knopagift/contracts";
import { THEME_COLORS, ThemeSwitch } from "@knopagift/ui";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ThemeScript } from "../../components/theme-script";
import { getDictionary } from "../../i18n/get-dictionary";
import { SITE_URL } from "../../site";
import "../globals.css";

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const dictionary = await getDictionary(locale);
  return {
    metadataBase: SITE_URL,
    title: dictionary.meta.title,
    description: dictionary.meta.description,
    alternates: {
      canonical: `/${locale}`,
      languages: {
        ...Object.fromEntries(LOCALES.map((option) => [option, `/${option}`])),
        "x-default": "/",
      },
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: LayoutProps<"/[locale]"> & { children: ReactNode }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const dictionary = await getDictionary(locale);

  return (
    // The script sets `data-theme` before React starts, so the server's <html> differs from the page's.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        {children}
        <footer className="mx-auto max-w-page p-4">
          <ThemeSwitch labels={dictionary.themeSwitch} />
        </footer>
      </body>
    </html>
  );
}
