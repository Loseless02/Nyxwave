# Nyxwave

A small synthwave music maker for Windows. Draw or play simple melodies, drop in chords, beats and your own sounds, and watch every voice flow across the screen as a glowing line. Made for people who find FL Studio too much.

**Download:** [Nyxwave.exe](https://github.com/Loseless02/Nyxwave/releases/latest): a single portable exe for Windows 10/11 (it uses the built-in WebView2). Nothing to install.

## What it does

- **Melodi and Şarkı.** Two modes, switched with the big tabs at the top. *Melodi* is for making loops: everything repeats. *Şarkı* is the song: notes run in order (up to 64 bars) and stop at the end. The arrow between the tabs writes the current loop into the song (it asks first if the song already has something in it). The two keep their own notes, chords, length and undo; channels and sounds are shared. **Yeni** empties only the mode you're in.
- **Bring channels in on the beat.** The **→** next to a channel's S button makes it come in, or drop out, at the start of the next chord, right on time. It works with solo too, so you can build a loop up channel by channel while it plays. Channels that have something to play show a solid bar and a small notes mark.
- **Beats and sounds on the timeline.** Build a beat in the drum grid and press **Şarkıya aktar**: it becomes a clip in the song's lanes, with a dot on every hit. Drag it to move it, pull its right edge to make it repeat longer, click it to edit it in the Davul panel. Drag a clip down into a new lane to stack it: beats on different lanes play together (up to six lanes). Right-click a lane to place one of your loaded sounds the same way: it shows its waveform, moves by beats, repeats as you stretch it, plays through the Sample channel and joins in mid-way when playback starts inside it.
- **Two views.** *Piano* is a classic piano roll (sounding notes glow while the song plays, so you can follow the rhythm). *Lines* turns every voice into a line that glides into the next note like a sine wave and leaves a fading trail, over a synthwave backdrop (striped sun, a grid that rolls on the beat, stars on the hats, a bass glow, sparks on new notes). *Auto* shows piano while stopped and lines while playing.
- **Shape the lines.** In the lines view you can't add notes, only reshape them: drag a line up or down, drag a bend left or right to move where the note changes, drag empty space to pan, `Ctrl` + wheel to zoom. Edits glide into place.
- **Piano-roll editing.** Click to place a note and keep holding to drag it into place. Drag notes to move them, pull the right edge to stretch them, Shift-drag to copy, right-click to delete. With **Mıknatıs** on, a dragged note sticks to the start or end of a nearby note or to a bar line, and a thin cyan line shows what it lined up with (hold `Alt` to place it freely). The key under the mouse lights up pink with the note's name, bar lines (where each chord starts) stand out, and the finer grid lines fade away as you zoom out.
- **Select many, move them together.** Ctrl-drag draws a selection box and Ctrl-click adds or removes single notes (in the lines view too, across channels). Grab the group anywhere inside its dashed box, between the notes too, and it all moves; with "Gamda kal" it moves by scale steps, so it stays in key. The arrow keys nudge the selection: `←` `→` by a beat (`Shift` 1/16, `Ctrl` a whole chord), `↑` `↓` by a note of the scale (`Shift` a semitone, `Ctrl` an octave). Right-click empty space or press `Esc` to let go. `Ctrl+R` repeats the selection right after itself, a bit like Blender: keep pressing it to lay down copy after copy. `Ctrl+D` copies the selection straight to the mouse, and `Ctrl+C` / `Ctrl+V` does the same from the clipboard: same rhythm and lengths, with the first note on the mouse's step and row (so you can stack a part an octave or a third below). `Ctrl+A` and `Delete` work on the selection too.
- **Start point and loop.** Click the bar ruler, or drag the white marker, to choose where playback starts. Drag across the ruler to draw a loop: playback repeats that range. Right-click the loop to have a channel (or all of them) repeat that part until the end of the song.
- **Length and zoom.** Songs can be 1 to 64 bars. Drag the orange flag at the end of the ruler to end the song on any bar, or pick "Bittiği yerde bitir" to end it right where the last note does. Making a song shorter never deletes anything: notes past the end are kept (shown dimmed) and play again when it gets longer. `Ctrl` + wheel zooms both ways, out far enough to see a whole 64-bar song and every note without scrolling; hold the middle mouse button and drag to move around in any direction. Undo and redo also have buttons in the top bar.
- **More channels.** Duplicate a channel with its notes or add an empty one with the same sound ("Melodi 2" under "Melodi") from the `⋯` menu on each channel.
- **Loop recording.** Press **Kayıt**: a four-beat count-in, then a short loop keeps repeating while whatever you play is quantized and written in, so you hear it on the next pass. Switch to another channel while it runs to layer the next part. Each pass is one undo step.
- **Play it live, or draw it first.** Your computer keyboard plays a piano laid out like a real one: white keys on `A…İ` continuing on `Z…`, black keys on `W E T Y U O P Ü` (Turkish Q). `↑` and `↓` change the octave, and numpad `1–9` play the drum pads. You can also click the on-screen piano or plug in a MIDI keyboard.
- **No wrong notes.** "Gamda kal" snaps every key to the song's scale. "Akor" mode plays a whole chord per key.
- **Instant songs.** Pick a chord progression and the pads, bass, arpeggio and drums fill in, in a calm, driving or fast style. "Melodi fikri" writes a melody idea over it. Change any bar's chord from the chord strip.
- **Sounds.** 28 built-in sounds: synthwave leads, supersaw pads, basses, plucks and FM bells, three pianos, violin, pizzicato and cello, female and male choir and a female opera voice, plus three synthesised drum kits, including the 80s gated snare. The acoustic ones are synthesised too, so they are sketches of the real thing; for a real voice, load a recording on the Sample channel.
- **Your own sounds.** Import any audio file (WAV, MP3, OGG, FLAC…) and play it pitched across the keyboard on the Sample channel, put it in place of a drum sound, or trigger it from any key. Drag files onto the window to add them; they are kept between sessions.
- **Effects on every channel:** tone, resonance, drive, lo-fi, chorus, room or hall reverb, and a synced echo. Synth channels also get attack and release. Each drum sound has its own level, pitch and length.
- **Drum pads.** Nine pads in an SPD-style grid, laid out like the numpad. Each can hold a drum sound or any sound you loaded; right-click to assign.
- **3D / 8D sound.** Drag each channel around a virtual head to choose where it comes from, or let it orbit you. Distance makes a sound quieter, duller and wetter; behind is darker, above is brighter. "Mirror" plays a sound as two symmetric twins, so a bass pushed to the side still sits in both ears. HRTF spatial audio, best with headphones.
- **Voice.** Record your voice over the song, clean it up, and add pitch, radio, robot or doubled character, plus the channel's reverb and echo.
- **Master:** pump (sidechain), tape warmth, and a speed knob: turn it left for "slowed + reverb" (down to 70%), right to speed the song up (up to 200%); tempo and pitch move together.
- **Discord.** Settings › Discord shows a "Playing Nyxwave" card on your profile: pick the title, write its two lines with live info (project, mode, playing or editing, tempo, key…), the picture, a status badge and buttons, with a live preview. It talks to the Discord app on your PC directly and disappears when you close Nyxwave. A small clock under the notes shows how long you've been at it.
- **Your layout.** Drag panels between the left and right docks, resize or collapse them, or pop any panel out into its own window. All keys can be reassigned on an interactive Turkish keyboard in Settings.
- **Projects.** `Ctrl+S` saves a `.nyx` project file with everything needed to carry on where you left off: notes, chords, channels, mix, loop, the vocal take and the imported sounds the song uses. `Ctrl+O` opens it again, on this or another PC. Once a project has a file, changes are saved back to it by themselves every couple of minutes (never while playing or recording). **Export** the song (or just the vocal) as WAV with `Ctrl+E`. **Yeni** wipes everything for a fresh start (notes can be brought back with `Ctrl+Z`).

Light by design: no samples are bundled, everything is synthesised with Web Audio, and the audio engine sleeps after 20 seconds of silence.

## Build

Requires Rust and Node.

```
npm install
npm run build        # portable exe: src-tauri/target/release/nyxwave.exe
npm run installer    # NSIS installer
```

Stack: Tauri 2 (Rust) with a framework-free HTML/CSS/JS front end.
