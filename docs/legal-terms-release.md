# Approving terms and community guidelines

These two documents are review drafts for **incommon.rocks**, not enforceable terms for every installation. `reviewedOn` records the copy review; a null `effectiveOn` means no approval date. Publishing the draft must not force assent, imply acceptance by browsing, change registration eligibility or silently replace a contract. The reader ships 26 language versions. Check each published translation against the source, including its scope, qualifications, section order and link destinations. Rendering a language or passing a parity check is not legal translation review.

## Release gate for the operator

- **Identify the service provider.** Confirm the public legal name, business/service address and monitored electronic contact that may be published. Determine which registrations or other disclosures apply. A repository username, an example email, the author of a commit or a hosting vendor is not the service provider. Do not copy private contact details out of account records.
- **Decide eligibility.** Confirm the jurisdictions served, minimum age, any parental-authorisation process, and what the product can enforce. The optional date field's age check does not verify age. A data-protection consent threshold is not automatically a contractual minimum age.
- **Establish accessible contact routes.** Test an account-free point of contact for general service complaints and illegal-content notices separately from data-rights requests and moderation appeals. Identify who handles each, languages, acknowledgement, how to file, what is needed and when responses are due. Define an urgent child-safety escalation. Do not direct notices to social posts, the FAQ, a public GitHub issue or a discretionary security-reporting inbox.
- **Review moderation and remedies.** Document reasons, notices, the role of automated rules and human reviewers, reversals, accessible appeals and applicable external options. Ensure an illegal-content notice can identify the location and explain the issue, with a good-faith statement and appropriate contact details where required. Do not solicit copies of abusive or intimate material. Test as a guest, an ordinary signed-in user and a suspended user.
- **Confirm the commercial and operational terms.** Check actual paid offers, if any, technical requirements, contractual start/end, consumer protections, content licence scope/duration and hosting needs, account and content deletion, backups, changes and advance notice. Document complaint handling and withdrawals where applicable. Do not import generic warranty waivers, forced arbitration, fake service levels or unlimited data licences.
- **Approve and preserve the version.** Obtain operator and jurisdiction-specific legal review, set an explicit effective date only after sign-off, change the reader’s deliberate draft-only state and its release regression test in that reviewed publication PR, archive every approved language version, arrange notice in advance where needed, and keep an accessible, saveable copy available before signup. Keep any future terms acceptance separate from nonessential cookie consent. Record approver, version, notices and test results outside this public document.

## Behavior checked against the product

- Post reporting: `packages/api/src/routers/post.ts` (`report`) and `e2e/report.spec.ts`. Requires a session; reason and optional context attach to the original post. This is not a general, account-free notice mechanism.
- Moderation and appeals: `docs/admin.md`, `apps/web/src/routes/_auth/admin.tsx`, `apps/web/src/components/account/appeal-form.tsx`. Ordinary/suspended signed-in users see the appeals form and their decisions; staff have separate tools. It is not a substitute for general complaints.
- Account state: `docs/account.md`, `packages/api/src/lib/account.ts` and `packages/api/src/routers/account.ts`. Deactivation and deletion are distinct. Thirty days is the grace interval for cancellation, not a backup retention schedule or guarantee of erasure on a particular date.
- Content checks: `packages/auth/src/content-policy.ts` and `docs/admin.md`. Limited automated matching for text and link fields is not a classifier of all private images or verified age assurance.
- Age input: `apps/web/src/components/sign-up-form.tsx`. Do not infer the final operator age policy from a client-side age check on an optional value.

## Official starting points for review

Applicability depends on the operator, service, markets and users. These are review sources, not a certification of compliance.

- [EU Digital Services Act](https://eur-lex.europa.eu/eli/reg/2022/2065): check recipient contact (Article 12), plain-language terms (14), notice-and-action (16) and reasons for restrictions (17). Check platform classification, Article 19 and any applicable internal complaints, dispute resolution and minors' safeguards before promising processes.
- [Polish Act on the Provision of Electronic Services, official text](https://eli.gov.pl/api/acts/DU/2024/1513/text.html): where applicable, check identification and contact (Article 5) and the scope, accessibility, contract and complaints provisions (Article 8), including subsequent amendments.
- [EU General Data Protection Regulation](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/): Article 8 specifically addresses children's consent in connection with Article 6(1)(a); do not conflate this with contractual capacity or a general account age.
