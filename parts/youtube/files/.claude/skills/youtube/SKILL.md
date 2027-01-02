---
name: youtube
description: Put the films of this repository on YouTube and keep their titles, descriptions, chapters, captions, playlists and thumbnails as files, with a plan and an apply. Invoke to set up the channel, to upload, change, replace or publish a film, when an issue says that a film is gone, and when the refresh token is due or does not work.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# youtube

| What | Command | Who |
|---|---|---|
| Take a film of the part `film` | `bin/youtube take target/film/<name> --still 1` | The session |
| See each difference from the channel | `bin/youtube plan` | The session |
| Write the differences | `bin/youtube apply` | The session, after a yes to the plan |
| Make one film public | `bin/youtube publish <name>` | **The person**, in a terminal window of their own |
| See whether each film is there | `bin/youtube check` | The session. The workflow `youtube-check` does it each week |

An upload is always unlisted: a person with the address sees it, and nobody finds it. Never try to answer `publish` for the
person, and never make a film public in another way.

## The files

| File in `youtube/` | What it is |
|---|---|
| `channel.json` | The channel, its playlists, the limits of the day, and the place of the secret |
| `films/<name>/film.json` | The title, the tags, the category, `madeForKids`, the thumbnail and `pages` |
| `films/<name>/description.txt`, `chapters.txt`, `captions.vtt`, `thumbnail.png` | The texts and the picture. `take` writes them, and `description.txt` only the first time |
| `films/<name>/upload.json` | The address on YouTube. The program writes it. Commit it after each `apply` |

A playlist is `{ "title": "Guides", "description": "...", "films": ["contact"] }`, with the films in their order. The program
makes it unlisted, and adds its `id`. In a playlist that a person made public, only public films stand.

`madeForKids` is the person's answer to a question of the law on children's data. Ask, and do not choose it.

## A film, from the recording to the channel

1. `bin/film make <name>`, then look at it as the skill `film` says.
2. `bin/youtube take target/film/<name> --still <n>`. Read `film.json` and `description.txt`, and make the words right.
3. `bin/youtube plan`. Show the person the plan with its cost, and wait for a yes.
4. `bin/youtube apply`, then commit `youtube/`. Run `plan` again: it says that the channel is as the files say.
5. Give the person the address to watch. When they want it public, they run `bin/youtube publish <name>`.

**A new recording is a new address**, because YouTube cannot replace a film. `apply` uploads it and keeps the old one. Write the
addresses of the pages that show the film in `pages` of `film.json` (`[]` when there is none). Put the new address on those
pages, deploy, and let the person publish the new film. After that `apply` makes the old one private. It deletes nothing.

## Set it up, one time

Give the person one step at a time, and wait for the answer. Steps 1 to 10 are the person's.

1. Choose the channel, or make one: https://www.youtube.com/channel_switcher
2. For thumbnails, confirm the telephone number of the channel: https://www.youtube.com/verify
3. Make a project in Google Cloud: https://console.cloud.google.com/projectcreate
4. Turn the YouTube Data API on: https://console.cloud.google.com/apis/library/youtube.googleapis.com
5. Fill in the name of the app and the addresses for contact, with the audience `External`: https://console.cloud.google.com/auth/overview
6. Add the scope `https://www.googleapis.com/auth/youtube.force-ssl`: https://console.cloud.google.com/auth/scopes
7. Press `Publish app`, so that the status is `In production`: https://console.cloud.google.com/auth/audience. In the status `Testing` the
   refresh token ends after 7 days.
8. Make a client of the type `Desktop app`, and download its JSON: https://console.cloud.google.com/auth/clients
9. Make the place of the secret, which is empty: `aws secretsmanager create-secret --name app/prod/youtube`. For another place, change the two
   commands of `secret` in `youtube/channel.json`: one prints the value, and one reads it from its input. Keep `cat |` before a command that
   opens `/dev/stdin`, because Linux opens only a pipe there.
10. Give the consent: `bin/youtube sign-in --client ~/Downloads/<the file>.json`. Choose the channel of step 1. Google says that it did not
    verify the app: choose `Advanced`, then go on. Delete the downloaded file after that.
11. The session writes the channel that the command printed in `youtube/channel.json`, and adds the secret to `secrets.toml`:

```toml
["app/prod/youtube"]
opens = "the channel on YouTube: its films, texts and playlists"
held = "secrets-manager"
where = "the region and the account of the stacks"
replaced_by = "the owner of the channel"
every_days = 180
replaced_on = "<today>"
steps = [
  "Take the access of the app away on https://myaccount.google.com/permissions. The old token stops.",
  "Run bin/youtube sign-in in a terminal, and choose the channel. It keeps the new token in its place.",
  "Run bin/youtube plan. It must read the channel.",
]
```

12. The session runs `bin/secrets check`, then `bin/youtube plan`.

Google ends all tokens of the app together. So the old one goes first, and the commands stop until the sign-in is done. No page
and no workflow stops. A token that nobody uses for six months ends by itself.

## The first upload is a test

The first `apply` uploads one film, reads its status back and says it. The other films wait for the next `apply`.

Since 2 November 2026, Google says that it no longer holds the uploads of a project without an audit
(https://developers.google.com/youtube/v3/revision_history). Before, each one stayed private. When the program says that Google
holds the film, do this:

1. The person asks for the audit: https://support.google.com/youtube/contact/yt_api_form
2. While it runs, the person uploads the film in https://studio.youtube.com with `Create`, `Upload videos`, and the visibility `Unlisted`. They add no
   captions, because `apply` adds them.
3. `bin/youtube adopt <name> <the address>`. The check and the plan now use that address. Then `bin/youtube apply` writes the texts.
4. After the audit, `bin/youtube apply --audited` tries one upload again.

## The quota

A day has 10,000 units and 100 uploads, and starts at midnight Pacific time. Captions cost 400 units, or 450 to replace, and each other
write costs 50. `plan` says how many days it takes. `apply` does what fits in today and says what is left: run it again the next day. It
begins a film only when the day has units for all of its steps, and a playlist goes on where it stopped. It knows only what this
machine used, so another program of the project can still end a day early. The next run then ends the film that was begun. Run one `apply` at a time: a second one in the same folder stops, and one on another computer does not see the first. Google's own count: https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas

## A film that is on the channel and in no file

A run that stops after an upload, or an `upload.json` that nobody committed, leaves a film on the channel that the files do not name. The
plan finds it by its title, uploads nothing in its place, and gives the command `adopt` for it.

## A film is gone

The issue `A film is gone from YouTube` names it. Ask the person to look in YouTube Studio for the reason.

- It is private: the person sets it to unlisted or public there.
- It is removed by mistake: delete its `upload.json`, run `apply`, and put the new address on the pages.
- It is removed on purpose: delete its folder in `youtube/films/`, and take it out of `playlists` and of the pages.
- YouTube removed it for a rule: the person reads the message of YouTube first. Do not upload it again.
