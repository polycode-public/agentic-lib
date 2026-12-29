---
name: key-rotation
description: Replace one secret of secrets.toml with the person present - its steps one at a time, the proof that the new one works, the removal of the old one, and the new date. A person starts it. Invoke when a person says "rotate the key", "replace the secret" or "key rotation", when an issue with the label secret-rotation is taken, or when a value was shown by mistake.
---

<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Polycode Limited -->

# key-rotation

`docs/SECRETS.md` holds the rules. No value enters the chat, a command line, a file or a log. The person types it into the page of the service, or into a command in a terminal window of their own.

## Choose one

1. Run `bin/secrets check`, then `bin/secrets due`. Take the secret that the person named, or the one that was shown by mistake, or else the first line.
2. Finish one secret before the next. When two depend on each other, take the one that the other is made with first.
3. When the secret has no table in `secrets.toml`, write the table first, with the person.
4. When it is in more than one environment, go through all the steps for the test environment, then for production.

## Replace it

Say what the secret opens, and what stops when it goes wrong. Then give the steps of its table **one at a time**: one action, its address or its command in full, then wait for the person's answer.

| Order | What | Who |
|---|---|---|
| 1 | Make the new one at the issuer, and leave the old one alive | The person |
| 2 | Put the new one in its place | The person. A random value with no issuer: the session, by a pipe, after a yes |
| 3 | Make the program read it: wait for its cache to end, or run the deploy | The session, after a yes |
| 4 | Prove that the new one works | The session |
| 5 | Remove the old one at the issuer | The person |
| 6 | Prove that the program still works | The session |

- **The proof is a use of the secret**: a run of the workflow that needs it, or a request of the program that it signs. The date in `gh secret list` or `aws secretsmanager describe-secret` shows that a value arrived, and not that it is the right one.
- **When the proof fails**, stop. Keep the old one, put it back when the program is down, and say what failed. Do not go on to order 5.
- **When the issuer keeps only one at a time**, the program fails between 1 and 3. Say so first, and let the person choose the time.
- **When the value was shown by mistake**, do not wait for a good time. Remove the old one as soon as the new one works, and when the old one can do harm now, remove it first and accept the stop.
- A step that does not match the page that the person sees: stop, ask for the words on the page, and correct the step in the table.

## Record it

1. Set `replaced_on` in `secrets.toml` to today, and `expires_on` to the new date when the issuer gives one. Correct the steps that were wrong.
2. Run `bin/secrets check` and `bin/secrets due`. The secret is not in the list.
3. Open a pull request, with the name of the secret and no value. After the merge, the workflow `secrets-register` closes the issue. Nobody closes it by hand.

Set the date only after order 6. A new secret with an old one that still works is not a replacement.
