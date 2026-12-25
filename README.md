# Golden Set

A swipe-to-hit 3D tennis game for iPhone, iPad and the browser. Plays in portrait or landscape and switches when you turn the device.

## How to play

| Do this | To |
|---|---|
| Flick up as the ring closes on the ball | Hit. Better timing gives a faster, more accurate shot |
| Tilt the flick left or right | Aim |
| Flick faster | Hit harder |
| Bend the flick | Curl the ball |
| Swipe down | Drop shot, or a lob when your rival is at the net |
| Touch, then flick up | Toss and serve |
| Tap the court | Move there yourself. Otherwise your player runs to the ball |

- **World Tour:** twelve rivals over four courts, each with its own surface: Rooftop Open (hard), Costa Classic (clay), The Lawns (grass) and Aurora Finals (carpet).
- **Quick match:** any rival, any court, four match lengths.
- **Rally:** hit targets until you have used three lives.
- **Lesson:** the controls, step by step.
- **Locker:** spend stars on training and kit.
- **Settings:** relaxed, standard or pro timing.

Progress is saved on the device. There are no accounts, ads, tracking or network calls.

## Test it in a browser

Every push to `main` runs the tests, plays the built game in a real browser, then publishes it to GitHub Pages.

One-time setup: **Settings > Pages > Source: GitHub Actions**, then re-run **Test and publish to Pages** from the Actions tab. For full screen on iPhone or iPad, open the page in Safari and choose Share > Add to Home Screen.

## Put it on TestFlight

This uses the same six secrets and the same private `Match-Secrets` repository as a Trio browser build. It reuses the distribution certificate stored there and never revokes one.

1. Under **Settings > Secrets and variables > Actions**, add `TEAMID`, `GH_PAT`, `FASTLANE_KEY_ID`, `FASTLANE_ISSUER_ID`, `FASTLANE_KEY` and `MATCH_PASSWORD`. GitHub cannot show saved secrets, so copy them from where you keep them.
2. Run **Actions > Build for TestFlight**. The first run registers the bundle ID `com.<TEAMID>.goldenset` and then stops.
3. In App Store Connect, choose **Apps > + > New App**, platform iOS, and pick that bundle ID. The name must be unique across the App Store. If "Golden Set" is taken, any variant works; the name under the icon stays the same.
4. Run **Build for TestFlight** again. It signs, builds and uploads.
5. In the app's TestFlight tab, add yourself to an internal testing group.

Later builds need only step 4. Build numbers go up by themselves; the version comes from `package.json`.

## Work on it

Needs Node 24.

```powershell
npm install
npm run dev        # also prints an address you can open on a phone on the same Wi-Fi
npm test           # rules, physics and scoring
npm run build
npm run smoke      # plays the built game by touch (first time: npx playwright install chromium)
npm run icons      # redraws the icons from art/icon.svg
```

`npm run balance` plays bots of four skill levels against every rival and prints win rates. It is a bash script, so on Windows run it in Git Bash.

- `src/sim`: the match itself (ball flight, footwork, rivals, scoring). Fixed steps, seeded, no graphics.
- `src/render`: draws the match with Three.js. Every model is built in code.
- `src/ui`, `src/input.ts`, `src/platform`: menus, flicks, sound, haptics and saving.
- `ios`: the app shell, made with Capacitor. After changing web code, `npm run ios:sync` copies it in; the workflows do this for you.
