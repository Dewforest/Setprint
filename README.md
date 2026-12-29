# Setprint

See which exercises changed between two training blocks, how much a blank week affects the comparison, and what happened at the same weight.

[Explore the fictional log](https://dewforest.github.io/Setprint/) · [Local installation](https://dewforest.github.io/Setprint/install.html) · [Privacy](./privacy.html) · [Terms](./terms.html)

[Watch the 69-second walkthrough](https://dewforest.github.io/Setprint/Setprint.mp4) · [English captions](./Setprint.en.srt)

![Setprint on an invented twelve-week training log](screenshots/01-blocks.png)

## Try it in one minute

1. Start on **Work sets**. The example shows 149 → 200, a 34.2% increase. Select the striped October 26 week. The log contains no workouts there.
2. Choose **Per logged week**. The difference shrinks to 11.9% because the earlier block has five logged weeks and the recent block has six. Neither view tells us whether the athlete trained in that blank week.
3. Select **Bench Press** to isolate the tiles. The exercise rose from 7.8 to 10.7 recorded sets per logged week. Back Squat gained one set in total but declined by one set per logged week.
4. Open **At the same weight**. At 60 kg, mean bench reps went from 6.9 to 9.0 over 39 and 62 usable sets.
5. Choose **Volume**. Only 287 of 349 work sets have positive logged weight and recorded reps. Open **Inspect excluded sets** to see exactly what fell out. The November 23 week has two bench entries without rep counts.

All screenshots and example workouts are synthetic. The public site uses no Hevy credentials or account data.

## Local use with your Hevy account

Requires Node.js 22 or later. No dependency installation, cloud service, public callback, build or database is needed.

```sh
node --test
node server.mjs
```

Visit [the local app](http://127.0.0.1:8786/). Without server credentials it opens in sample mode. Stop with Ctrl+C before restarting it with OAuth enabled.

### Before connecting

Use a Hevy test application you are authorized to administer. The official [server-side flow](https://developers.hevy.com/authentication) requires a client ID and secret. A Hevy user account alone does not supply them. There are no shared app credentials in the distribution. Reviewers need their own approved test configuration or an authorized internal test app.

- In the [Developer Portal](https://developers.hevy.com/apps), register `http://127.0.0.1:8786/callback` exactly.
- Choose only **Read workouts and exercise history** (`read-workout`). No other permissions or webhooks. Permissions are fixed in the portal. Decline if the consent screen requests anything else.
- Supply `HEVY_CLIENT_ID` and `HEVY_CLIENT_SECRET` to the Node process locally. The [installation page](./install.html) has hidden prompts for Bash and Zsh. Never paste these values into a website, source file, recording, public issue or competition form. The organizer's dedicated public Client ID field accepts the ID only.
- Sign in on the **same computer and browser** through **Connect Hevy**. Confirm the read-only prompt and check for **Hevy snapshot** on return. No phone-to-computer tunnel or LAN binding is supported.
- Choose **Disconnect & clear** to remove the view, and revoke the application in Hevy under **Apps and AI plugins**. A new read requires another authorization flow.

Check [Hevy’s developer terms](https://developers.hevy.com/terms) before offering an integration to other users. This local installation is designed for one authorized user on a trusted computer.

## Reading the figures

- **Windows** use local Monday–Sunday calendar weeks, ending before the current incomplete week. Choose two blocks of four, six or eight weeks. Each session belongs to the local date of its start.
- **Work sets** include normal, drop and failure sets. Warm-ups are excluded. **Reps** includes recorded zeroes. **Volume** sums positive logged kilograms multiplied by available reps, then converts the result if pounds are selected. No inferred body mass, assistance adjustment or doubling for pairs of dumbbells.
- **Per logged week** uses one denominator per block across all exercises. It counts weeks with at least one usable set for the selected metric. Exercise rows use that same denominator. A dash means the corresponding value or comparison is unavailable. Totals and changes use unrounded values. Weekly bars always use totals.
- **At the same weight** pairs an exercise template and exact logged kilograms in both blocks, even after switching to pounds. Each mean divides all recorded reps by usable sets at the matched load. A change in recording conventions, exercise form or equipment can still affect these numbers.
- The local server reads recent [workout pages](https://developers.hevy.com/openapi.json) in order, ten records at a time, stopping at the first page past the window, the end, or 16 pages. Duplicate workout IDs are ignored. A truncated window or invalid dates suppress change claims. Missing weeks are marked, never silently filled.

## What runs where

The browser renders the chart using ES modules and SVG. The static preview never initiates OAuth. The local Node server binds to IPv4 loopback only, validates the Host and request origin, and uses an HTTP-only SameSite cookie with one-time state. Token exchange goes to Hevy. The only training API call is `GET /v1/workouts`.

The server ignores refresh credentials and profile details and sends only the reduced snapshot to the browser. There is no local database, account cache, analytics SDK, tracking pixel, model call, outbound webhook, training-data export or scheduled refresh. The snapshot is removed on leaving, local disconnect or expiry after 15 minutes. See [privacy](./privacy.html) for revocation and retention details.

## Verification

Run `node --test` for 11 deterministic tests. The OAuth tests use a fake upstream and a loopback server. They exercise state, replay rejection, grant exchange, bounded pagination, data minimization and error handling without contacting a Hevy account. A successful mock test cannot establish a live integration. Follow the local steps above for an authorized live check.

Setprint is an independent project. It does not diagnose, prescribe training or represent Hevy.
