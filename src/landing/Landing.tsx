import firaGreek from '@fontsource/fira-sans-condensed/files/fira-sans-condensed-greek-600-normal.woff2';
import firaLatin from '@fontsource/fira-sans-condensed/files/fira-sans-condensed-latin-600-normal.woff2';
import { LeverFigure } from '@/components/LeverFigure';
import { Logo } from '@/components/Logo';
import { formatPrice } from '@/lib/money';
import { COPY, FOUNDING_LIMIT, PRICES, TRIAL_DAYS, type Copy, type Language } from './copy';
import { Ladder } from './Ladder';
import { NotesDemo } from './NotesDemo';

const SITE = 'https://anabasis.axonos.dev';
const SOURCE = 'https://github.com/Frezzaroukos/anabasis';

const shots = import.meta.glob<string>('./shots/*.webp', { eager: true, import: 'default' });
const shot = (name: string, language: Language) => shots[`./shots/${name}-${language}.webp`];

interface Props {
  language: Language;
  copy: Copy;
}

export function Landing({ language }: { language: Language }) {
  const copy = COPY[language];
  return (
    <html lang={language}>
      <Head language={language} copy={copy} />
      <body>
        <a className="skip" href="#main">
          {copy.skip}
        </a>
        <Header copy={copy} />
        <main id="main">
          <Hero language={language} copy={copy} />
          <section className="band">
            <div className="wrap">
              <h2>{copy.notes.title}</h2>
              <p className="lead">{copy.notes.lead}</p>
              <div data-notes>
                <NotesDemo language={language} />
              </div>
            </div>
          </section>
          <Screens language={language} copy={copy} />
          <Facts copy={copy} />
          <Pricing language={language} copy={copy} />
          <Questions copy={copy} />
        </main>
        <End copy={copy} />
      </body>
    </html>
  );
}

function Head({ language, copy }: Props) {
  const preload = language === 'el' ? [firaGreek, firaLatin] : [firaLatin];
  return (
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <title>{copy.title}</title>
      <meta name="description" content={copy.description} />
      <meta name="theme-color" content="#FCFCFD" />
      <script src="/landing-init.js" />
      {preload.map((href) => (
        <link key={href} rel="preload" as="font" type="font/woff2" href={href} crossOrigin="" />
      ))}
      <link rel="stylesheet" href="/src/landing/landing.css" />
      <script type="module" src="/src/landing/main.ts" />
      <link rel="canonical" href={`${SITE}/${language}/`} />
      <link rel="alternate" hrefLang="en" href={`${SITE}/en/`} />
      <link rel="alternate" hrefLang="el" href={`${SITE}/el/`} />
      <link rel="alternate" hrefLang="x-default" href={`${SITE}/`} />
      <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=3" />
      <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png?v=3" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=3" />
      <meta name="apple-mobile-web-app-title" content="Anabasis" />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="Anabasis" />
      <meta property="og:title" content={copy.title} />
      <meta property="og:description" content={copy.description} />
      <meta property="og:url" content={`${SITE}/${language}/`} />
      <meta property="og:image" content={`${SITE}/og.png?v=4`} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta name="twitter:card" content="summary_large_image" />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'SoftwareApplication',
            name: 'Anabasis',
            url: SITE,
            description: copy.description,
            applicationCategory: 'HealthApplication',
            operatingSystem: 'iOS, Android, Windows, macOS, Linux',
            inLanguage: ['en', 'el'],
          }),
        }}
      />
    </head>
  );
}

function Header({ copy }: { copy: Copy }) {
  const { otherLanguage: other, nav } = copy;
  return (
    <header className="top">
      <div className="wrap">
        <a className="brand" href="#main" aria-label={copy.home}>
          <Logo />
          <span>Anabasis</span>
        </a>
        <nav aria-label={nav.label}>
          <a className="wide" href="#pricing">
            {nav.pricing}
          </a>
          <a className="wide" href="#questions">
            {nav.questions}
          </a>
          <a href={`/${other.code}/`} hrefLang={other.code} lang={other.code} aria-label={`${other.short}, ${other.name}`}>
            {other.short}
          </a>
          <a href="/login">{nav.login}</a>
          <a className="button small" href="/login" data-trial>
            {nav.start}
          </a>
          <a className="button small" href="/login" data-no-trial hidden>
            {nav.startPlain}
          </a>
        </nav>
      </div>
    </header>
  );
}

