# 16. The Pulse phone app

Written 2026-12-03. Keep this page current whenever the phone layout, the app project or the alerts change.

## 1. What it is, in one paragraph

The Pulse phone app (Android and iPhone) is **the same web app in a phone layout, inside a native frame**. There is one set of screens, in `apps/web`. On a screen up to 767 px wide the web app switches to a phone layout (bottom bar, bottom sheets, drop-downs). The native frame in `/mobile` (Capacitor) opens the live address `https://pulse.econz.cloud` and adds the things a browser cannot do: Google sign-in through the phone's browser, push alerts when the app is closed, the Android back button and links that open inside the app. The old Expo app (a second copy of every screen) was removed on 2 Dec 2026 and is **not** coming back: two copies of the screens can never stay in step.

## 2. How every change reaches the phone by itself

| What you change | Reaches phones | New app build needed? |
|---|---|---|
| Any screen, layout, colour, wording or rule in `apps/web` | At once, when the web app is deployed (the app loads the live site) | No |
| Anything in the API (rules, scores, mails, new endpoints) | At once, when the API is deployed (same API as the web) | No |
| Notification wording (`messages.ts`) | At once | No |
| The phone layout (`styles/mobile.css`, `app/navigation.ts`, `app/MobileNav.tsx`) | At once, with the web deploy | No |
| A new place in the menu (`app/navigation.ts`) | At once, on desktop and phone together | No |
| A new native feature: the web code calls a new plugin (`nativePlugin('...')`), a new permission, an icon or a splash picture, `mobile/capacitor.config.ts` | Only after a new app build is installed | **Yes** |

There is a check for the last row. Run it before every web deploy:

```bash
cd mobile && npm run check          # fails when the web code uses a native plugin the released app does not contain
cd mobile && npm run check -- --update    # run after you release a new app build, to record what it contains
```

A web change that only looks different or behaves differently never needs the check to pass differently; it only fails when native code is involved.

### 2a. How the phone app signs in with Google (and why it does not use the phone's account list)

Written 2026-12-03 after the first emulator test. The first design used the phone's own account list (Credential Manager through `@capacitor-firebase/authentication`). It failed on a phone whose Google Workspace account waits for the Workspace admin to approve the device: Google answers `DeviceManagementAdminPendingApproval`, the account list is empty, and Android keeps asking to add the account. That plugin was removed. The app now signs in through the phone's browser (Chrome Custom Tab, `@capacitor/browser`):

