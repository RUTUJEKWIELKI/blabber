# Native MLS dependency provenance (candidate release checkpoint)

The native candidate pins Wire Core Crypto 12.0.0 for the browser MLS engine
and age-encryption 0.4.0 for optional, user-controlled read-only history
exports. They are separate from the existing Matrix dependencies. No changes
here enable the native candidate on hosted deployments.

## Observed evidence

On 2026-12-25, the exact npm tarball integrity values were checked against
`pnpm-lock.yaml`. An isolated npm installation with lifecycle scripts disabled
returned no missing or invalid audit signatures. The nine audited installed
package locations included both pinned versions of `@noble/hashes` (2.5.0 and
2.5.1), eight unique package versions in total; registry signatures and
attestations were verified by `npm audit signatures`. The verified SLSA
provenance for both direct packages identifies these published source commits:

| Package | Source tag | Verified source commit |
| --- | --- | --- |
| `@wireapp/core-crypto@12.0.0` | [v12.0.0](https://github.com/wireapp/core-crypto/tree/v12.0.0) | `287de65b32dbfbb4e3d1e4e35d51daa21559c28d` |
| `age-encryption@0.4.0` | [v0.4.0](https://github.com/FiloSottile/typage/tree/v0.4.0) | `407bc3a200dba32600ae1d3f0efd8aa171b37c41` |

Both exact Git tags were independently resolved. Their license texts are
preserved unchanged in this directory. The Wire browser tarball contains no
license file; the included GPLv3 text is from its exact upstream source tag.
The included age BSD license matches the installed package's license.

The twelve executable JS/WASM files in these two installed `dist` directories
were byte-identical across the locked pnpm installation and the separate npm
installation. The manifest contains the SHA-256 values plus lockfile integrity
and license hashes. Run after the locked dependency install:

```sh
node scripts/check-native-mls-dependencies.mjs
```

This offline check verifies the exact installed versions, lock integrity,
license files and executable inventory/bytes. A disposable altered-package
fixture failed as expected. A dependency upgrade requires a new provenance
review rather than making the check silently accept new binaries.

## Not sufficient to authorize release

A signature and provenance check establishes that the published artifacts match
what the named upstream release workflow attested; it does not demonstrate a
reproducible Rust/WASM build, protocol correctness, or an uncompromised endpoint.
The transitive and Rust/WASM dependency inventory, build toolchain, independently
reviewed source and an actual browser distribution/incident plan remain release
gates. GPLv3 and AGPLv3 section 13 describe how these licenses can be combined;
this is not a legal opinion, and deployment still requires fulfillment of all
notice and complete corresponding-source obligations for the application and its
actual distributed binary combination. See the [GNU GPLv3](https://www.gnu.org/licenses/gpl-3.0.html)
and [GNU AGPLv3](https://www.gnu.org/licenses/agpl-3.0.html). The source links and
notice copies here are preparation, not a publication mechanism for the full
corresponding source. Before publishing a native-enabled web build, provide
users with the required notices and durable access to its exact corresponding
source, including the build scripts and applicable dependencies.

Do not treat this checkpoint as permission to remove the hosted build or
server guards, alter the production database, or label existing plaintext E2EE.
