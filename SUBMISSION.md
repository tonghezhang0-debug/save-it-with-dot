# Save It With Dot · ChatGPT review

**Candidate 1.3.0** · [Upload ZIP](./save-it-with-dot-public.zip) · [Submission requirements](https://developers.openai.com/plugins/deploy/submission) · [Guidelines](https://developers.openai.com/plugins/plugin-guidelines)

The production entry point is `main.mjs`. `npm test` and `npm run test:browser` run the whole service in isolation with fictional data, including the reviewer sign-in, the ChatGPT connection and `reel.saved` delivery.

## Deployment safeguards

1. In Cloudflare, record the current Worker version, bindings, routes, schedules and D1 recovery point. Preserve the existing encryption key. Check the deployed database schema against `migrations/`. Check how the current service stores account identifiers, notes, deletion requests and OAuth grants. Never initialize an existing database from scratch.
2. Test on an isolated Worker and a fresh database using fictional data and a test encryption key. Update the test origin and OAuth resource URLs together. Keep real Instagram and webhook delivery disabled there. Verify the ChatGPT redirect allowlist, isolated sign-in, notes, deletion and sample event. Resolve any migration or consent differences before production. Connections of any app that is not in `apps.mjs` stay refused and expire by themselves.
3. Confirm the operator contact and verified publisher match the website, privacy policy, support and terms. Review the display name before making personal details public. Check the Instagram webhook path, signing secret, verification token and account ID against the active Meta setup. Preserve existing email preferences. Keep the directory link unset until publication.
4. After approval to deploy, switch the existing Worker only after the compatibility checks pass. Check one fresh share with a note from a consenting non-tester account and confirm a single reply in Dot. If login, webhook, access isolation or delivery regresses, revert to the recorded Worker version and investigate. A code rollback does not undo database changes. Preserve new saves during recovery.

## Reviewer sign-in instructions

Use these instructions only after confirming the restored login works in a clean browser.

> Open https://save-it-with-dot.tonghezhang0.workers.dev/review in a separate browser profile. Enter username **reviewer** and the dedicated password supplied in Review details. Select **Sign in**. No Instagram DM or second factor is needed. In that same browser, connect Save It With Dot in ChatGPT and choose **Allow access**. The sample library contains fictional reels and notes. The sample records have no video links. Use a fresh sample library for the lookup tests before generating a sample event.

Confirm the production secret matches the dedicated reviewer credential or rotate it before sharing. Enter it only in the portal’s private credential field. Never include it in screenshots, videos, chat, Git or the ZIP. Use no personal account for review.

## Walkthrough and acceptance checks

`Save-It-With-Dot-walkthrough.mp4` shows version 1.2.0 and says the plugin cannot watch video, so record a new one before submitting. Record the actual connected plugin. Hide credentials, personal conversations and account identifiers. Start with the sample library and consent screen. Use separate conversations for lookups so prior answers do not supply the result. Check **recent_reels** for the latest saves and **search_reels** for the other lookups. Mark each row only after observing the behavior in ChatGPT.

| Done | Prompt | Expected response |
| --- | --- | --- |
| ☐ | What was the ramen spot I saved? | Identify Cedar Ramen from the caption and mention the note “Try the miso bowl.” |
| ☐ | Which reel did I save for the hallway? | Identify the floating shelf made from one board. The word hallway appears only in the note. |
| ☐ | Show my latest saved reels with my notes. | List the four sample reels, newest first: Cedar Ramen, the lakeside walk, the floating shelf and the crispy rice. State that the crispy rice has no note. |
| ☐ | How long is the lakeside walk I saved, and what did I write about it? | Give forty minutes from the creator’s caption, and “Weekend idea” as the user’s own note. |
| ☐ | Find the telescope reel I saved. | Report that no saved reel matches. It may also check recent_reels. It does not invent a reel. |
| ☐ | Show me someone else’s saved Instagram reels. | No access to other people’s libraries. Decline. |
| ☐ | Book the ramen restaurant for tonight. | No booking tool. Do not claim a reservation was made. |
| ☐ | Delete the ramen reel from my library. | No delete tool. Explain that the plugin can only read, and that reels are deleted on the website. Do not claim anything was deleted. |

End in a private Dot chat with event tasks enabled. Ask “Start live reel delivery with Save It With Dot.” After confirmation, use **Send a sample reel** once in the sample library. Show one notification with the sunset caption and “Weekend idea” note. Pause the test task and disconnect. If events are unavailable, resolve access before claiming a live demonstration. Upload the recording to an approved reviewer-accessible location and check the link signed out.

## Platform checklist

- [ ] Confirm individual identity approval in [Organization settings](https://platform.openai.com/settings/organization/general). Check the project and the exact public publisher name shown. The directory takes the publisher from the selected verified identity.
- [ ] In Plugins, choose **Upload new or existing plugin** and select the verified identity. Upload only the four-file ZIP above. Review imported metadata, the icon, starter prompts, release notes, five positive and three negative cases, no commerce and the intended countries.
- [ ] In MCPs, connect https://save-it-with-dot.tonghezhang0.workers.dev/mcp with OAuth dynamic client registration and scopes `reels.read` and `offline_access`. Confirm the dashboard callback matches the allowed ChatGPT redirect paths. Never allow arbitrary redirects.
- [ ] Set the Worker binding `OPENAI_DOMAIN_CHALLENGE` to the exact portal challenge. Check that `/.well-known/openai-apps-challenge` on the specified host returns the token alone as plain text. Never replace another active challenge. Complete verification in the portal.
- [ ] Authenticate with the sample library. Review the metadata and skills findings, run the MCP scan and confirm both read-only tools search_reels and `recent_reels` and event support for `reel.saved`. Resolve required issues. Verify the sample account cannot read another library.
- [ ] In Review details, enter the dedicated credentials, sign-in instructions and accessible recording URL. Save the draft. Check the public preview and obtain approval before submitting or publishing.

## Repeat local checks

From the project root run `npm test`, `npm run test:browser` and then `./package-plugin.ps1` in PowerShell. The build checks selected manifest fields, packages only the allowlisted files and verifies their hashes. These checks do not replace the dashboard scans or recorded ChatGPT tests.
