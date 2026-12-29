# The extension store

https://quickweb.zetalon.com/store/ shows the extensions listed in [catalog.json](catalog.json). QuickWeb adds one when you press **Add to QuickWeb** there.

## Publish your extension

The store reads extensions from GitHub. You send it a link once.

1. Sign in at https://quickweb.zetalon.com/store/developers/ with a Zetalon account. If you have none, you can create one there: it needs a name and a password, no email address.
2. Put a `quickweb.json` at the top of your repository:

   ```json
   {
     "developer": "the name of your Zetalon account",
     "category": "Productivity",
     "about": "A few sentences about what it does and for whom."
   }
   ```

3. Send the link to the repository on the same page. It tells you at once if something is missing.

If your extension isn't at the top of the repository, add `"folder": "src"`. If it has to be built first, attach the ZIP file to your releases and add `"package": "my-extension-*.zip"`. The page for developers explains every field, and what an extension needs.

We look at every new extension before it gets into the store. New versions then come from GitHub by themselves, within a day. They only wait for another look if they ask for more permissions, or if the extension gets another name or owner.

## How it works

- The website is plain files on quickweb.zetalon.com, made from `catalog.json`, `web/` and the extensions themselves. The icons, versions and permissions on it come from the packages.
- Extensions come from two places. Those that developers published are packaged here from their code on GitHub, with a key of their own, and get their updates from this server. The others are copies from the Chrome Web Store, unchanged and with its signature, and get their updates from there.
- Once a day, `server/update.mjs` looks on GitHub for new versions of what developers have published, signs them and puts them into `updates.xml`, where QuickWeb looks for updates. What asks for more permissions, or has another name or owner, waits for the maintainer.
- `catalog.txt` lists the packages with their SHA-256, and has an Ed25519 signature. When you press the button, QuickWeb downloads the list and the package, and refuses them if the signature or the SHA-256 is wrong, or if the list is older than one it has seen. An update has to have the signature of the version before. So someone who breaks into the server can't change what QuickWeb adds.
- The key for `catalog.txt` also signs QuickWeb itself, so it is only on the maintainer's computer. The server has the keys of the developers' extensions, for a user of their own: someone who gets full control of the server could publish false updates of those, but not of QuickWeb or of the copies from the Chrome Web Store. As the server can't sign the list, **Add to QuickWeb** adds the version that is in the list, and QuickWeb then updates it like any other.
- The page for developers is a small service in `server/`. It keeps the links in PostgreSQL. It has no keys, and can't put anything into the store. `store.mjs`, on the maintainer's computer, asks it for the links, reads GitHub itself, and signs what is accepted.
- Developers sign in at https://zetalon.com/account/ (OAuth 2 with PKCE). The store gets the number and the name of the account, and never sees a password.
- `quickweb.json` proves that a repository belongs to an account. The store remembers the number that GitHub gives a repository, so nobody can take over an extension by taking an old name.
- QuickWeb asks before it adds or removes an extension. The button only works on the store's own pages, when you press it yourself.

## For the maintainer

```bash
node store/store.mjs update         # everything below up to publish, in one go. Needed after accept and decline
node store/store.mjs mirror         # get the newest versions from the Chrome Web Store
node store/store.mjs refresh        # get the newest versions from the developers' repositories
node store/store.mjs sign           # sign the list
node store/store.mjs build          # make the website in store/build
node store/store.mjs publish        # upload it

node store/store.mjs queue                        # show what waits for a look
node store/store.mjs accept owner/name            # take it into the store, with the next update
node store/store.mjs decline owner/name "Reason"  # or don't, or take it out; its developer sees the reason
```

`queue` shows the permissions, the websites in the code and other things that deserve a look, and keeps the files in `build/review`. `accept` takes exactly those files, whatever happens on GitHub meanwhile.

New versions from developers don't need any of this: the server gets them itself. Run `queue` now and then to see what waits, and `update` to get the newest copies from the Chrome Web Store into the list.

`sign` needs the key in `~/.quickweb`. `accept` makes a key for each extension in `~/.quickweb/extensions`, and `publish` gives the server a copy. Back them up: an extension whose key is lost can't be updated. `publish` uses `ssh second`, or the server in `QUICKWEB_STORE_SERVER`.

### The service for developers

It needs Node 22, PostgreSQL, and zetalon.com on the same computer. To install it, or a new version:

```bash
cd store && tar -c --exclude=node_modules crx.mjs github.mjs site.mjs updates.mjs server | ssh second "mkdir -p quickweb-developers && tar -x -C quickweb-developers"
ssh -t second "sudo bash quickweb-developers/server/install.sh"
```

The same script sets up `quickweb-store-updates`, which gets the new versions once a day and after every `publish`. It runs as the user `quickweb-store`, and keeps the keys in `/var/lib/quickweb-store`. `journalctl -u quickweb-store-updates` shows what it did, and `sudo systemctl start quickweb-store-updates` runs it now.

nginx leads to the service for developers from `/store/developers/`; that is in `deploy/quickweb.conf` of the server. The links are in the database `quickweb_developers`, which only the service's own user can open. An optional setting goes into `/etc/quickweb-developers.env`:

- `GITHUB_TOKEN`: a token for GitHub without any permissions. GitHub then answers 5000 questions an hour instead of 60. `store.mjs` uses the variable of the same name on your computer.

### Tests

In `bench`: `node developers_test.mjs` tests publishing, with a GitHub, a zetalon.com and a database of its own. It needs `npm ci --prefix ../store/server --omit=optional` once, and the programs of PostgreSQL (in `PG_BIN`, or installed). `node store_test.mjs` tests the website and the button in QuickWeb. Both work without the server.
