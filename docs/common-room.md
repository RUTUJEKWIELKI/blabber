# Common Room: responsive product direction

Incommon should feel like a place to pick up a conversation, not a stream to consume. Keep Following and For You as distinct tools, retain privacy and ranking rules, and give group spaces, questions, direct messages, drafts, and saved posts a stable address.

## Research behind the choices

- In a [Bluesky feature-request discussion](https://www.reddit.com/r/BlueskySocial/comments/1gw1582/what_feature_do_you_guys_want_most/), people mentioned saving, editing, inline translation, mute and block controls. Another [discussion](https://www.reddit.com/r/BlueskySocial/comments/1irm8t6/) asked for organizing saves and richer messages. These are qualitative requests, not a representative survey or claims about current Bluesky features.
- Bluesky's [Starter Packs](https://bsky.social/about/blog/06-26-2024-starter-packs) show another way to organize discovery around people and feeds. Incommon already has Following, Ask, and Spaces, so give those a consistent home rather than copying the exact feature.
- A [Messenger discussion](https://www.reddit.com/r/facebookmessenger/comments/zax0jj/is_there_a_way_to_view_my_first_unread_message/) describes the problem of reopening a conversation at the newest message instead of resuming. Use a visible unread filter and keep scroll position stable while the reader catches up. The jump button returns to the live edge; a first-unread anchor is separate work.
- Check responsive reflow and keyboard access against [WCAG 2.2](https://www.w3.org/TR/wcag/), not against one desktop screenshot.

## Principles for implementation

1. **One purposeful visual motif.** The home header reads like a community noticeboard. The conversation stamp and paper rules carry across the inbox and loading state. No stock hero art, simulated progress, decorative gradients, fake activity, or disjoint sets of cards.
2. **Navigation has a reason to be visible.** A phone gets a labeled bottom bar; a tablet gets the normal rail and more reading space. Wide screens add the reference shelf for Bookmarks, Drafts, and your profile. Suggestions and trends remain available without dominating the page.
3. **Carry the same work across screens.** The inbox is a list on narrow screens and shows the thread alongside it when enough space is available. If a floating mini window cannot fit, explain why and open the same real conversation instead. Honor keyboard and reduced-motion preferences.
4. **Do not translate identity or content.** Translate labels, errors, empty states and assistive text, not user names or posts. Maintain dictionary parity for new copy across all 26 supported languages. Twenty languages still use the entry dictionary for older screens; the audit does not claim that those older screens are fully translated.
5. **Cover real transport boundaries.** The app's chat notifications and 1:1 call signals use SSE with a polling fallback; media uses WebRTC. LiveKit uses its own signaling service. Do not add a competing generic WebSocket server just to increase transport coverage.

Future work: add a first-unread anchor, finish older localized surfaces, and measure whether people can find a space, return to a draft, or reply to a message without using search.

### Expanding beyond Home

Explore opens with the existing community directory, grouped by what members can do there. The ranked tabs are still available below, and saved tabs and Quiet still work. Bookmarks, Drafts, and Notifications share the same restrained room heading. Filter controls in Notifications reflow instead of clipping the final options on narrow screens.

The next layer uses the same room language for the sign-in form, profile identity, settings chapters and the drafting desk. Keep edit and viewer-preview paths separate, preserve existing visibility badges and confirmations, and keep navigation choices visible without truncating important translated labels.
