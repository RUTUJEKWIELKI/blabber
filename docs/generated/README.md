# Generated Better Auth reference schema

This directory is the target of `pnpm auth:generate`. The
`auth-reference.prisma` file exists only for comparison after changing auth
plugins.

Do NOT copy it over `packages/db/prisma/schema/auth.prisma`: that file is
maintained by hand (extra profile fields and relations), and the `TwoFactor`
and `Passkey` models are defined in `account.prisma` and `beta1.prisma`.
Overwriting it creates duplicate models and a Prisma validation error.
