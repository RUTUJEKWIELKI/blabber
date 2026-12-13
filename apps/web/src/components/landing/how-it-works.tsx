import { Reveal } from "./reveal";

const STEPS = [
  {
    number: "01",
    title: "Załóż konto",
    description:
      "Wypełnij formularz rejestracji: imię, e-mail i hasło wystarczą, a szczegóły profilu dodasz od razu lub później.",
    className: "",
  },
  {
    number: "02",
    title: "Uzupełnij profil",
    description: "Nazwa użytkownika, bio i lokalizacja pokazują się na Twoim profilu.",
    className: "",
  },
  {
    number: "03",
    title: "Napisz pierwszy wpis",
    description: "Opublikuj krótki wpis na Home. Inni mogą odpowiedzieć, polajkować go i zapisać w zakładkach.",
    className: "md:max-w-xs",
  },
] as const;

export function HowItWorks() {
  return (
    <section id="jak-to-dziala" aria-labelledby="jak-dziala-title" className="py-14 sm:py-20">
      <Reveal>
        <h2 id="jak-dziala-title" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Jak to działa
        </h2>
        <ol className="mt-10 grid gap-10 md:grid-cols-3 md:gap-8">
          {STEPS.map((step) => (
            <li key={step.number} className={`border-t-2 border-border pt-4 ${step.className}`}>
              <p className="text-4xl font-semibold text-foreground">{step.number}</p>
              <h3 className="mt-3 text-lg font-semibold">{step.title}</h3>
              <p className="mt-2 text-base leading-7 text-muted-foreground">{step.description}</p>
            </li>
          ))}
        </ol>
      </Reveal>
    </section>
  );
}
