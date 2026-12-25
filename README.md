# Golden Set

A 3D tennis game for iPhone, iPad and the browser. Plays in portrait or landscape and switches when you turn the device.

## How to play

Left thumb on the stick, right thumb on the shots.

| Do this | To |
|---|---|
| Drag anywhere on the left | Run |
| Hold a shot button | Wind up. Your feet set and the stick now aims |
| Let go as the ring closes on the ball | Hit. Better timing gives a faster, more accurate shot. Early drags the ball across your body, late leaks it wide |
| Watch the circle where you aim | It shows where a clean hit lands. Pink means part of it is out |
| Hold for longer | Hit harder |
| Swipe from the middle toward a button | Play that shot without looking down |
| Press, then let go as the ring closes | Toss and serve. The stick picks the corner |

| Shot | What it does |
|---|---|
| Topspin | Dips into the court and kicks up. The safe choice |
| Flat | Fastest, lowest over the net, easiest to miss |
| Slice | Floats, then stays low. Buys time and draws errors |
| Lob | Over a rival at the net |
| Drop | Barely clears the net |

On a keyboard: WASD or arrows to run, K or Space for topspin, I lob, J slice, L flat, M drop.

- **World Tour:** twelve rivals over four courts, each with its own surface: Rooftop Open (hard), Costa Classic (clay), The Lawns (grass) and Aurora Finals (carpet).
- **Quick match:** any rival, any court, four match lengths.
- **Rally:** hit targets until you have used three lives.
- **Lesson:** the controls, step by step.
- **Locker:** spend stars on training and kit.
- **Settings:** three difficulty levels, automatic running, and swapped sides for the controls.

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
- `art/players`: how the players are made. `bake.py` turns MakeHuman's base body into the two files in `public/players`, and `npm run stills` photographs them for the portraits and the crowd.
- `src/ui`, `src/controls.ts`, `src/platform`: menus, joystick and shots, sound, haptics and saving.
- `ios`: the app shell, made with Capacitor. After changing web code, `npm run ios:sync` copies it in; the workflows do this for you.

## Credits

Player bodies start from the [MakeHuman](https://github.com/makehumancommunity/makehuman) base mesh, released under CC0. The kit, hair, faces, courts and crowd are made in this repository.
