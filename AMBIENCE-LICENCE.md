# Lucknow POV — Cafe Ambience Audio Manifest

Downloaded/processed: 2027-01-01. All loops: 90s, MP3 112kbps stereo 44.1kHz,
seamless loop (last 4s crossfaded into head), loudness-normalized to approx
-30 LUFS integrated (ambience sits under music). Each file 1,261,027 bytes
(~1.2MB). Measured: cafe-murmur -30.06 LUFS / -8.67 dBTP,
lakeside-terrace -30.14 LUFS / -10.06 dBTP, emerald-evening -29.77 LUFS /
-13.51 dBTP.

## Source licence (all files)

All source recordings are from **Mixkit** (Envato) under the **Mixkit Sound
Effects Free License**: free for commercial and non-commercial projects,
including websites; no attribution required (credit appreciated); modification
allowed; do not redistribute the raw sound on its own as stock, do not claim
authorship, do not register with a rights-management/Content ID service.
Licence page: https://mixkit.co/license/ (Sound Effects Free License section).
Downloaded 2027-01-01, no account needed. Keep this manifest in the repo as
licence proof; a footer credit line "Ambience sounds via Mixkit" is optional
good manners.

Note on sources not used: Freesound CC0 cafe recordings exist (e.g.
"Coffee Shop Sounds 2" by buzzatsea, CC0) but Freesound requires login to
download the original file, so they were skipped per brief. Pixabay cafe
ambience exists under the Pixabay Content License; Mixkit was used because
its files download directly with a clear per-library SFX licence.

## Files

### cafe-murmur.mp3 — default / Indian-Mediterranean + Parisian moods
- Source: "Restaurant crowd talking ambience", Mixkit SFX #444
  https://mixkit.co/free-sound-effects/download/444/
- Edit: 90s segment, loop crossfade, loudnorm -30 LUFS.
- Character: cafe crowd murmur, cups/dishes in the room, no intelligible
  single conversation dominating. The core "inside the cafe" bed.

### lakeside-terrace.mp3 — Italian blue/white / lakeside mood
- Sources: Mixkit #444 restaurant crowd (lower, low-passed) +
  "Water flowing ambience loop" Mixkit #3126
  https://mixkit.co/free-sound-effects/download/3126/ +
  "Birds in forest loop" Mixkit #1239
  https://mixkit.co/free-sound-effects/download/1239/
- Edit: layered mix (murmur foreground-soft, water under, birds sparse/low),
  90s loop crossfade, loudnorm -30 LUFS.
- Character: terrace table by the water — cutlery/murmur near, lake and
  birds behind.

### emerald-evening.mp3 — Emerald mood
- Sources: Mixkit #444 restaurant crowd (low-passed 1.4kHz, quieter, reads
  as a hushed lounge room tone) + "Summer crickets loop" Mixkit #1788
  https://mixkit.co/free-sound-effects/download/1788/ (very low)
- Edit: layered mix, 90s loop crossfade, loudnorm -30 LUFS.
- Character: evening lounge — muffled room, faint night insects outside the
  arched window.

Raw source previews are in `raw/` (mixkit-444/3126/1239/1788.mp3) for
re-mixing; do not ship raw/ to production, ship only the three loops.

## Mood mapping

| Mood | Ambience file | Feel |
|---|---|---|
| Indian-Mediterranean (default) | cafe-murmur.mp3 | warm busy cafe |
| Parisian | cafe-murmur.mp3 | bistro murmur (same bed, theme carries the difference) |
| Italian blue/white / lakeside | lakeside-terrace.mp3 | terrace, water, birds |
| Emerald | emerald-evening.mp3 | quiet evening lounge |

On mood switch, crossfade ambience files over ~1.5-2s (never hard-cut);
keep the same playback position feel by fading, not restarting abruptly.

## Mix levels (ambience vs music)

- Files are pre-normalized to ~-30 LUFS so the player can treat volume 1.0
  as "correct under music". Suggested defaults if music is at volume 0.8:
  ambience volume 0.5-0.7 (murmur clearly present but words unintelligible),
  lakeside 0.6, emerald 0.45.
- Ambience-only mode (music off): raise ambience to 0.9-1.0.
- Duck ambience by ~30% while any modal/form is open? Optional; simpler to
  leave steady. Never let ambience peak above music: true-peak capped -3dBTP
  in the files themselves.

## Player UX notes (impeccable + Emil design-eng + daisyUI)

Direction: the header is Experience mode (visitor is inside the cafe), the
directory below is Operate mode — player chrome must recede, one quiet pill,
no competing panels. Alien's brief wins over any generic pattern.

- **Tap-to-play only.** Browsers block autoplay with sound; the first tap on
  play is the "enter the cafe" moment. Label it honestly (e.g. "Enter cafe"
  / play icon + "Cafe sounds"), never fake-playing state.
- **Separate toggles:** music and ambience are independent layers. One pill,
  daisyUI `join` grouping: play/pause `btn btn-circle btn-sm`, track name,
  next `btn btn-ghost btn-sm btn-circle`, ambience `toggle toggle-sm`
  (label "Ambience"), mood button adjacent. Volume via `range range-xs`
  only if space allows; on mobile prefer tap targets >=40px and drop the
  slider before shrinking buttons.
- **Fades, not cuts (audio + visual):** ambience fades in over 1.2-2s on
  play (ease-out gain ramp via WebAudio `linearRampToValueAtTime` or
  `setTargetAtTime`), fades out 0.6-1s on pause. Mood switch crossfades
  audio 1.5-2s and header scene with a soft blur-bridge crossfade
  (Emil: blur masks imperfect crossfades; `filter: blur(2px)` mid-transition,
  exact properties, no `transition: all`).
- **Press feedback:** `transform: scale(0.97)` on `:active`, transition
  `transform 160ms ease-out`; entrances from `scale(0.95)` + opacity, never
  `scale(0)`. Interruptible CSS transitions, not keyframes, for toggles.
- **State honesty:** icon reflects real audio state (playing/paused/loading);
  if a file fails to load, show muted state, don't spin forever. Persist
  mood + ambience on/off + volumes in localStorage; do not persist
  "playing" across reloads (autoplay policy + user intent).
- **Reduced motion / data:** respect `prefers-reduced-motion` for header
  parallax; ambience files are ~1.3MB each — lazy-load only the active
  mood's file on first play, preload others only after first interaction.
  Pause ambience when tab hidden (`visibilitychange`) and resume on return
  only if it was playing.
- **Accessibility:** aria-labels on every icon button, `aria-pressed` on
  toggles, visible focus ring from the active daisyUI theme tokens; player
  never covers modals (z-index below modal, or fade pill out while a modal
  is open).
- **Theme tokens:** pill uses daisyUI semantic colors (`bg-base-100/80`,
  `text-base-content`, `btn-primary` accents) so mood themes restyle it for
  free; backdrop-blur + soft shadow, no gradients.
