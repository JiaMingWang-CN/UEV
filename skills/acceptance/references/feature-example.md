# Create a note

A user saves a titled note from the browser or the API and finds it again later.

## Sub-features

- `note-create-api` (auto) Saving returns 201 and the list shows exactly one matching note.
- `note-create-blank` (auto) A whitespace title is rejected and the list is unchanged.
- `note-create-web` (manual) Save shows the note, and it is still there after a reload.
- `note-cancel-web` (manual) Cancel returns to the list and adds nothing.

## How to get to it

- Web: `New note` in the toolbar, or press `n` outside a text field.
- API: `POST /notes` with `{"title": "..."}`.

## Driving it

- `note-create-web`: choose `New note`, type a unique title in `Title`, choose `Save note`. Reload, then reopen the note from the list. Capture the reopened view.
- `note-cancel-web`: choose `New note`, type `Discard me`, choose `Cancel`, reload. Capture the list.

## Gotchas

- Pressing `n` inside a text field types the letter.
- The `Saved` message alone proves nothing. Reopen the note.
