# Wygenerowany schemat referencyjny Better Auth

Ten katalog jest celem `pnpm auth:generate`. Plik `auth-reference.prisma` służy wyłącznie do porównania po zmianie pluginów auth.

NIE kopiuj go na `packages/db/prisma/schema/auth.prisma`: ten plik jest utrzymywany ręcznie (dodatkowe pola profilu i relacje), a modele `TwoFactor` i `Passkey` są zdefiniowane w `account.prisma` i `beta1.prisma`. Nadpisanie powoduje duplikaty modeli i błąd walidacji Prismy.
