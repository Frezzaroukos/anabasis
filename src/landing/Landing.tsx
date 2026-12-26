import { Moon, Sun } from 'lucide-react';
import greek from '@/assets/fonts/commissioner-greek.woff2';
import latin from '@/assets/fonts/commissioner-latin.woff2';
import { LeverFigure } from '@/components/LeverFigure';
import { Logo } from '@/components/Logo';
import { TERRAIN_CREDIT } from '@/lib/credits';
import { formatPrice } from '@/lib/money';
import { COPY, FOUNDING_LIMIT, PRICES, type Copy, type Language } from './copy';
import { Ladder } from './Ladder';
import { HeroMountain, Mountains } from './Mountain';
import { NotesDemo } from './NotesDemo';
import { picture, shot } from './shots';

const SITE = 'https://anabasis.axonos.dev';
const SOURCE = 'https://github.com/Frezzaroukos/anabasis';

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
          <Skills copy={copy} />
          <section className="band">
            <div className="wrap">
              <h2>{copy.notes.title}</h2>
              <p className="lead">{copy.notes.lead}</p>
              <div data-island="notes">
                <NotesDemo language={language} />
              </div>
            </div>
          </section>
          <Screens language={language} copy={copy} />
          <Mountains language={language} copy={copy} />
          <Pictures language={language} copy={copy} />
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
  const preload = language === 'el' ? [greek, latin] : [latin];
  return (
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <title>{copy.title}</title>
      <meta name="description" content={copy.description} />
      <meta name="theme-color" content="#A9B9EA" />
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
      <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=5" />
      <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png?v=5" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=5" />
      <meta name="apple-mobile-web-app-title" content="Anabasis" />
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="Anabasis" />
      <meta property="og:title" content={copy.title} />
      <meta property="og:description" content={copy.description} />
      <meta property="og:url" content={`${SITE}/${language}/`} />
      <meta property="og:image" content={`${SITE}/${language === 'el' ? 'og-el' : 'og'}.png?v=6`} />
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
          {/* Το δείχνει το main.ts: χωρίς JavaScript δεν θα έκανε τίποτα. */}
          <button type="button" className="time" data-time hidden>
            <Sun aria-hidden className="is-night" />
            <Moon aria-hidden className="is-day" />
          </button>
          <a className="button small" href="/login">
            {nav.login}
          </a>
        </nav>
      </div>
    </header>
  );
}

/** Χωρίς δοκιμή δεν λέμε «δωρεάν»· το ξέρει ο server, και το διορθώνει το main.ts. */
function StartButton({ copy }: { copy: Copy }) {
  return (
    <a className="button" href="/login" data-start>
      {copy.hero.cta}
    </a>
  );
}

function Hero({ language, copy }: Props) {
  const { hero } = copy;
  return (
    <section className="hero">
      <div className="wrap">
        <h1>{hero.title}</h1>
        <p className="lead">{hero.lead}</p>
        <div className="actions">
          <StartButton copy={copy} />
          <a className="button quiet" href="/demo">
            {hero.demo}
          </a>
        </div>
        <p className="note">{hero.note}</p>
      </div>
      <HeroMountain language={language} copy={copy} />
    </section>
  );
}

function Skills({ copy }: { copy: Copy }) {
  const { skills } = copy;
  return (
    <section className="rock skills">
      <div className="wrap">
        <div>
          <h2>
            {skills.title} <em>{skills.climb}</em>
          </h2>
          <p className="lead">{skills.lead}</p>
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
            {/* Ο browser κατεβάζει μόνο όποια φαίνεται. */}
            {(['day', 'night'] as const).map((time) => (
              <img
                key={time}
                className={`is-${time}`}
                src={shot(item.shot, language, time)}
                alt={item.alt}
                width="780"
                height="1688"
                loading="lazy"
                decoding="async"
              />
            ))}
            <p>{item.text}</p>
          </li>
        ))}
      </ul>
      <p className="wrap note">
        {copy.screens.note} <a href="/demo">{copy.screens.demo}</a>
      </p>
    </section>
  );
}

function Pictures({ language, copy }: Props) {
  const { title, lead, alts } = copy.pictures;
  return (
    <section className="wrap pictures">
      <div>
        <h2>{title}</h2>
        <p className="lead">{lead}</p>
      </div>
      <ul>
        {(['dawn', 'dusk', 'night'] as const).map((light, i) => (
          <li key={light}>
            <img src={picture(light, language)} alt={alts[i]} width="540" height="960" loading="lazy" decoding="async" />
          </li>
        ))}
      </ul>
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
  const plans = [
    { id: 'monthly', amount: PRICES.monthly, ...pricing.monthly },
    { id: 'yearly', amount: PRICES.yearly, name: pricing.yearly.name, text: pricing.yearly.text(price(PRICES.yearly / 12)) },
    {
      id: 'lifetime',
      amount: PRICES.founding,
      name: pricing.lifetime.name,
      text: pricing.lifetime.founding(FOUNDING_LIMIT),
    },
  ];
  return (
    <section className="wrap pricing" id="pricing">
      <h2>{pricing.title}</h2>
      <p className="lead">
        {pricing.lead} <span data-status />
      </p>
      <ul>
        {plans.map(({ id, amount, name, text }) => (
          <li key={id} data-plan={id}>
            <h3>{name}</h3>
            <p className="price" data-amount>
              {price(amount)}
            </p>
            <p data-text>{text}</p>
            <a
              className={id === 'yearly' ? 'button' : 'button quiet'}
              href={`/login?plan=${id === 'lifetime' ? 'founding' : id}`}
              aria-label={`${pricing.choose}: ${name}`}
            >
              {pricing.choose}
            </a>
          </li>
        ))}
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
          <details key={item.q}>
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
    ['mailto:contact@axonos.dev', footer.contact],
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
        <p className="credit">
          {footer.elevation} <span lang="en">{TERRAIN_CREDIT}</span>
        </p>
      </div>
    </footer>
  );
}