1. The app makes a one-time RSA key pair, keeps the private half and opens `https://pulse.econz.cloud/login?native_signin=1&state=...&key=<public half>` in the phone's browser.
2. That is the Pulse sign-in page, asking "Sign in to the Pulse app?". Since 2026-12-04 it waits for the person to press Continue with Google (owner's choice after review: otherwise any other app could open this page and start a sign-in unseen; the full fix is a verified Android App Link). It then goes to Google's account chooser (Firebase `signInWithRedirect`, safe because the auth domain is our own address; `startGoogleRedirect` / `finishGoogleRedirect` in `lib/firebase/client.ts`; a session flag stops a loop if the person cancels, and the button stays as a fallback). When Google sends the browser back, it locks the Google result with the public half (RSA-OAEP plus AES-GCM, `sealForApp`) and opens `cloud.econz.pulse://auth?state=...&p=...`. There is an "Open the Pulse app" button in case the phone does not follow the link by itself.
   **One tap (2026-12-14):** if that browser is already signed in to Pulse, the page shows **Continue as <name>** (or "Use a different account"). The browser gets a fresh Pulse session from `POST /auth/refresh`, seals it the same way (marked `pulse-session:`) and the app takes it in through the same call, with no Google screen. The tap must stay: without it another app could get a session unseen. These sign-ins write no login row in Access history.
   **From the signed-in browser:** Settings on an Android browser has **Open the app, signed in**. It opens `intent://auth?session=…;package=cloud.econz.pulse`, so only the Pulse app can receive it. The app takes it only while signed out. This needs no Google screen and no shared browser tab. Limit: a signed-out app accepts such a link from any source, so someone could send a link that signs a fresh install into their own account.
3. Android brings the app to the front (intent filter in `AndroidManifest.xml`), the app checks `state`, unlocks the result (`receiveHandover`), and signs in with the existing `POST /auth/google`. No server change. The domain rule (only `@econz.net`) is applied by the server as always.

Because only the app holds the private half, another app that also listens for the link cannot use what it receives. The key and the result live in `localStorage` for at most 10 minutes and are removed after use.

**Limit:** on a phone where the work account still waits for device approval, Android still sends every Google sign-in (also in the browser) to its "add account" step and the sign-in cannot finish. The fix is on the Workspace side: Admin console, Devices, Mobile and endpoints, Devices: approve the phone (or change the approval setting). This was seen on the Android emulator on 2026-12-03; employees' real phones that already use their work account are expected to be fine.

**IDs for the Workspace admin (fixed; they do not change when the app is updated):**
- Google sign-in OAuth client ID (the one Pulse uses on laptops and in the app, checked in Firebase on 2026-12-04): `430674734301-ph45lsvh54n16esmf5956otvc9vc5a87.apps.googleusercontent.com`. To trust it: Admin console, Security, Access and data control, API controls, Manage third-party app access, Configure new app, search the client ID, choose Trusted.
- Android app: package `cloud.econz.pulse`, signing certificate SHA-256 `97:DA:DF:72:1C:01:66:8F:82:85:8E:4D:F4:C7:02:84:28:61:3A:35:6E:07:47:AC:06:0D:94:A0:23:67:C8:D3` (SHA-1 `85:F6:57:E6:25:F7:75:5B:53:6D:EE:D4:18:5D:B2:84:05:61:D0:97`). It stays the same for every update signed with `pulse-upload.jks`. If the app is later published through Google Play with Play App Signing, Google's signing certificate replaces it (once).
- Trusting the client ID does not approve a phone: a phone waiting for device approval is approved separately under Devices, Mobile and endpoints.

### Why a person may still not see a change

- They have the screen open already. The web app shows its "A new version of Pulse is ready" note, as in a browser.
- They are offline. The app shows its own "Pulse cannot be reached" page (`mobile/www/offline.html`).

## 3. Building screens that stay right on a phone

The phone layout is **one style sheet and a few shared parts**, so new screens mostly need nothing. Follow these:

1. **Menu places live only in `apps/web/src/app/navigation.ts`.** The desktop sidebar, the phone bottom bar (the four places with the lowest `tabRank` that the person can see) and the More sheet are all drawn from it. Never add a second menu.
2. **Pop-ups**: use `<Popup>` or any element with `role="dialog" aria-modal="true"`. On a phone `mobile.css` draws it as a bottom sheet automatically.
3. **Pick lists**: use `NeuSelect` (and the shared pickers). On a phone they open as a sheet from the bottom, full width.
4. **Several buttons that do one job** (like the old row of sort buttons) become one drop-down on a phone: see `components/ui/SortBar.tsx` (it uses `useIsMobile()`).
5. **Number tiles**: use `<StatTile>`. Phones show them two across.
6. **Tables** turn into cards on a phone (see 10). Do not make the page itself wider than the screen.
7. **Fields** are 16 px on a phone (an iPhone zooms the page for anything smaller). Buttons and icon buttons are at least 44 px high. Do not set smaller sizes with inline styles.
8. **Phone only or desktop only behaviour in code** goes through `useIsMobile()` (`lib/useIsMobile.ts`). Its breakpoint (767 px) must equal the one in `mobile.css`.
9. **Native only behaviour** goes through `lib/native/platform.ts` (`isNativeApp()`, `nativePlugin()`), so a browser skips it.
10. **Tables become cards on a phone by themselves** (`lib/usePhoneTables.ts`, run from `Shell.tsx`, styled in `mobile.css`): every `<table>` row turns into a card with its column titles in small letters; the first cell is the card title. The header turns into a "Sort by" strip. If a table must stay a real table, give it `data-table="keep"`. Pages that already have a `SortBar` hide that strip (the `data-sortbar` attribute). Small add-forms (`flex-wrap` with `neu-input` boxes) put each box on its own row on a phone.
11. Check every new screen at **390 x 844**: `cd apps/web && PULSE_URL=... PULSE_REFRESH_TOKEN=... npm run check:mobile` (see the header of `apps/web/scripts/mobile-check.mjs`). It fails when a page is wider than the screen or the phone layout is not on.

## 4. The files

| File | Job |
|---|---|
| `apps/web/src/styles/mobile.css` | The whole phone layout (loaded last in `main.tsx`) |
| `apps/web/src/app/navigation.ts` | The one list of menu places |
| `apps/web/src/app/Shell.tsx` | Draws the sidebar layout, or on a phone the top bar, the page and the bottom bar |
| `apps/web/src/app/MobileNav.tsx` | Bottom bar and the More sheet (profile, Viewing as, what waits for you, more places, Settings, All features, leave, Report a bug, Sign out) |
| `apps/web/src/lib/useIsMobile.ts` | One definition of a phone-sized screen |
| `apps/web/src/lib/native/platform.ts` | Is this the phone app; get a native plugin |
| `apps/web/src/lib/native/nativeApp.ts` | Back button, links, status bar, push registration, tap on an alert |
| `apps/web/src/app/NativeBridge.tsx` | Starts the above inside the router |
| `apps/web/src/lib/firebase/client.ts` | Google sign-in with the Firebase pop-up (used in a browser, and by the page the app opens in the phone's browser) |
| `apps/web/src/lib/native/browserSignIn.ts` | The phone app's Google sign-in: opens the phone's browser, gets the locked answer back through the link `cloud.econz.pulse://auth` (see 2a) |
| `apps/web/public/manifest.webmanifest` | Lets a phone browser add Pulse to the home screen (no app needed) |
| `mobile/` | The Capacitor project (**not** an npm workspace, not in the production images): `capacitor.config.ts`, `android/`, `www/offline.html`, `resources/` (icon and splash), `scripts/` |
| `apps/api/src/notifications/push/device-push.service.ts` | Sends alerts to phones through Firebase Cloud Messaging |
| `apps/api/prisma/migrations/20261203000000_phone_app_push` | Table `device_push_tokens` (one row per phone) |

Routes added to the API: `POST /api/v1/notifications/devices` (a phone registers), `POST /api/v1/notifications/devices/unregister` (signing out), and `POST .../web-push/test` now also sends to phones. Viewers may call them (`common/view-only.ts`). Every alert that goes to browsers (`WebPushService`) now also goes to phones (`DevicePushService`) from the same place in `notifications.service.ts`; the same per-person "push" opt-out applies.

## 5. One-time setup (the owner, outside the code)

These need accounts and consoles; none of it is in the repository.

### 5.1 Firebase (project `testing-sujeeth`, the one Google sign-in already uses)

1. Firebase console, Project settings, **Add app, Android**: package name `cloud.econz.pulse`. Add the **SHA-1 and SHA-256** fingerprints of every key the app is signed with: your debug key, the upload key, and later the Play App Signing key (Play Console, App integrity). Download `google-services.json` and put it in `mobile/android/app/` (it is in `.gitignore` on purpose).
   Done on 2026-12-03 for the debug key of the build computer (SHA-1 and SHA-256, added through the Firebase Management API with `gcloud auth print-access-token`; `google-services.json` was then downloaded again so it contains the Android sign-in entry). **The upload key and the Play App Signing key each need the same step before store builds can sign in**; after adding a fingerprint always download `google-services.json` again.
2. Authentication, Sign-in method: Google is already on. Nothing else to switch on.
3. **Add app, iOS**: bundle id `cloud.econz.pulse`. Download `GoogleService-Info.plist` into `mobile/ios/App/App/` (also ignored by git).
4. For iPhone alerts: Apple Developer account, create an **APNs Auth Key (.p8)**, and upload it in Firebase, Project settings, Cloud Messaging, Apple app configuration.
5. The API must be allowed to send messages. Grant the API's runtime service account the role **Firebase Cloud Messaging API Admin** (`roles/firebasecloudmessaging.admin`) and make sure the "Firebase Cloud Messaging API (V1)" is enabled. Find the account with `gcloud run services describe taskapp-api --region us-central1 --format="value(spec.template.spec.serviceAccountName)"`. (Not tried: this is the documented requirement; confirm with the test alert in 7.)

### 5.2 Build the Android app

On a computer with Node 22 or newer, **Android Studio** (it brings the Android SDK and a JDK):

```bash
cd mobile
npm install
npm run sync            # copies the settings into android/
npm run open:android    # opens Android Studio: Run for a test phone, or Build, Generate Signed Bundle for the store
```

**Java version:** this project builds with **JDK 21** (Gradle 8.14 cannot run on the Java 25 that newer Android Studio versions bundle; the error is "Unsupported class file major version 69"). Set `JAVA_HOME` to a JDK 21 and `ANDROID_HOME` to the SDK, then from `mobile/android` run `./gradlew assembleDebug` to get `app/build/outputs/apk/debug/app-debug.apk`. The first build on 2026-12-03 took about 4 minutes and ran on the Android emulator (Android 37): the app opens the live login page with the phone layout.

#### Releasing a new build (signed APK and Play bundle)

The upload key is `mobile/android/pulse-upload.jks`, its passwords are in `mobile/android/keystore.properties`. Both are git-ignored and exist **only on the computer that built the first release: copy them to a safe place (a password manager or the company drive) today.** Without that key a new version cannot be signed as an update of the old one on Google Play (Google can reset an upload key, but it takes days).

```bash
cd mobile
npm run check                    # must pass; if it asks for a new build, that is expected for native changes
npx cap sync android             # NO PULSE_APP_URL set, so the app points to https://pulse.econz.cloud
cd android
export JAVA_HOME="<path to JDK 21>" ANDROID_HOME="$LOCALAPPDATA/Android/Sdk"
./gradlew assembleRelease bundleRelease -PpulseVersionCode=2 -PpulseVersionName=1.0.1
#  app/build/outputs/apk/release/app-release.apk   -> install by hand on any phone
#  app/build/outputs/bundle/release/app-release.aab -> upload to Google Play
cd .. && npm run check -- --update   # records which native parts this build contains
```

**Settings > Profile > "Download Android app"** gives every signed-in person the APK from `apps/web/public/downloads/Pulse.apk` (served as a download by `public/serve.json`). After each new release copy the new `app-release.apk` over that file, then deploy the web app, so the button always hands out the latest build. The button is hidden inside the phone app itself.

**Release log:** 1.0.0 (code 1, 2026-12-03) first build. 1.0.1 (code 2, 2026-12-04): icon in the app's own logo blue (#2f5bff to #3b82f6, was the darker #1d4ed8) with the colour filling the whole icon shape (`npm run icons` now also runs `make-icons.py --fix-adaptive`).

**Gradle:** this project needs Gradle 8.14.x with the Android plugin 8.13. On 2026-12-03 at 16:51 the wrapper (`android/gradle/wrapper/gradle-wrapper.properties`) was changed to Gradle 9.7.1, probably by Android Studio's upgrade prompt, and `./gradlew` stopped working ("removed in Gradle 9.6.0"). It was set back to `gradle-8.14.3-all.zip` on 2026-12-04. Say no to Android Studio's Gradle upgrade until the Android plugin is upgraded with it.

**Raise `pulseVersionCode` by one for every release** (Google Play refuses a number it has seen). `mobile/dist/` (git-ignored) holds the copies of the first release: `Pulse-1.0.0-release.apk` and `.aab`.

A native build is only needed when a native part changes (a new plugin, the icon, the permissions). Web and API changes reach the installed app by themselves (section 2).

#### Getting the app onto real phones

**A. By hand, today (no store):** copy `Pulse-1.0.0-release.apk` to the phone (cable, Drive, e-mail), open it, allow "Install unknown apps" for that file manager or browser when asked. Or with a cable and USB debugging on: `adb install -r Pulse-1.0.0-release.apk`. A later APK signed with the same key installs over the old one. A work phone managed by the company may block this: use B.

**B. Google Play internal testing (the proper way for the whole company), done by the owner:**
1. Create a Google Play Console developer account at play.google.com/console (one-time USD 25 fee; it needs the owner's identity, so it cannot be done by anyone else). An organisation account asks for a D-U-N-S number; a personal one has a stricter testing rule (12 testers for 14 days before public release). Internal testing is not affected by it.
2. Create the app: name Pulse, default language, App, Free. Package name is fixed in the bundle: `cloud.econz.pulse`.
3. Testing > Internal testing > Create release > upload `Pulse-1.0.0-release.aab`. Accept **Play App Signing** (Google keeps the real signing key; our `.jks` is only the upload key).
4. Testers: create a list with the company e-mail addresses (Google accounts). They get an opt-in link, install from the Play Store, and receive updates there.
5. Fill the required forms (App content): privacy policy link (draft text in section 9), Data safety (collects name, e-mail, photo, device push token, task content; encrypted in transit; not shared), app access (a work Google account is needed: give Google a test account or say sign-in is limited to @econz.net), ads: none, target audience: adults.
6. After Play App Signing is on, copy the **App signing key SHA-1 and SHA-256** (Setup > App signing) into Firebase (Project settings > Your apps > cloud.econz.pulse > Add fingerprint), so push alerts and Google services accept the store build.
7. For a closed company-only app, **Managed Google Play** (a private app in the Google Workspace admin console: Apps > Web and mobile apps > Add private app) is an alternative that needs no public listing.

#### Check before each release
Phone layout (`npm run check:mobile` in apps/web with the real pages), `npm run check` here, and the list in section 7 on a real phone.

### 5.3 Build the iPhone app (needs a Mac)

```bash
cd mobile
npm install
npm run add:ios         # once, on the Mac
npm run icons:ios
npm run sync
npm run open:ios        # Xcode
```

In Xcode: set the Team, add the capabilities **Push Notifications** and **Background Modes, Remote notifications**, and add `GoogleService-Info.plist` to the App target. Distribute with **TestFlight**, or as a custom app through Apple Business Manager. An Apple Developer Program account is required.

### 5.4 Links that open inside the app (optional)

Android: add `https://pulse.econz.cloud/.well-known/assetlinks.json` (a file in `apps/web/public/.well-known/`) listing the app's SHA-256 fingerprint. The app already asks for these links (`AndroidManifest.xml`); until the file exists they open in the browser. iPhone: Associated Domains `applinks:pulse.econz.cloud` and an `apple-app-site-association` file. Without it nothing breaks.

## 6. Deploying the backend part

- The migration `20261203000000_phone_app_push` is additive (one new table). The API container applies it at start, like every migration. Take the usual database backup first.
- Add the dated entry to `apps/api/src/assistant/updates.content.ts` on the day you deploy (the feature guide and assistant knowledge already describe the phone app).
- After the deploy, send the test alert from a phone: Settings, Notifications, Send Test Notification (inside the app it says "Test alert sent to your phone."). If it says no alert reached the phone: check 5.1 step 5 and the API error logs for `Phone push`.

## 7. Check list for a real phone (nothing here was possible to run on the build computer)

1. Sign in with Google from the app (the phone's browser opens with the Pulse sign-in page, you choose your work account, and Pulse opens again signed in).
2. The bottom bar and the More sheet open; Viewing as changes the role; Sign out works.
3. A pop-up (for example Filters, a task action, Leave) rises from the bottom and closes with the X, a tap outside, and the Android back button.
4. Start the clock on a task, close the app, open it again: the task still runs (it runs on the server).
5. Turn the phone sideways and back: no sheet is left behind.
6. Receive an alert with the app closed; tap it: the right page opens.
7. Switch off the data connection: "Pulse cannot be reached"; switch it on, Try again.
8. Light and dark mode of the phone: Pulse stays light (the dark theme is off for now), the status bar text stays readable.
9. A phone with a notch or a gesture bar: nothing hides under it.

## 8. What was verified, and what was not

- Verified on 2026-12-03 on the Android emulator (Android 37): the debug and the signed release build install and open the live site with the phone layout, safe areas under the status and gesture bars, the Android back button closes a sheet, the bottom bar and bottom sheets, and the browser hand-back sign-in with a test token. Every page was checked at 390 px (all roles: employee, manager, head, viewer, admin) and the misaligned cards, chips and rows found were fixed.
- Verified here: the web phone layout in a browser at 390 px with real data (read-only copy of live, writes blocked); web, API and shared packages type-check; API tests (including the new push service and the Viewer rules); `mobile` installs, `npx cap add android` and `npx cap sync` work, and `npm run check` passes.
- **Not verified: the whole Google sign-in end to end (the emulator's Google account waits for the admin's device approval, see 2a; try it on a real phone after the web deploy), receiving a push alert on a real phone, how smooth the animations feel (an emulator cannot judge that), and anything on an iPhone.** Expect small fixes when the first real phone is tried.

## 9. Draft privacy policy text (for the owner to review, not published)

Pulse is the task and timesheet app of Econz. It is for Econz staff who sign in with their @econz.net Google account. The app shows the Pulse website inside a phone app and stores nothing else on the phone than the sign-in and the choices you make in the app. What Pulse keeps on its servers: your name, work e-mail, profile picture, the tasks, time entries, notes, calls and scores you or your colleagues enter, and the code your phone gives Pulse to send alerts. It is used only to run Pulse for Econz and to send you alerts about your work. It is sent over encrypted connections, is not sold, shown to advertisers or shared outside Econz and its service providers (Google Cloud hosts it). Ask the Pulse owner at Econz to see or delete your data. This text needs the company's name, address, contact e-mail and a public web page before Google Play will accept it.
