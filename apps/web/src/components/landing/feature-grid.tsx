export function FeatureGrid() {
  return (
    <section id="funkcje" aria-labelledby="funkcje-title" className="grid items-start gap-8 border-y border-border py-12 md:grid-cols-2 md:gap-16 md:py-20">
      <div>
        <h2 id="funkcje-title" className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">Kogo chcesz czytać?</h2>
        <h3 className="mt-6 text-lg font-semibold">Kanał i obserwowani</h3>
        <p className="mt-2 max-w-md leading-7 text-muted-foreground">
          W Home znajdziesz wpisy wszystkich, najnowsze albo najpopularniejsze. Przełącz się na Following, żeby zobaczyć tylko osoby, które obserwujesz.
        </p>
        <a href="#podglad" className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">Wypróbuj odpowiedzi w podglądzie</a>
      </div>
      <div className="divide-y divide-border [&_p]:mt-2 [&_p]:leading-6 [&_p]:text-muted-foreground [&_h3]:text-lg [&_h3]:font-semibold">
        <div className="pb-5">
          <h3>Profil, który jest Twój</h3>
          <p>Pod nazwą <strong className="text-foreground">@twoja_nazwa</strong> dodaj kilka słów o sobie, miasto i link do swojej strony.</p>
        </div>
        <div className="py-5">
          <h3>Krótkie wpisy, prawdziwa rozmowa</h3>
          <p>Masz 280 znaków na wpis. Odpowiedzi znajdziesz pod nim, w jednym wątku.</p>
        </div>
        <div className="py-5">
          <h3>Zakładki, powiadomienia i hashtagi</h3>
          <p>
            Zapisuj wpisy na później, sprawdzaj polubienia, odpowiedzi i wzmianki w powiadomieniach,
            a tematy odkrywaj przez #hashtagi i wyszukiwarkę.
          </p>
        </div>
        <div className="pt-5">
          <h3>Jasny, ciemny i systemowy motyw</h3>
          <p>Wybierz motyw w górnym pasku albo zostaw tę decyzję swojemu urządzeniu.</p>
        </div>
      </div>
    </section>
  );
}
