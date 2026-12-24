# Changelog evidence archive

The public [changelog](https://www.incommon.rocks/changelog) is curated for readers. Its [JSON feed](../apps/web/public/changelog.json) is the source of its text in all supported languages. Dates are archive groupings, not proof of when a deployment happened. The three early version labels come from the app's original [beta changelog](https://github.com/RUTUJEKWIELKI/blabber/blob/b752e332b82183f1eb9a24ab45ba40bb74264834/apps/web/src/lib/beta7.ts); they are not Git tags. Where the old notes assigned later work to the first day, the archive uses the actual commits instead. An edition can contain features that landed before the edition date.

## Scope of the historical backfill

The reviewed baseline is [`672785c57`](https://github.com/RUTUJEKWIELKI/blabber/commit/672785c57b51eb3eb467dddf948a0d798cce68ec), not the current production deployment. At the time of this audit there were no Git tags or published GitHub releases. The complete fetched history contained 170 distinct commits across refs. The 125 commits reachable from this baseline are linked below, grouped by the UTC **committer date**, including merge, maintenance and test-only commits. A hash present only on a side branch is not evidence that the branch shipped; squashed work is represented by its landed commit. The user-facing entries cite selected sources rather than representing each maintenance change as a feature. For example, #69 corrected regression assertions, not a new mobile feature.

To reproduce the inventory from a full clone, run `git log --reverse --topo-order --format='%H %cI %s' 672785c57b51eb3eb467dddf948a0d798cce68ec`. The user-facing archive uses some local-day edition dates; the commit list below always uses UTC. Subsequent changes after this fixed baseline should add entries to the JSON feed rather than rewriting the historical cutoff.

### 2026-12-13 (3)

- [`317ba3bf2`](https://github.com/RUTUJEKWIELKI/blabber/commit/317ba3bf280035f01d5d158afd996e117fee52b5) Add initial application
- [`17ce68fd2`](https://github.com/RUTUJEKWIELKI/blabber/commit/17ce68fd29843bef20dd0df94f2c83efb9f561d5) feat: mega update - design v2, bookmarks, notifications, hashtags, mentions, editing and pinning
- [`d87323835`](https://github.com/RUTUJEKWIELKI/blabber/commit/d87323835801b9945980dc51feff6f46f8dc4e00) feat: Discord/Facebook/X embeds, oEmbed, iframe and script widgets, share dialog

### 2026-12-14 (20)

- [`165c42d9c`](https://github.com/RUTUJEKWIELKI/blabber/commit/165c42d9cc4432ef7d6b5e1ffb0168b913efa791) feat: 67 new things - quotes, reposts, polls, safety, explore, PWA, RSS and more
- [`b18673a1c`](https://github.com/RUTUJEKWIELKI/blabber/commit/b18673a1c059a0c5324be4273a6e18469e8bd46d) feat: full i18n in 6 languages, zero hardcoded UI strings
- [`6231fb267`](https://github.com/RUTUJEKWIELKI/blabber/commit/6231fb2676e0768c746349595080c3342ba1c7de) chore: remove old i18n.ts replaced by lib/i18n dictionary directory
- [`95fbbd389`](https://github.com/RUTUJEKWIELKI/blabber/commit/95fbbd3894b2d288fbd62366c3605ffd4894a6d2) feat: S3 image uploads via presigned PUT
- [`544f5ed83`](https://github.com/RUTUJEKWIELKI/blabber/commit/544f5ed832d0849b512b62874d80346620a33171) feat: incommon Chat - DMs, groups, channels, calls, stories, Common Ground and more
- [`6988bc00c`](https://github.com/RUTUJEKWIELKI/blabber/commit/6988bc00c670b7ca31e9f728bd623893b6467915) feat: stages 1-8 - chat completion, LiveKit infra, social, unique features, account, admin, design v3
- [`b752e332b`](https://github.com/RUTUJEKWIELKI/blabber/commit/b752e332b82183f1eb9a24ab45ba40bb74264834) feat(beta): stabilization, audit fixes, performance, daily/common features, beta launch
- [`66678096c`](https://github.com/RUTUJEKWIELKI/blabber/commit/66678096c018f34c2defec3e80fc6e45d3eb79bb) ci: GitHub Actions verification workflow
- [`f44a0abe8`](https://github.com/RUTUJEKWIELKI/blabber/commit/f44a0abe82298edad7103db1bf22b3f950ca2337) feat(rc1): local verification, reliability fixes, demo seed, e2e scenarios, deploy and monitoring
- [`9be1b5fdf`](https://github.com/RUTUJEKWIELKI/blabber/commit/9be1b5fdf30c232365043963c23805ebd63196e1) fix: auth:generate must not overwrite hand-maintained auth.prisma
- [`6066e55b8`](https://github.com/RUTUJEKWIELKI/blabber/commit/6066e55b850b971429d51f0a9bc8e62a210168af) fix(server): CORS allow configured origins list and localhost in dev
- [`01959953d`](https://github.com/RUTUJEKWIELKI/blabber/commit/01959953df21e23a2f4b089f9b2710cc44247680) fix: tRPC batch 414 (maxParamLength) and parse comma-separated CORS_ORIGIN everywhere
- [`c46cf6e63`](https://github.com/RUTUJEKWIELKI/blabber/commit/c46cf6e638525fb5d6509633b71e58c0fa47358b) feat(ui): redesign to clean white/blue social layout from reference
- [`9c1fd81da`](https://github.com/RUTUJEKWIELKI/blabber/commit/9c1fd81dad1e2c100ebb1ed52bda04f9aa189891) feat(ui): light redesign v2, wider layout, profile rebuild, theme migration
- [`47aed8a7f`](https://github.com/RUTUJEKWIELKI/blabber/commit/47aed8a7fee355ffa6899ce2ccbc6fbe9f6e041b) feat(ui): full-width layout, compact composer, post actions, fullscreen and QA fixes
- [`9bedc21ae`](https://github.com/RUTUJEKWIELKI/blabber/commit/9bedc21ae50719b28cd7ef0aabb1da4d4033fa6a) fix: audit phases 0-1 privacy, messages, search, drafts, navigation, settings
- [`3dcdce003`](https://github.com/RUTUJEKWIELKI/blabber/commit/3dcdce0036fd3f2c18d6834a54425b7d536fafd5) fix: remove old messages layout route replaced by messages.index
- [`7720889d8`](https://github.com/RUTUJEKWIELKI/blabber/commit/7720889d8efab997497615e5ed516e7a4c309f8b) fix: overlay system, share popover, rich text formatting and spoilers, QA pass
- [`864ede232`](https://github.com/RUTUJEKWIELKI/blabber/commit/864ede2321de314c13704a71d9f73069f35d40ac) fix: stabilization pass A08-A29, design system, privacy and reliability fixes
- [`eb6e2bae6`](https://github.com/RUTUJEKWIELKI/blabber/commit/eb6e2bae6cfc37c2fe27d45656c677490d0fc278) fix: modal layers, i18n audit, custom select, embed 500, request flood, monitoring 503

### 2026-12-15 (34)

- [`a775182d2`](https://github.com/RUTUJEKWIELKI/blabber/commit/a775182d29e492f6fe136865aaca68be12414de4) Redesign social UI, settings and admin, add business profiles and isolated link previews
- [`71c0b1228`](https://github.com/RUTUJEKWIELKI/blabber/commit/71c0b1228f3876843c1b143594f8734510c7bcf2) Merge pull request #1 from RUTUJEKWIELKI/work
- [`795c9d433`](https://github.com/RUTUJEKWIELKI/blabber/commit/795c9d43370aa9c4eed6b974844215e055ccc2b7) fix: sync database migrations and refresh workspace dependencies
- [`381920d8e`](https://github.com/RUTUJEKWIELKI/blabber/commit/381920d8e20c69cfdc1e4e871a3470dee0cb7de8) chore(github): issue and PR templates, security and contributing docs
- [`13703eacd`](https://github.com/RUTUJEKWIELKI/blabber/commit/13703eacd039705ccdc2c5853699266a0754886c) docs: rewrite README with banner and architecture diagram (#3)
- [`74949fa91`](https://github.com/RUTUJEKWIELKI/blabber/commit/74949fa91aa9d407666f400d3e37bba0af715429) ci: dependabot and labeler config (#4)
- [`98b6318ee`](https://github.com/RUTUJEKWIELKI/blabber/commit/98b6318ee50fbe3b20c284bfe7882277a9a4061d) docs: add PolyForm Shield LICENSE (#5)
- [`df2eef4de`](https://github.com/RUTUJEKWIELKI/blabber/commit/df2eef4de81ceab1cf4e308358053c61614cb810) ci: add labeler, CodeQL and stale workflows (#13)
- [`3419917c5`](https://github.com/RUTUJEKWIELKI/blabber/commit/3419917c542a9120e2d364d9a7d6e70009ad43f0) feat(web): make wallpapers opt-in and expand the desktop layout
- [`20f6c5b85`](https://github.com/RUTUJEKWIELKI/blabber/commit/20f6c5b85ccc7c51438bab2eadc5a2b06eb2bd8e) fix(ui): keep toast actions and localized close controls inside notifications
- [`c79cd0e9c`](https://github.com/RUTUJEKWIELKI/blabber/commit/c79cd0e9c31b9018aa2b63e8d5abd66d2659fe96) feat(web): replace Golden Gate with Strafes and add browser-local photo wallpapers
- [`8210481fd`](https://github.com/RUTUJEKWIELKI/blabber/commit/8210481fd668854da224c60b8e7d89f68757efef) Merge pull request #14 from RUTUJEKWIELKI/feat/optional-wallpaper-toasts
- [`045b89c3a`](https://github.com/RUTUJEKWIELKI/blabber/commit/045b89c3a2b5140763ad4a498389d1b030bb30db) Merge remote-tracking branch 'origin/master' into review/pr2
- [`9d537fe5d`](https://github.com/RUTUJEKWIELKI/blabber/commit/9d537fe5d72470c7cf72239b54ea1a7d486bd979) Protect populated legacy sessions and refresh only pnpm manager metadata
- [`83ab89c04`](https://github.com/RUTUJEKWIELKI/blabber/commit/83ab89c047ca337a73fba04f9da822fb2a0a6dd2) Keep PR's age exception scoped to the existing ioredis 6.2.0 lock entry
- [`1a5ab8e99`](https://github.com/RUTUJEKWIELKI/blabber/commit/1a5ab8e994d52d63f7ddf2ad160858c41d16e802) Explicitly skip optional Astryx setup prompts on clean installs
- [`58c89d12d`](https://github.com/RUTUJEKWIELKI/blabber/commit/58c89d12d3964f44d500c62bc5eea1caf2d58058) Merge pull request #2 from RUTUJEKWIELKI/fix/db-migrations-deps
- [`866fc38a0`](https://github.com/RUTUJEKWIELKI/blabber/commit/866fc38a07b1ea05093cc4a5a36096162388d087) docs: translate all project markdown to English
- [`51f11e0c1`](https://github.com/RUTUJEKWIELKI/blabber/commit/51f11e0c1b0f69a37a52cc6228c5a582bd581b8b) Merge pull request #15 from RUTUJEKWIELKI/docs/translate-markdown-english
- [`5587721c3`](https://github.com/RUTUJEKWIELKI/blabber/commit/5587721c32b52956e8d80c89144c2d58d4fbee53) chore: relicense under AGPL-3.0-only
- [`fe0a1ec74`](https://github.com/RUTUJEKWIELKI/blabber/commit/fe0a1ec741f319d4cd278df7607f8e82f1ae5525) Merge pull request #16 from RUTUJEKWIELKI/chore/license-agpl-3.0
- [`c4276014f`](https://github.com/RUTUJEKWIELKI/blabber/commit/c4276014fd77d0ea87e0b7c9370fc847212e9422) feat: configure Neon services, auth, Redis TLS SNI, and Vercel deployment
- [`8ef4f6ef4`](https://github.com/RUTUJEKWIELKI/blabber/commit/8ef4f6ef4cd849f78083097347d1daca8bc26884) docs: translate all project markdown to English
- [`d59419364`](https://github.com/RUTUJEKWIELKI/blabber/commit/d594193643009fb0516df385bfb17c9ac6b0e61f) Merge remote-tracking branch 'origin/docs/english-md' into feat/neon-vercel-setup
- [`10435a645`](https://github.com/RUTUJEKWIELKI/blabber/commit/10435a645fa48a7430d05fde0ae56fc5c11725cc) Merge pull request #17 from RUTUJEKWIELKI/feat/neon-vercel-setup
- [`01598ab70`](https://github.com/RUTUJEKWIELKI/blabber/commit/01598ab7074d901747c3a047789c1bfc2e827fdc) fix(db): run prisma generate in @blabber/db build for Turborepo/Vercel (#19)
- [`f96133ebc`](https://github.com/RUTUJEKWIELKI/blabber/commit/f96133ebc5401cea4fff172e6d79f216402441c5) Fix production auth and API routing on Vercel (#20)
- [`5a0239ce1`](https://github.com/RUTUJEKWIELKI/blabber/commit/5a0239ce1c5a942c94800c5e1e27e61d66f6f882) chore(ci): bump actions/setup-node from 4 to 7
- [`5c8b6257e`](https://github.com/RUTUJEKWIELKI/blabber/commit/5c8b6257e4ab94efdb6554fbf1eb5ede373ffc27) chore(ci): bump actions/checkout from 4 to 7
- [`1cdd265b8`](https://github.com/RUTUJEKWIELKI/blabber/commit/1cdd265b8075698bce199b47ff20796626e07f4b) chore(ci): bump actions/upload-artifact from 4 to 7
- [`5cf7f03b6`](https://github.com/RUTUJEKWIELKI/blabber/commit/5cf7f03b646ef19dcee0a980658e7f7b90df2e15) chore(ci): bump actions/cache from 4 to 6
- [`f23c6bf84`](https://github.com/RUTUJEKWIELKI/blabber/commit/f23c6bf84a2662f2f37d2d23860da1ae808a119b) chore(ci): bump pnpm/action-setup from 4 to 6
- [`bb7635e25`](https://github.com/RUTUJEKWIELKI/blabber/commit/bb7635e25e9d2eba6a4ccf74b7650ec88865c383) chore(deps): bump typescript from 6.0.3 to 7.0.2
- [`ac22982bd`](https://github.com/RUTUJEKWIELKI/blabber/commit/ac22982bd64e643367f4a4510568b6035c7f93c4) chore(deps): bump the minor-and-patch group across 1 directory with 13 updates

### 2026-12-16 (26)

- [`900d7f561`](https://github.com/RUTUJEKWIELKI/blabber/commit/900d7f5618e007c5ef5fd813eefd8d11c6910313) Integrate chore(ci): bump actions/setup-node from 4 to 7
- [`6a67f69b9`](https://github.com/RUTUJEKWIELKI/blabber/commit/6a67f69b96b27c4007e5fb51e3137d9585fb3e94) Integrate chore(ci): bump actions/checkout from 4 to 7
- [`e8f46f8bd`](https://github.com/RUTUJEKWIELKI/blabber/commit/e8f46f8bd8a70c30ab458d8af1e07762750fe1b8) Integrate chore(ci): bump actions/upload-artifact from 4 to 7
- [`0624c63c8`](https://github.com/RUTUJEKWIELKI/blabber/commit/0624c63c876d71b6c631a919999f8dd65828c1cf) Integrate chore(ci): bump actions/cache from 4 to 6
- [`aa4d4e45a`](https://github.com/RUTUJEKWIELKI/blabber/commit/aa4d4e45aa781f823c8b069def6d9a4831a1b987) Integrate chore(ci): bump pnpm/action-setup from 4 to 6
- [`9883dea16`](https://github.com/RUTUJEKWIELKI/blabber/commit/9883dea16df8d3a012f7a299e622aa7993cb9b69) Merge commit 'bb7635e25e9d2eba6a4ccf74b7650ec88865c383' into codex/combine-prs-6-21
- [`4be328d1d`](https://github.com/RUTUJEKWIELKI/blabber/commit/4be328d1d8b2837820bf97ce539b9ffa1976b2da) Combine dependency updates with TypeScript 7
- [`f34397ce0`](https://github.com/RUTUJEKWIELKI/blabber/commit/f34397ce09a2b61baba4c22546949ab8d2a5c0dd) Add bot API, improve feed ranking, and build incommon docs
- [`c62288aa3`](https://github.com/RUTUJEKWIELKI/blabber/commit/c62288aa3cfbb85cb21e94f7a6c09c5e9148c901) Keep the bot API documentation entirely in English
- [`356837012`](https://github.com/RUTUJEKWIELKI/blabber/commit/35683701277c9cff54cdab67ec0704c54cd86c24) Expand the English Fumadocs reference and integration guides
- [`fc73c7ebc`](https://github.com/RUTUJEKWIELKI/blabber/commit/fc73c7ebcdf6cdd68223a3cc36066ce00560e62b) docs: add a first-bot quickstart
- [`52c608eef`](https://github.com/RUTUJEKWIELKI/blabber/commit/52c608eef5b7768742cae23ae0e3042b85ff724c) docs: explain realtime transports and delivery checks
- [`b88fdf7c1`](https://github.com/RUTUJEKWIELKI/blabber/commit/b88fdf7c1b120cdddc6019f770039ac28f75788b) Merge commit '52c608e' into codex/combine-prs-6-21
- [`4fe4f2954`](https://github.com/RUTUJEKWIELKI/blabber/commit/4fe4f295471275118d0336a60a074fbe7274a56a) Merge pull request #22 from RUTUJEKWIELKI/codex/combine-prs-6-21
- [`3447ac863`](https://github.com/RUTUJEKWIELKI/blabber/commit/3447ac863155404490baaf1dab8543f128e5c8ad) Add incommon.js, delegated bot OAuth, and chat permission checks (#23)
- [`f0c417d32`](https://github.com/RUTUJEKWIELKI/blabber/commit/f0c417d320147ba70a71d2b95bcb27b37a2110fa) Redesign Appearance, settings, and profiles (#24)
- [`1a56d0809`](https://github.com/RUTUJEKWIELKI/blabber/commit/1a56d080991a6452725b207bf30241d4b27e7f54) Redesign the post composer and developer bot setup (#25)
- [`7fe562999`](https://github.com/RUTUJEKWIELKI/blabber/commit/7fe5629997667faa304b3a4e0e5ebfceb49b97b0) Publish Fumadocs routes and add the Bot API index (#26)
- [`3ac007fe6`](https://github.com/RUTUJEKWIELKI/blabber/commit/3ac007fe69051d0cef22b2ebab86fcaadf5b7b54) Fix deep-link reloads and docs index exports on Vercel (#27)
- [`2473510cb`](https://github.com/RUTUJEKWIELKI/blabber/commit/2473510cb16a61d30e735c932c78a3e408b816e9) Expand localization and redesign Personalize, Settings and shared controls (#28)
- [`07be8a81c`](https://github.com/RUTUJEKWIELKI/blabber/commit/07be8a81cba00fc2d3f69b37d0f981cf0871688f) Improve For You, domain proof, bot recovery, and self-hosting (#29)
- [`77c55c2b3`](https://github.com/RUTUJEKWIELKI/blabber/commit/77c55c2b33e4dac7cfd16cd2773ce0a304e62b53) Add separate bot accounts, private inboxes, invites and content safety (#30)
- [`1c03ea78f`](https://github.com/RUTUJEKWIELKI/blabber/commit/1c03ea78ff0df0fdeb07cf1a88b43afaf7f8c1dd) Add a standalone public status dashboard with automated history (#31)
- [`eefe37975`](https://github.com/RUTUJEKWIELKI/blabber/commit/eefe379753d228bdffd0547fc5e7c40987c7d736) P0: enforce post audiences and add isolated release checks (#32)
- [`2cac366d2`](https://github.com/RUTUJEKWIELKI/blabber/commit/2cac366d25dfa73eaf3a073e225b898ca5ef69ea) P1: safer publication retries, search and conversations (#33)
- [`ba68c8972`](https://github.com/RUTUJEKWIELKI/blabber/commit/ba68c89726151083d1320ec67c6dfd11a9aa3576) Improve first sessions, feed navigation, Ask and Spaces, and add offline For You evaluation (#38)

### 2026-12-17 (4)

- [`bbb588e84`](https://github.com/RUTUJEKWIELKI/blabber/commit/bbb588e84ef869d23527ffc168b1b71b9e37b6db) Add search to the compact language menu and refresh appearance settings (#39)
- [`b6a57c679`](https://github.com/RUTUJEKWIELKI/blabber/commit/b6a57c6799666358b17aeb4bad7b779b9ccef317) Simplify mobile navigation and settings hover, animate likes and bookmarks (#40)
- [`83a996299`](https://github.com/RUTUJEKWIELKI/blabber/commit/83a99629990dc317bdda7621e08972d7d705b523) Keep feed visibility queries independent of the offline ranking language column (#41)
- [`cb5d04e03`](https://github.com/RUTUJEKWIELKI/blabber/commit/cb5d04e03c3da228559fee2c0ae25166b3a64348) Harden database writes, migrations, and recovery (#43)

### 2026-12-18 (2)

- [`e6ae2ca56`](https://github.com/RUTUJEKWIELKI/blabber/commit/e6ae2ca5634974050f7199d572e5e1b7f89ed480) Polish interface motion and make posting and reactions feel faster (#42)
- [`b525886f1`](https://github.com/RUTUJEKWIELKI/blabber/commit/b525886f1c57c0a8f2a9890a404d19dc972cad0e) Introduce the Common Room and verify chat transport end to end (#44)

### 2026-12-21 (22)

- [`59fb3c113`](https://github.com/RUTUJEKWIELKI/blabber/commit/59fb3c113b697daaacc3429f05e63d062e31d098) Polish Home, profiles, and the responsive app UI (#45)
- [`e9b4559a1`](https://github.com/RUTUJEKWIELKI/blabber/commit/e9b4559a1e4cd8df8dbedb8ff63f418b9e9bb725) Add content controls, official updates, profile verification, and OAuth apps (#46)
- [`a2368341f`](https://github.com/RUTUJEKWIELKI/blabber/commit/a2368341fbcd2e7ef623fcf3ce9438abb242e355) Require consent for group and channel membership
- [`1cabb511f`](https://github.com/RUTUJEKWIELKI/blabber/commit/1cabb511fa71ff6e689e321598412ed177dc4d3a) Keep group invitation privacy available independently of chat settings
- [`306d47c83`](https://github.com/RUTUJEKWIELKI/blabber/commit/306d47c8378d7a76c87c593469fb4a2280e66c75) Polish conversation and invite layouts and introduce the native arcade
- [`a3c53a3d7`](https://github.com/RUTUJEKWIELKI/blabber/commit/a3c53a3d7924889629baa763fbb84e0b3f301894) Scope announcement assertions to the collapsed conversation banner
- [`ca4807ebb`](https://github.com/RUTUJEKWIELKI/blabber/commit/ca4807ebbc6a9c6e140d9d7a159e8152469913c8) Refine public share cards and correct browser regression checks
- [`3adf6a5fc`](https://github.com/RUTUJEKWIELKI/blabber/commit/3adf6a5fc5298f72b804c829a32431fde0de408a) Merge pull request #51 from RUTUJEKWIELKI/feature/chat-polish-and-arcade
- [`f288d3033`](https://github.com/RUTUJEKWIELKI/blabber/commit/f288d3033db2ff760130d8557c67d62e4f5d1516) Integrate master and exercise group invite privacy through account settings
- [`95e86a35d`](https://github.com/RUTUJEKWIELKI/blabber/commit/95e86a35d6f5c5967a8c24230d0ae1d7f120da70) Merge pull request #53 from RUTUJEKWIELKI/fix/group-invitation-consent
- [`e7b81ce36`](https://github.com/RUTUJEKWIELKI/blabber/commit/e7b81ce36495072cb51280edc02e5ee10b6070f5) Redesign the incommon landing around a product preview (#54)
- [`b06f77846`](https://github.com/RUTUJEKWIELKI/blabber/commit/b06f7784694946ccb70caf33eb04ca8334c4edf6) Polish the incommon landing after production review (#55)
- [`48527c18a`](https://github.com/RUTUJEKWIELKI/blabber/commit/48527c18a718b8d2b67335344ca89c4023f9b9bf) Retire the separate Neon Auth signup page (#56)
- [`3d83cf826`](https://github.com/RUTUJEKWIELKI/blabber/commit/3d83cf82656ae1fa7e0d3e26f8d38c8276dcdb4c) chore(deps): bump @babel/parser from 7.29.19 to 8.1.8 (#50)
- [`60755602b`](https://github.com/RUTUJEKWIELKI/blabber/commit/60755602b31265b3dc86c18a6802fa7b8f1881f6) chore(deps): bump @fastify/rate-limit from 10.3.0 to 11.3.0 (#49)
- [`92e06d3b6`](https://github.com/RUTUJEKWIELKI/blabber/commit/92e06d3b6d693d3ddd38537f02b0a9a13f627f4d) chore(deps): bump fumadocs-core from 16.20.4 to 17.0.2 (#48)
- [`814f305fc`](https://github.com/RUTUJEKWIELKI/blabber/commit/814f305fc33603714f6b9babd790b6901bc62bcc) Support light, dark and system themes on the public landing page (#59)
- [`a8e0b6ade`](https://github.com/RUTUJEKWIELKI/blabber/commit/a8e0b6ade0cad72455b94951c4513e04c91ea7be) Apply the remaining grouped dependency updates (#58)
- [`15b2be160`](https://github.com/RUTUJEKWIELKI/blabber/commit/15b2be160063202de4c6acac89483efe51086d59) Publish a machine-readable changelog (#61)
- [`f359c2578`](https://github.com/RUTUJEKWIELKI/blabber/commit/f359c25785f248266ed6248b5fa60cac68795f55) chore(deps): bump the minor-and-patch group across 1 directory with 6 updates (#60)
- [`5586f7388`](https://github.com/RUTUJEKWIELKI/blabber/commit/5586f738810e5e16c7581de92130234b65d60c61) Open the arcade to reviewed community game links (#52)
- [`5f1706dc7`](https://github.com/RUTUJEKWIELKI/blabber/commit/5f1706dc7cccc9e94f93493fddf655be6f47eb25) Combine inbox avatars, Stories editor, required username and Space deletion (#62-#65)

### 2026-12-22 (14)

- [`d3db2726a`](https://github.com/RUTUJEKWIELKI/blabber/commit/d3db2726a8d015c6b2033aa8ab860108143df7f8) Clean up abandoned uploads, reserve usernames, expand incommon.js to the full API
- [`fca2ec027`](https://github.com/RUTUJEKWIELKI/blabber/commit/fca2ec02744f5246f3f72ba80241eafd97c7c012) Restore landing headline ink hook and surface e2e failures in CI
- [`5cc103b67`](https://github.com/RUTUJEKWIELKI/blabber/commit/5cc103b6748e26f1e226b3627fd4703e37fd30c1) Security hardening S+M and fumadocs polish
- [`db40c88f3`](https://github.com/RUTUJEKWIELKI/blabber/commit/db40c88f32f49533057fae1afd62f094e48b991f) ci: pin actions/labeler to SHA
- [`c8d86556e`](https://github.com/RUTUJEKWIELKI/blabber/commit/c8d86556e1793b04c58cb58f001010ed9ed144e1) ci: pin actions/stale to SHA
- [`efa9d045a`](https://github.com/RUTUJEKWIELKI/blabber/commit/efa9d045a9a8748cd5a90c1a752353c6498090db) ci: CodeQL on all PRs, pin actions to SHAs
- [`5dcc952cf`](https://github.com/RUTUJEKWIELKI/blabber/commit/5dcc952cfbd977d4a2d3eb494c062e435d19813e) ci: pin actions to SHAs in status-history
- [`daeeb059e`](https://github.com/RUTUJEKWIELKI/blabber/commit/daeeb059ea2fe68ade8416890a12f11503175662) ci: pin actions to SHAs, add audit/dependency-review/gitleaks, CodeQL on PRs
- [`0c3028026`](https://github.com/RUTUJEKWIELKI/blabber/commit/0c302802656e6378ba4b17829895172cc02ee998) Fix red CI checks: step-up/2FA fixtures, presigned mediaUrl assertion, landing preview contrast, thread-reading geometry, CodeQL false positives
- [`fd291b76a`](https://github.com/RUTUJEKWIELKI/blabber/commit/fd291b76a12f16b0dce11d4851089611e65459fc) Use bare CodeQL suppression comments
- [`c45b8d3ef`](https://github.com/RUTUJEKWIELKI/blabber/commit/c45b8d3ef6ca1b9b5c05358f6fae448a65674805) Merge pull request #66 from RUTUJEKWIELKI/feature/combined-62-65
- [`0d54e0744`](https://github.com/RUTUJEKWIELKI/blabber/commit/0d54e0744e574e2f747459477c2afefa5bcfc39a) Restore deterministic stylesheet cascade ordering and protect asset cache (#67)
- [`bcdb692ee`](https://github.com/RUTUJEKWIELKI/blabber/commit/bcdb692eee2eb3a8804df1859236e78b14a41645) Harden access and realtime, optimize backend reads, and simplify mobile settings (#68)
- [`672785c57`](https://github.com/RUTUJEKWIELKI/blabber/commit/672785c57b51eb3eb467dddf948a0d798cce68ec) Correct mobile Command and offline retry regression assertions (#69)
