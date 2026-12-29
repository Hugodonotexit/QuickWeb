# The extension store

https://quickweb.zetalon.com/store/ shows the extensions listed in [catalog.json](catalog.json). QuickWeb adds one when you press **Add to QuickWeb** there.

## Publish your extension

The store reads extensions from GitHub. You send it a link once.

1. Create an account at https://quickweb.zetalon.com/store/developers/. It needs a name and a password, no email address.
2. Put a `quickweb.json` at the top of your repository:

   ```json
   {
     "developer": "the name of your account",
     "category": "Productivity",
     "about": "A few sentences about what it does and for whom."
   }
   ```

3. Send the link to the repository on the same page. It tells you at once if something is missing.

If your extension isn't at the top of the repository, add `"folder": "src"`. If it has to be built first, attach the ZIP file to your releases and add `"package": "my-extension-*.zip"`. The page for developers explains every field, and what an extension needs.

We look at every new extension before it gets into the store. New versions then come from GitHub by themselves. They only wait for another look if they ask for more permissions, or if the extension gets another name or owner.

## How it works

- The website is plain files on quickweb.zetalon.com, made from `catalog.json`, `web/` and the extensions themselves. The icons, versions and permissions on it come from the packages.
- Extensions come from two places. Those that developers published are packaged here from their code on GitHub, with a key of their own, and get their updates from this server. The others are copies from the Chrome Web Store, unchanged and with its signature, and get their updates from there.
- `catalog.txt` lists the packages with their SHA-256, and has an Ed25519 signature. When you press the button, QuickWeb downloads the list and the package, and refuses them if the signature or the SHA-256 is wrong, or if the list is older than one it has seen. An update has to have the signature of the version before. So someone who breaks into the server can't change what QuickWeb adds.
- The page for developers is a small service in `server/`. It has the accounts and the links, but no keys, and can't put anything into the store. `store.mjs`, on the maintainer's computer, asks it for the links, reads GitHub itself, and signs.
- `quickweb.json` proves that a repository belongs to an account. The store remembers the number that GitHub gives a repository, so nobody can take over an extension by taking an old name.
- QuickWeb asks before it adds or removes an extension. The button only works on the store's own pages, when you press it yourself.

## For the maintainer

```bash
node store/store.mjs update         # everything below up to publish, in one go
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

`sign` needs the key in `~/.quickweb`. `accept` makes a key for each extension in `~/.quickweb/extensions`. Back them up: an extension whose key is lost can't be updated. `publish` uses `ssh second`, or the server in `QUICKWEB_STORE_SERVER`.

### The service for developers

It needs Node 22 and nothing else. To install it, or a new version:

```bash
cd store && tar -c crx.mjs github.mjs site.mjs server | ssh second "mkdir -p quickweb-developers && tar -x -C quickweb-developers"
ssh -t second "sudo bash quickweb-developers/server/install.sh"
```

nginx leads to it from `/store/developers/`; that is in `deploy/quickweb.conf` of the server. Accounts and links are in `/var/lib/quickweb-developers/developers.db`. Optional settings go into `/etc/quickweb-developers.env`:

- `GITHUB_TOKEN`: a token for GitHub without any permissions. GitHub then answers 5000 questions an hour instead of 60. `store.mjs` uses the variable of the same name on your computer.
- `MAX_ACCOUNTS`: 2000 if not set.

### Tests

In `bench`: `node developers_test.mjs` tests publishing, with a GitHub of its own. `node store_test.mjs` tests the website and the button in QuickWeb. Both work without the server.
