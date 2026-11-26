# Nyxwave

A small synthwave music maker for Windows. Draw or play simple melodies, drop in chords, beats and your own sounds, and watch every voice flow across the screen as a glowing line. Made for people who find FL Studio too much.

**Download:** [Nyxwave.exe](https://github.com/Loseless02/Nyxwave/releases/latest): a single portable exe for Windows 10/11 (it uses the built-in WebView2). Nothing to install.

## What it does

- **Two views.** *Piano* is a classic piano roll (sounding notes glow while the song plays, so you can follow the rhythm). *Lines* turns every voice into a line that glides into the next note like a sine wave and leaves a fading trail, over a synthwave backdrop (striped sun, a grid that rolls on the beat, stars on the hats, a bass glow, sparks on new notes). *Auto* shows piano while stopped and lines while playing.
- **Shape the lines.** In the lines view you can't add notes, only reshape them: drag a line up or down, drag a bend left or right to move where the note changes, drag empty space to pan, `Ctrl` + wheel to zoom. Edits glide into place.
- **Piano-roll editing.** Click to place a note and keep holding to drag it into place. Drag notes to move them, pull the right edge to stretch them, Shift-drag to copy, Ctrl-drag to box-select, right-click to delete, `Ctrl+A` / `Ctrl+D` / `Delete` for selections. The flowing lines only appear while the song plays.
- **Loop recording.** Press **Kayıt**: a four-beat count-in, then a short loop keeps repeating while whatever you play is quantized and written in, so you hear it on the next pass. Switch to another channel while it runs to layer the next part. Each pass is one undo step.
- **Play it live, or draw it first.** Your computer keyboard plays a piano laid out like a real one: white keys on `A…İ` continuing on `Z…`, black keys on `W E T Y U O P Ü` (Turkish Q). `↑` and `↓` change the octave, and numpad `1–9` play the drum pads. You can also click the on-screen piano or plug in a MIDI keyboard.
- **No wrong notes.** "Gamda kal" snaps every key to the song's scale. "Akor" mode plays a whole chord per key.
- **Instant songs.** Pick a chord progression and the pads, bass, arpeggio and drums fill in, in a calm, driving or fast style. "Melodi fikri" writes a melody idea over it. Change any bar's chord from the chord strip.
- **Sounds.** 15 built-in synths (leads, supersaw pads, basses, plucks, FM bells, electric piano) and three synthesised drum kits, including the 80s gated snare.
- **Your own sounds.** Import any audio file (WAV, MP3, OGG, FLAC…) and play it pitched across the keyboard on the Sample channel, put it in place of a drum sound, or trigger it from any key. Drag files onto the window to add them; they are kept between sessions.
- **Effects on every channel:** tone, resonance, drive, lo-fi, chorus, room or hall reverb, and a synced echo. Synth channels also get attack and release. Each drum sound has its own level, pitch and length.
- **Drum pads.** Nine pads in an SPD-style grid, laid out like the numpad. Each can hold a drum sound or any sound you loaded; right-click to assign.
- **3D / 8D sound.** Drag each channel around a virtual head to choose where it comes from, or let it orbit you. Distance makes a sound quieter, duller and wetter; behind is darker, above is brighter. "Mirror" plays a sound as two symmetric twins, so a bass pushed to the side still sits in both ears. HRTF spatial audio, best with headphones.
- **Voice.** Record your voice over the song, clean it up, and add pitch, radio, robot or doubled character, plus the channel's reverb and echo.
- **Master:** pump (sidechain), tape warmth, and a "slowed + reverb" speed control.
- **Your layout.** Drag panels between the left and right docks, resize or collapse them, or pop any panel out into its own window. All keys can be reassigned on an interactive Turkish keyboard in Settings.
- **Export** the song (or just the vocal) as WAV, and save projects as `.nyx` files. **Yeni** wipes everything for a fresh start (notes can be brought back with `Ctrl+Z`). Imported sounds stay in the app's library and are not stored inside `.nyx` files.

Light by design: no samples are bundled, everything is synthesised with Web Audio, and the audio engine sleeps after 20 seconds of silence.

## Build

Requires Rust and Node.

```
npm install
npm run build        # portable exe: src-tauri/target/release/nyxwave.exe
npm run installer    # NSIS installer
```

Stack: Tauri 2 (Rust) with a framework-free HTML/CSS/JS front end.
