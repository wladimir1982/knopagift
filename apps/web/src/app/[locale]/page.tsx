import { LOCALES, isLocale } from "@knopagift/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary } from "../../i18n/get-dictionary";

export default async function HomePage({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dictionary = await getDictionary(locale);

  return (
    <main className="mx-auto max-w-page p-4">
      <nav aria-label={dictionary.localeSwitcher.label}>
        <ul className="flex flex-wrap gap-x-4">
          {LOCALES.map((option) => (
            <li key={option}>
              <Link
                href={`/${option}`}
                hrefLang={option}
                lang={option}
                className="inline-flex min-h-target min-w-target items-center aria-[current=page]:font-bold"
                aria-current={option === locale ? "page" : undefined}
              >
                {dictionary.localeSwitcher[option]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <h1>{dictionary.home.heading}</h1>
      <p>{dictionary.home.tagline}</p>
      <p>{dictionary.home.status}</p>
    </main>
  );
}
