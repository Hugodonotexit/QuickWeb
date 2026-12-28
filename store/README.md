# The extension store

https://quickweb.zetalon.com/store/ shows the extensions listed in [catalog.json](catalog.json). QuickWeb adds one when you press **Add to QuickWeb** there.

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
  "about": "A few sentences more for its page.\n\nThis starts a new paragraph.",
  "author": "Who makes it",
  "category": "One of those already used",
  "license": "MIT",
  "homepage": "https://…",
  "source": "https://github.com/…"
}
```

Then run `node store/store.mjs check`, which downloads every extension and looks at its manifest. Only change `catalog.json`: `packages.json` and `catalog.txt` are made when the maintainer updates the store.

## How it works

- The website is plain files on quickweb.zetalon.com, made from `catalog.json`, `web/` and the extensions themselves. The icons, versions and permissions on it come from the packages.
- The packages are copies from the Chrome Web Store, unchanged and with its signature. Once added, an extension gets its updates from the Chrome Web Store.
- `catalog.txt` lists the packages with their SHA-256, and has an Ed25519 signature. When you press the button, QuickWeb downloads the list and the package, and refuses them if the signature or the SHA-256 is wrong, or if the list is older than one it has seen. So someone who breaks into the server can't change what QuickWeb adds.
- QuickWeb asks before it adds or removes an extension. The button only works on the store's own pages, when you press it yourself.
- An extension can also be packaged here instead of coming from the Chrome Web Store. It then gets its updates from this server. None does yet.

## For the maintainer

```bash
node store/store.mjs update         # everything below up to publish, in one go
node store/store.mjs mirror         # get the newest version of every extension
node store/store.mjs sign           # sign the list
node store/store.mjs build          # make the website in store/build
node store/store.mjs publish        # upload it
node store/store.mjs pack <folder>  # package an extension of our own
```

`sign` needs the key in `~/.quickweb`. `pack` makes a key per extension in `~/.quickweb/extensions`. Back them up: an extension whose key is lost can't be updated. `publish` uses `ssh second`, or the server in `QUICKWEB_STORE_SERVER`.

To test the store in QuickWeb without the server, run `node store_test.mjs` in `bench`.
