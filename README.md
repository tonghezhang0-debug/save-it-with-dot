# Save It With Dot

Send Instagram reels to [@saveitwithdot](https://www.instagram.com/saveitwithdot/) with a note. Dot, the assistant in ChatGPT, watches each one, answers your note, and finds it again when you ask.

Live site: https://save-it-with-dot.tonghezhang0.workers.dev/

## How it works

1. The site shows a line such as `sign me in K7QM-4XRP`. Sending it as a DM links that Instagram account to the browser. The same step opens an existing library in another browser.
2. Instagram calls `/webhook` for every DM. Links, captions and notes are encrypted and stored in Cloudflare D1.
3. ChatGPT connects to `/mcp` with OAuth, as a plugin. It can call `search_reels` and `recent_reels`, and subscribe to one event, `reel.saved`.
4. When a reel is saved, the event reaches the chat that subscribed. Dot opens the link, watches the reel and answers the note there.

| File | What it does |
| --- | --- |
| `main.mjs` | Entry point and the five-minute cron |
| `apps.mjs` | Which AI apps may connect, by exact callback address |
| `webhook.mjs` | Instagram messages, sign-in lines, saving |
| `push.mjs` | Sends new reels to Dot, with retries |
| `mcp.mjs` | The tools ChatGPT and Dot can call |
| `oauth.mjs` | App sign-in and consent |
| `site.mjs`, `views.mjs`, `public/` | The website |
| `store.mjs`, `search.mjs`, `shares.mjs` | Database, encryption, search, reading Instagram shares |
| `migrations/` | Database schema |
| `save-it-with-dot/` | The plugin package. `package-plugin.ps1` checks it and builds `save-it-with-dot-public.zip` |

## Run it on your computer

Needs Node.js 24 or later.

```
npm ci
npm run dev
```

Open http://localhost:8787. The terminal stands in for Instagram: paste the sign-in line there, or type `reel Cedar Ramen | try the miso`. Everything is made up and disappears when you stop it.

```
npm test                # logic, website, plugin, migration
npm run test:browser    # the same flows in installed Edge or Chrome
```

## Deploy

```
npm run migrate         # only when migrations/ changed; run before deploying
npm run deploy
```

Secrets live in Cloudflare: `DATA_KEY`, `META_SECRET`, `VERIFY_TOKEN`, `REVIEW_PASSWORD` and `OPENAI_DOMAIN_CHALLENGE`. Never regenerate `DATA_KEY`, because every saved reel is encrypted with it.

## The plugin

To try it, open [ChatGPT Plugins](https://chatgpt.com/plugins), select the plus button, choose **Add custom MCP server**, and paste `https://save-it-with-dot.tonghezhang0.workers.dev/mcp` with OAuth. Then send Dot the message on the site's [Connect Dot](https://save-it-with-dot.tonghezhang0.workers.dev/chatgpt#new-reels) page.

After changing anything in `save-it-with-dot/`, run `./package-plugin.ps1` in PowerShell to check it and rebuild the ZIP. Submitting it to OpenAI's directory is described in [SUBMISSION.md](SUBMISSION.md). Once it is listed, set `PUBLIC_PLUGIN_URL` in `wrangler.toml` to its page and the site links there.

## Limits

- The service stores and sends the link, caption and note, never the video. Dot opens the link itself, so private or removed reels may not play. Instagram sometimes sends no caption.
- OpenAI documents events as arriving in the chat that subscribed. The setup message asks for a separate task per reel, but that is up to Dot.
- A separate note is matched if it replies to the reel, or arrives within a minute of exactly one reel. Dot gets the note only if it arrives within a few seconds of the reel, so type it in the share box.
- This is not end-to-end encrypted. The inbox operator can read DMs and controls the key.
- Until Meta grants the app Advanced Access, only people with a role on it may be able to use it.
