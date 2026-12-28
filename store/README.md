# The extension store

`chrome://store` in QuickWeb shows the extensions listed in [catalog.json](catalog.json).

## Suggest an extension

Open a pull request that adds it to `catalog.json`. It has to:

- be open source, with its license in the public code
- use Manifest V3
- come from the project itself: link to where its README or website names this ID in the Chrome Web Store
- do what its summary says, without ads or tracking

```json
{
  "id": "the 32 letters at the end of its address in the Chrome Web Store",
  "name": "Name",
  "summary": "What it does, in one sentence.",
  "author": "Who makes it",
  "category": "One of those already used",
  "license": "MIT",
  "homepage": "https://github.com/…"
}
```

Then run `node store/store.mjs check`, which downloads every extension and looks at its manifest. Only change `catalog.json`: the other files are made when the maintainer signs the catalogue.

## How it works

- `quickweb-store.txt` is the catalogue with an Ed25519 signature. QuickWeb downloads it when the page is opened, and ignores it if the signature is wrong or the version isn't higher than the one it has.
- The extensions themselves come from the Chrome Web Store and have to carry its signature. QuickWeb asks before it adds one, and lists what the extension may do.
- An extension can also be hosted here, with a `package` that names its address and SHA-256. None is yet.

## For the maintainer

```bash
node store/store.mjs check          # test every extension
node store/store.mjs sign           # sign catalog.json; pushing it to main publishes it
node store/store.mjs pack <folder>  # package an extension that is hosted here
```

`sign` needs the key in `~/.quickweb`. `pack` makes a key per extension in `~/.quickweb/extensions`. Back them up: an extension whose key is lost can't be updated.
