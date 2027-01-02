<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# A film of a recording

`bin/recording` describes its commands. The recording is never changed. `recordings/<name>.js` says what the film shows of it.

## Record, on a Mac

1. The person opens the browser window, at the size that the film needs, and closes each other tab.
2. `bin/recording windows` lists the windows with their numbers.
3. `bin/recording start <name> --window <id>`. Use `--region <x,y,width,height>` when the film needs two windows. Use `--screen main` only when the person asks for the whole screen: it also takes each message that comes up.
4. The person works. `bin/recording stop <name>` ends it.

The first time, macOS asks whether the terminal may record the screen. The person says yes in System Settings > Privacy & Security
> Screen & System Audio Recording, then quits the terminal and opens it again.

The recording is in `target/recordings/`, which git ignores. It holds each secret that was on the screen. Delete it when the
film is published.

## Cut

1. `bin/recording new <name>` writes the edit list, with a comment for each kind of entry.
2. Play the recording and write down the times. Write in `film` each part in order. A part that is left out is a `cut` with its reason.
3. Write a mask for each thing that nobody may read. Start it before the thing comes and end it after it has gone. When the page scrolls, make the region as large as the whole way.
4. `bin/recording cut <name>` makes the film in `target/film/<name>/`.

A wait is better at 8 times than cut out: the clock runs on, and the viewer sees how long it was.

## The clock

It shows the real time since `mark`, from the times in the recording. It runs faster where the film is faster, with the factor
beside it, and it jumps over a cut. The last card gives the real time from `mark` to the end of the last part, cuts too, and the
sum of the parts with `person: true`.

## Before you publish

`bin/recording check target/film/<name>` lists each part and region that nobody looked at. Only a person can look:

1. The person plays the film, stops at each new page, and reads all of it: the address bar, the tabs, the corners.
2. Then write their lines in `looked`, with their name. `region: "all"` is for a person who looked at the whole picture.
3. Never write a line for a person who did not look, and never write one because the check asks for it.

A change of a mask or of a part needs a new `cut`, and a new look at that part.
