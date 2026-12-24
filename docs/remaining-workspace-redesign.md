# Remaining workspace redesign

This update builds on the integrated workspace (#74) and settings workspace (#77).
It does not include the experimental E2EE drafts (#75/#76). It does not enable
new OAuth providers, change authorization policies, or require schema migrations.

## Coverage

- Discovery: Friends, Ask, Common Ground, Daily, Local and custom feeds; compact
  mobile view switches, real requests and controls, clear loading/error states.
- Community: Boards, Events, Projects, Time Capsule, Common and Play; collection
  shelves, calendar agendas, task lanes, mailbox and responsive game controls.
- Creator and reader: Studio metrics from actual data, Media gallery and local
  file preview, thread/article outline, discussions and tag navigation.
- Developer and moderation: permission-scoped administration, app and OAuth
  registration, bot identity and inbox; no new credential privileges.
- Live and status: real room and waiting states, call controls, permission
  cancellation, local visit-only health measurements rather than synthetic uptime.
- Public: account entry and recovery, help, maintenance/errors and offline,
  plus the Fumadocs layout.
- Shared: nested modal scroll/focus coordination, responsive dialog body and
  fixed actions, debounced person and post pickers, directional menu spacing,
  reaction controls, loading/empty/error states, advisory offline banner.

## Verification notes

Local Chromium with test fixtures covered the major screens in light and dark
themes, multiple locales, and 320, 390, 768 and desktop widths. The signed-in
integration matrix on a disposable migrated PostgreSQL instance and local
Fastify server covered 19 routes at 390 and 1440 pixels; registration,
onboarding and sign-in return navigation worked. That integration matrix was
run before the final presentation-only corrections; focused regressions were
rerun after them. All test identities and metrics were isolated from production.

The docs build generated all 90 static pages. The i18n audit verifies repository
key coverage and newly added localized control copy. The repository has six full
locale dictionaries and 20 partial public-entry dictionaries; this update does
not claim to translate every legacy signed-in sentence into all 26 languages.

Remote OAuth providers, real mail delivery, multi-device live calls, browser
hardware permission flows on actual phones, and the complete cross-browser CI
suite require separate verification. Status history reflects only observations
from the current visit. Media preferences fail closed on database read errors
instead of allowing incorrect defaults to be saved. No production data was
modified.
