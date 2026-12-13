import { Link } from "@tanstack/react-router";

import { ProductPreview } from "./product-preview";

type LandingHeroProps = {
  isSignedIn: boolean;
  isPending: boolean;
};

export function LandingHero({ isSignedIn, isPending }: LandingHeroProps) {
  return (
    <div className="mx-auto grid max-w-xl grid-cols-1 gap-10 py-12 sm:py-16 lg:max-w-none lg:grid-cols-2 lg:items-center lg:gap-16 lg:py-24">
      <section>
        <h1 className="font-display text-[clamp(2.65rem,11vw,4.75rem)] font-semibold leading-[0.99] tracking-[-0.055em] lg:text-[clamp(4rem,6.3vw,4.8rem)]">
          Krótkie wpisy. <br />Prawdziwe <br />rozmowy<span className="text-primary">.</span>
        </h1>
        <p className="mt-6 max-w-sm text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
          Incommon to spokojny mikroblog. Pisz krótkie wpisy, oznaczaj #hashtagi, zapisuj posty na później i czytaj osoby, które obserwujesz.
        </p>
        {isPending ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            Sprawdzamy status konta.
          </p>
        ) : (
          <>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to={isSignedIn ? "/home" : "/register"}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-control bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
              >
                {isSignedIn ? "Otwórz Home" : "Utwórz konto"}
              </Link>
              {!isSignedIn && (
                <Link
                  to="/login"
                  search={{ returnTo: undefined }}
                  className="inline-flex min-h-11 cursor-pointer items-center rounded-control px-3 text-sm font-medium text-foreground underline-offset-4 transition-colors hover:bg-muted hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Zaloguj się
                </Link>
              )}
            </div>
            {!isSignedIn && (
              <p className="mt-3">
                <a
                  href="#jak-to-dziala"
                  className="inline-flex min-h-11 items-center rounded-control px-3 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Zobacz, jak działa
                </a>
              </p>
            )}
          </>
        )}
      </section>

      <ProductPreview />
    </div>
  );
}
