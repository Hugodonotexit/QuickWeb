# The extension store

https://quickweb.zetalon.com/store/ shows QuickWeb's extensions. QuickWeb adds one when you press **Add to QuickWeb** there.

## Publish your extension

The store reads extensions from GitHub. You send it a link once.

1. Sign in at https://dev.zetalon.com/ with a Zetalon account. If you have none, you can create one there: it needs a name and a password, no email address.
2. Put a `quickweb.json` at the top of your repository:

   ```json
   {
     "developer": "the name of your Zetalon account",
     "category": "Productivity",
     "about": "A few sentences about what it does and for whom."
   }
   ```

3. Send the link to the repository on the same page. It tells you at once if something is missing.

If your extension isn't at the top of the repository, add `"folder": "src"`. If it has to be built first, attach the ZIP file to your releases and add `"package": "my-extension-*.zip"`. The [guide](https://dev.zetalon.com/how/quickweb) explains every field, and what an extension needs.

We look at every new extension before it gets into the store. New versions then come from GitHub by themselves, within a day. They only wait for another look if they ask for more permissions, or if the extension gets another name or owner. On the same page you can ask for a new version at once, stop new versions for a while, and take your extension out of the store or put it back.

## How it works

- The website is plain files on quickweb.zetalon.com, made from [catalog.json](catalog.json), `web/` and the extensions themselves. The icons, versions and permissions on it come from the packages.
- Extensions come from two places. Those that developers published are packaged here from their code on GitHub, with a key of their own, and get their updates from this server. The others, in `catalog.json`, are copies from the Chrome Web Store, unchanged and with its signature, and get their updates from there.
- `server/` is the service that does all the work: it takes links from developers, reads GitHub, looks for new versions once a day, signs, and writes the website.
- `list.txt` lists the packages with their SHA-256, and has an Ed25519 signature. When you press the button, QuickWeb downloads the list and the package, and refuses them if the signature or the SHA-256 is wrong, or if the list is older than one it has seen. An update has to have the signature of the version before.
- The service makes the keys for the list and for the developers' extensions, and only its own user can read them. They are not the key that signs QuickWeb itself, which is not on the server. So someone who gets full control of the server could offer false extensions in the store and false updates of the developers' extensions, but not updates of QuickWeb or of the copies from the Chrome Web Store.
- `catalog.txt` is the list for QuickWeb before 0.3.3. It stays as it was.
- Developers and the store's owner use the dashboard, https://dev.zetalon.com/. It is a separate service with no keys, no database and no files. It passes on what somebody wants to do, with their sign-in, through a socket. The store asks zetalon.com itself who that is, and decides itself what they may do.
- Everybody signs in at https://zetalon.com/account/ (OAuth 2 with PKCE). The store gets the number and the name of the account, and never sees a password.
- `quickweb.json` proves that a repository belongs to an account. The store remembers the number that GitHub gives a repository, so nobody can take over an extension by taking an old name.
- QuickWeb asks before it adds or removes an extension. The button only works on the store's own pages, when you press it yourself.

## For the store's owner

Sign in at https://dev.zetalon.com/ with the account that owns the store. **Waiting** shows what needs a look, with the permissions, the websites in the code, and the files. Accept it, or decline it with a reason that its developer sees. You accept exactly the files that you looked at, whatever happens on GitHub meanwhile. **All** shows everything that developers have sent, and takes things out.

There is nothing to run by hand. To change the copies from the Chrome Web Store, edit `catalog.json` and install the new version.

### Install

It needs Node 22, PostgreSQL, nginx, and zetalon.com on the same computer.

```bash
cd store && tar -c --exclude=node_modules --exclude=build . | ssh second "mkdir -p quickweb-extension-store && tar -x -C quickweb-extension-store"
ssh -t second "sudo bash dev.zetalon.com/deploy/install.sh"
```

The first time, add the name of the Zetalon account that owns the store. The script sets up the dashboard, this store and WinCpp's store. `journalctl -u quickweb-store` shows what this one does.

The service runs as the user `quickweb-store`, which can only write to `/srv/quickweb-store/store` and `/var/lib/quickweb-store`, and only opens the database `quickweb_store`. **Back up `/var/lib/quickweb-store/keys`:** an extension whose key is lost can't be updated, and QuickWeb only takes a list signed with the key it knows.

Settings are in `/etc/quickweb-store.env`:

- `ADMINS`: the numbers of the Zetalon accounts that own the store.
- `GITHUB_TOKEN`, optional: a token for GitHub without any permissions. GitHub then answers 5000 questions an hour instead of 60.

### Tests

In `bench`: `node developers_test.mjs` tests the service, with a GitHub, a zetalon.com and a database of its own. It needs `npm ci --prefix ../store/server --omit=optional` once, and the programs of PostgreSQL (in `PG_BIN`, or installed). `node store_test.mjs` tests the website and the button in QuickWeb; `node ../store/build.mjs` makes that website in `store/build`, with a key for tests. Both work without the server.
