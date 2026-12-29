# Testing a Flutter desktop app

How a Flutter app that ships for macOS is tested, which framework owns which layer, and what each layer cannot
see. Read it when a TRD's `platform` holds `macos`, or before proposing any test tooling for a desktop app. Written
from AODex Studio (owner decision, 2026-12-29). Windows and Linux are at the end.

**Look before you propose.** Search the project for `integration_test/`, `tool/*smoke*` and `tool/appium*` first. Extend
the suites that are there. A desktop suite that nothing runs is easy to miss, and has been proposed again from scratch.

## The layers

Put a test in the lowest layer that can catch the fault.

| Layer | Framework | Proves | Cannot see | Runs |
|---|---|---|---|---|
| 1. Logic and screens | `flutter_test` | every screen state, message and rule | the real app: build flavor, plugins, windows | every PR |
| 2. App code with its real local service, no window | `flutter_test` against a temporary service | connecting, starting, stopping, crashes, version differences | anything drawn | every PR that touches the app or the protocol |
| 3. Inside the real app | `integration_test -d macos` | whole user flows in the built app | menu bar, quit and relaunch, system dialogs | every PR that touches the app |
| 4. From outside the app | Appium Mac2 (Apple's XCTest underneath) | menu bar, quit and relaunch, permission prompts, accessibility labels | app state that has no label | every PR once it is stable on the runner, nightly until then |
| 5. The finished download | shell checks, then a short Appium run | signature, notarization, opening on a clean Mac, first launch, update | logic | every release |

- **Layers 1 to 3 gate. Layer 4 is advisory** until it has been stable on the CI runner.
- An app with no local service has no layer 2.
- A service written in another language keeps its own tests in its own repository, packaging and signing included.
- Real accounts, real agents and large model downloads are a short manual check before each release.

## Which tool, and which not

- **Appium Mac2, not a hand-written XCUITest target.** It drives the same XCTest, and needs no extra Xcode target in a
  project Flutter generates.
- **Patrol is for iOS, iPadOS, Android and web.** Its macOS support was alpha when last checked (2026-10-23). Check
  again before using it for desktop.
- **Maestro does not drive macOS or Flutter desktop.** A `platform: [macos]` artifact has no `tests.maestro`.

## Where the files live

```
<package>/
  test/                         layer 1
  test_<service>/               layer 2, outside test/ so a plain `flutter test` skips it
  integration_test/<app>/       layer 3, with its harness in support/
  tool/<app>_smoke.sh           runs layer 3 with a temporary service
  tool/appium_mac/              layer 4: run.sh, specs/, pinned package.json and lockfile
  tool/release_check/           layer 5
  tool/lib/                     the temporary service, shared by layers 2 to 4
```

## Rules

1. **Nothing of the person's is touched.** Every run has its own service, data folder, socket and preferences in a
   temporary folder, and a stand-in for any agent or account. The harness refuses a socket outside that folder; it never
   falls back to the default one. Processes are stopped by exact pid, never by name.
2. **No test seam in `lib/`.** Layer 3 uses provider overrides in `integration_test/`. Layer 4 uses a debug-only entry
   point outside `lib/` that refuses to start in a release build.
3. **Cover the way people really start.** If the app works without an account, the flows run without one. A suite that
   only signs in as a made-up user does not cover it.
4. **Find elements by label, title or value, never by coordinates.** A control Appium cannot find is usually one that
   VoiceOver cannot name either: fix the label.
5. **Layers 3 and 4 save a screenshot per step**, so a failed run can be looked at.
6. **A new flow lands with its layer 3 test,** and the suite runs before anybody is asked to walk through a build.
7. **Say what did not run.** A layer blocked by a missing prerequisite is reported as not run, never as passed.

## What is known to bite on macOS

- `integration_test` has no `takeScreenshot` on macOS. Capture the render view's layer instead.
- A hidden or covered window stops drawing, and a pump then hangs until the timeout. The harness has to force frames.
- `pumpAndSettle` never returns while a stream or a blinking cursor is live. Use a bounded "pump until".
- `appFlavor` is the Xcode scheme's name, so its case can differ from the `--flavor` argument. Only a real build shows it.
- Flutter builds its macOS accessibility tree only when asked. In AODex Studio's debug build `ensureSemantics()` was not
  enough; the app delegate also had to post `NSApplicationDidChangeAccessibilityEnhancedUserInterfaceNotification`.
  Whether XCTest turns the tree on by itself, and so whether a release build can be driven, is not proven.
- Appium Mac2 needs a logged-in desktop, Xcode's first launch done, Automation Mode without a password
  (`automationmodetool enable-automationmode-without-authentication`, without `sudo`: it refuses to run as root), and Accessibility for Xcode Helper and
  WebDriverAgentRunner. These are the owner's to grant: check them before building, name the missing one and its fix, and
  never run `sudo` or change the privacy settings from a script.
- Appium's element click answers success on a Flutter widget and sends nothing. Find the element by its label, then send
  `macos: click` with its `elementId` and the middle of its size: a real mouse click. Native menus take the element click.
- Until a suite has run in full once, its selectors are guesses. Run it before you count on it.
- A test build that shares its bundle id with an installed copy also shares its preferences. Refuse to run while that
  copy is open.
- Building in a checkout replaces the app and the service binary there. Build in another worktree while somebody is
  using them.

## Not settled

- Appium Mac2 on GitHub's hosted macOS runners has not been tried. If it is not reliable there it needs a Mac of our own,
  such as the pre-granted macOS image in `docs/PROPOSAL-pr-review.md` (desktop drivers, questions Q4 and Q5).
- Windows and Linux: layers 1 to 3 are the same with `-d windows` or `-d linux`. Layer 4 has no chosen driver. The same
  proposal lists the candidates.

## AODex Studio, the worked example

State on 2026-12-29, in `aodex/flutter`:

| Layer | Command | State |
|---|---|---|
| 1 | `flutter test --dart-define=AODEX_EDITION=studio test/src/edition/ test/src/features/studio/` | in CI |
| 2 | `tool/studio_node_test.sh <aocore-node repo>` | by hand |
| 3 | `tool/studio_smoke.sh <aocore-node repo>` | 10 cases, by hand, signed in only |
| 4 | `tool/appium_mac/run.sh <aocore-node repo>` | 2 specs, both passing on a developer's Mac (first full run 2026-12-29) |
| 5 | none yet | to build |

To add in layer 3, without an account: first launch and adding a project; asking a question and seeing who gets it and
whether it leaves the Mac; allowing and denying an edit; a missing folder, a stopped Node and a Node that is too old;
starting, stopping and restarting the Node. In layer 4: stopping the Node from the menu bar, and quitting with the Node
left running.
