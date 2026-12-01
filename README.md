# Write for Me

A SillyTavern extension that writes your next roleplay message **as your persona** (`{{user}}`) and puts it into the message box for you to edit and send.

## How it works

- A 🪶 button next to **Send**, plus **Write for me** in the wand menu.
- **If the message box is empty**, the model decides what your persona does next, in response to the latest messages.
- **If the box has text**, it is treated as a draft or a direction. A direction like *"ask her about the letter, angrily"* turns into a full message; a rough or unfinished message is polished and completed.
- **Press again** right after a result to get another variant from the same draft. **Press while it is writing** to stop.
- The text streams into the box as it is generated and is **never sent automatically**.

## Why it doesn't write nonsense

- **Its own system prompt, separate from your roleplay preset.** Roleplay presets usually say "never write for `{{user}}`", which makes impersonation fall apart.
- **It writes only as `{{user}}`.** It never writes `{{char}}`'s words or actions and never decides how other characters react.
- **The model sees** your persona, the character card(s) (group chats included) and the latest chat messages.
- **It copies your style:** grammatical person, tense, formatting (`*actions*`, `"speech"`) and typical length.

## Settings

Find them in Extensions → **🪶 Write for Me**:

- **Connection profile.** Use one with a neutral preset (e.g. *Default*).
- **Language:** English (default), Russian, or the same language as your own messages.
- **Length:** like your own messages, short, one paragraph, or 2–3 paragraphs.
- **Chat messages to include**, **Max response tokens**, and an editable **system prompt**.

## Installation

Extensions → Install extension:

```
https://github.com/notm1sty-commits/sillytavern-wrote-for-me
```