function StartButton({ copy }: { copy: Copy }) {
  return (
    <>
      <a className="button" href="/login" data-trial>
        {copy.hero.cta(TRIAL_DAYS)}
      </a>
      <a className="button" href="/login" data-no-trial hidden>
        {copy.hero.ctaPlain}
      </a>
    </>
  );
}

function Hero({ language, copy }: Props) {
  const { hero } = copy;
  const price = (cents: number) => formatPrice(cents, PRICES.currency, language);
  return (
    <section className="hero">
      <div className="wrap">
        <div className="hero-text">
          <h1>
            {hero.title} <em>{hero.climb}</em>
          </h1>
          <p className="lead">{hero.lead}</p>
          <StartButton copy={copy} />
          <p className="note">
            <span data-trial>{hero.noCard} </span>
            <span data-price-note>{hero.note(price(PRICES.monthly), price(PRICES.founding))}</span>
          </p>
        </div>
        <Ladder copy={copy} />
      </div>
    </section>
  );
}

function Screens({ language, copy }: Props) {
  const { title, items } = copy.screens;
  return (
    <section className="screens">
      {/* Στο κινητό οι οθόνες κυλούν στο πλάι· το tabindex τις φτάνει και με πληκτρολόγιο. */}
      <ul className="wrap" tabIndex={0} aria-label={title.join(' ')}>
        {items.map((item, i) => (
          <li key={item.shot}>
            <h2>{title[i]}</h2>
            <img
              src={shot(item.shot, language)}
              alt={item.alt}
              width="780"
              height="1688"
              loading="lazy"
              decoding="async"
            />
            <p>{item.text}</p>
          </li>
        ))}
      </ul>
      <p className="wrap note">{copy.screens.note}</p>
    </section>
  );
}

function Facts({ copy }: { copy: Copy }) {
  return (
    <section className="night">
      <div className="wrap facts">
        <h2>{copy.facts.title}</h2>
        <dl>
          {copy.facts.items.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Pricing({ language, copy }: Props) {
  const { pricing } = copy;
  const price = (cents: number) => formatPrice(cents, PRICES.currency, language);
  return (
    <section className="wrap pricing" id="pricing">
      <h2>{pricing.title}</h2>
      <p className="lead">
        {pricing.lead} <span data-trial>{pricing.trial(TRIAL_DAYS)}</span>
      </p>
      <ul>
        <li data-plan="monthly">
          <h3>{pricing.monthly.name}</h3>
          <p className="price">
            <strong data-amount>{price(PRICES.monthly)}</strong> {pricing.monthly.unit}
          </p>
          <p>{pricing.monthly.text}</p>
          <a className="button quiet" href="/login?plan=monthly">
            {pricing.monthly.cta}
          </a>
        </li>
        <li data-plan="lifetime">
          <h3>{pricing.lifetime.name}</h3>
          <p className="price">
            <strong data-amount>{price(PRICES.founding)}</strong> {pricing.lifetime.unit}
          </p>
          <p data-text>{pricing.lifetime.founding(FOUNDING_LIMIT, price(PRICES.standard))}</p>
          <p className="left" data-left hidden />
          <a className="button" href="/login?plan=founding">
            {pricing.lifetime.cta}
          </a>
        </li>
      </ul>
      <p className="terms">
        {pricing.terms} <a href="/legal/refund">{pricing.refund}</a>
      </p>
    </section>
  );
}

function Questions({ copy }: { copy: Copy }) {
  return (
    <section className="wrap questions" id="questions">
      <h2>{copy.questions.title}</h2>
      <div>
        {copy.questions.items.map((item) => (
          <details key={item.q} data-trial={item.trial}>
            <summary>{item.q}</summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function End({ copy }: { copy: Copy }) {
  const { footer } = copy;
  const links = [
    ['/legal/terms', footer.terms],
    ['/legal/privacy', footer.privacy],
    ['/legal/refund', footer.refund],
    ['/withdraw', footer.withdraw],
    ['/legal/safety', footer.safety],
    ['/help', footer.help],
    [SOURCE, footer.source],
  ];
  return (
    <footer className="night end">
      <div className="wrap">
        <LeverFigure pose="full" className="lever" />
        <p className="end-title">{copy.end.title}</p>
        <StartButton copy={copy} />
        <nav aria-label={footer.label}>
          {links.map(([href, label]) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
        </nav>
        <p className="maker">{footer.maker}</p>
      </div>
    </footer>
  );
}
