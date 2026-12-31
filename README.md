# Save It With Dot | Plugin v1.2.0

Send an Instagram reel to [@saveitwithdot](https://www.instagram.com/saveitwithdot/) with an optional note. The plugin connects your private library to Dot through the hosted Cloudflare service. Live delivery uses the `reel.saved` event without Gmail or scheduled checks.

## Connect your library

1. Open the [plugin ZIP](./save-it-with-dot-public.zip) and choose **Download raw file**. GitHub's **Code > Download ZIP** packages the whole branch and includes extra files.
2. Upload the plugin in a ChatGPT workspace that allows custom plugins.
3. In the same browser, open [Save It With Dot](https://save-it-with-dot.tonghezhang0.workers.dev/). Send the generated pairing message to @saveitwithdot on Instagram. Return to ChatGPT and authorize access to your library.
4. In a private Dot chat, send **Start live reel delivery with Save It With Dot.** Wait for confirmation. This requires access to Dot event tasks.
5. Share a new reel with a note. If you also use Gmail delivery, pause that task after confirming the plugin works to avoid duplicates.

## What Dot can see

Dot can search captions and personal notes, browse older saves, and use the available links, captions and notes. It cannot watch the video through this plugin. To stop live delivery, pause the event task in Dot or disconnect the plugin.

## Source

This branch contains the plugin manifest, OAuth connection settings, icon, onboarding skill and upload package. The [main branch](https://github.com/tonghezhang0-debug/save-it-with-dot/tree/main) contains the backend and tests. Changing this branch does not deploy the service.
