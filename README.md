# GainPath — Workout Tracker

**A free workout tracker that suggests your next weight and keeps every workout on your phone.** No account, no ads, no subscription.

🔗 **[Open the app](https://shihatsu1.github.io/gainpath)** · [Lifting guides](https://shihatsu1.github.io/gainpath/guides/) · [Privacy](https://shihatsu1.github.io/gainpath/privacy.html) · [Changelog](CHANGELOG.md)

If it's been useful to you, consider [☕ supporting development via PayPal](https://www.paypal.com/donate/?business=jed.mangubat@me.com).

<img src="images/screenshots/onboarding.png" width="200" alt="First-run setup — language, first name and sex"> <img src="images/screenshots/home.png" width="200" alt="Train tab — pick a day from your split"> <img src="images/screenshots/rest-timer.png" width="200" alt="Rest timer with a form cue and the next set's target"> <img src="images/screenshots/progress.png" width="200" alt="Climb tab — estimated 1RM chart for a lift">

---

## ✨ What's new in v2.17.0

- **See every angle in 3D.** More than 500 exercises now show a moving 3D figure. Open How to do it and tap Turn and zoom to look at it from any side.
- **180 new exercises.** Such as the trap bar deadlift and the wide-grip pull-up, plus a Mobility group with stretches. Exercises you made yourself stay as they are.
- **Safer first weights.** Lifts you entered at setup no longer give far too much weight on small exercises. A lighter day is now one day, about 10% lighter with a third fewer sets.
- **Smoother workouts.** The exercise screen fits without scrolling, timed holds count down and log themselves at zero, supersets end with a rest, and you can play Plate Stack while you rest.
- **Days and PRs on one screen.** With 40 badges to earn.

## Features

**Training**
- Every split day starts with the big lifts and covers each muscle fully.
- Six built-in splits: PPL / Upper-Lower, Bro Split, Alternating Legs/Push/Pull, Upper / Lower, Push / Pull / Legs, Full Body. You can also build your own program.
- A weekly target you can change in Settings; past weeks keep the target they had.
- Edit any day before or during a workout: reorder (by dragging or with buttons), swap, add or delete exercises with Undo, and link supersets and circuits, which end with a normal rest.
- A 1,239-exercise library, each with an illustrated guide, form cues and step-by-step instructions; 206 pictures were redrawn to match the app’s person, background and style.
- A Mobility group with 32 stretches and movements, timed or by repetitions, without weights or records.
- Custom exercises for anything not in the library; yours always win over a built-in of the same name.
- English, Japanese and Korean, exercise names included; the first setup opens in your phone's language.
- Privacy: a switch in Settings → Privacy turns the anonymous usage counts off (Global Privacy Control is honoured), and exercise text loads only in your language.
- Home has one "Start" button for the suggested day, and a compact streak card until your first full week.

**Weights**
- For a new lift in estimate mode, starting weights use related logged lifts or a known lift entered at setup when no usable related history can source the exercise, then fall back to your body weight, sex and experience. Known lifts never push an exercise without its own strength ratio above its normal start. A first Machine chest press can use logged bench press strength within the estimate’s supported range.
- After each exercise you rate how many reps you had left, and the app suggests your next weight. That suggestion is always a tap to apply or dismiss. The upward pre-fill below happens automatically and has Undo.
- It suggests easing back after a break, pre-fills only a higher weight with Undo for a lift last done 4 weeks or more ago when related lifts logged within 28 days show a strength gap beyond 15% and the last normal effort rating allows it, and proposes a small step down after two failure ratings in a row. An active day-plan weight takes priority and lasts until you next log a work set for that exercise.
- Every proposed weight snaps to the plates, dumbbells and kettlebells your gym has (Settings → My gym).
- When a key lift drops or three workouts in a row feel too hard, it offers a deload: one day of workouts about 10% lighter, rounded down to your gear, with about a third fewer sets.
- Plate calculator, machine base weights, warm-up sets, and straight or pyramid sets.
- Switch between kg and lbs anytime. Values are rounded to 0.1; switching back restores them exactly where the conversion is unambiguous.

**During a workout**
- One-tap set logging, with thumb-sized steppers to adjust the weight; plate calculator and delete sit behind each set's "…" button.
- Exercise pictures and written steps open from the "How to do it" button, so the sets stay on screen during a workout. Matched exercises can show TalktoFit 3D three-panel stills, 24-frame demos and an optional "Turn and zoom" 3D viewer (cached on first view); other lifts play a 12-frame demo, loop evenly spaced panels, or stay still when uneven. Tap the loop button to see all three poses side by side. With reduced motion on they stay still; the demos keep the button for all three poses.
- Rest timer with sound, vibration, form tips and a preview of the next set.
- Optional Plate Stack game on the rest screen to pass the time between sets without affecting the timer.
- Timed holds for planks and carries that count down from your last time and log themselves at zero (pause to continue, log or reset; change the time in steps of 10 seconds behind "…"), drop sets, notes that remind you next time, and a keep-screen-awake option.

**Progress**
- Charts of estimated 1RM, top weight and volume, plus muscle-group balance and body weight.
- 1RM estimates count a single as the weight lifted and ignore sets above 12 reps.
- Automatic PRs with their full history, and 40 achievement badges.
- Dated progress photos on Climb → Body. They stay on your phone and aren't in backups, so save the ones you want to keep to your photo library.
- A workout calendar that lets you edit or delete past sessions.
- A weekly streak that pauses for planned rest.
- A monthly PDF report and a shareable session card.

**Your data**
- Everything is stored on your device, with a second verified copy in IndexedDB.
- A failed save shows an alert with a one-tap backup, and iPhone Safari users are warned about its 7-day data wipe and how to avoid it.
- JSON and CSV export, backup to Files or iCloud Drive, restore on any device with undo, and backup reminders you can schedule.
- Settings → Privacy lists exactly what leaves your device. Your training data stays on your device unless you choose to share it.
- English, 日本語 and 한국어.
- Optional Apple Watch workout start and end through Shortcuts (may not work on iOS 27).
- Optional Apple Health workout saving in the iPhone app, no Shortcut needed; heart rate and calories Health recorded are shown with your workout, never stored or estimated.
- Optional Apple Watch app with the iPhone app: log sets, timed holds, first-time weights, machine empty weights, rest, rate, pause, cancel and finish from the wrist, or start a training day while GainPath is open on the iPhone.
- Optional two-way sync of body measurements with Apple Health in the iPhone app: weight, body fat, BMI, lean mass, waist and height. Profile shows the latest of each with its date.

## Getting started

1. Open [shihatsu1.github.io/gainpath](https://shihatsu1.github.io/gainpath).
2. Answer three quick setup screens.
3. Pick a day, log your sets, and finish.

**On iPhone, add it to your Home Screen:** in Safari tap Share → **Add to Home Screen** → **Add**. Safari deletes a website's data after 7 days without a visit, but an installed app is exempt. Your existing workouts carry over.

## Tech

Plain HTML, CSS and JavaScript (`index.html` plus `js/`) with no framework, no build step and no server for your data. The only network call it makes on its own is anonymous usage counts to a small Cloudflare Worker (`analytics-worker/`); [Privacy](https://shihatsu1.github.io/gainpath/privacy.html) lists exactly what is sent. It uses [Chart.js](https://chartjs.org), [jsPDF](https://parall.ax/products/jspdf) and [EmailJS](https://emailjs.com) for feedback (self-hosted in `vendor/` and loaded only when needed), and self-hosted [Tabler Icons](https://tabler.io/icons).

## Contributing

Found a bug or have an idea? Use Settings → Send feedback in the app, or [open an issue](https://github.com/shihatsu1/gainpath/issues).

## License

MIT
