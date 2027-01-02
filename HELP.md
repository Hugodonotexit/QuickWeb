# QuickWeb help

Short answers about the parts of QuickWeb that have a "Learn more" link. Is your question not here, or does something not work? [Open an issue](https://github.com/Hugodonotexit/QuickWeb/issues).

## Settings and data

### Sync
Sync shares bookmarks, passwords, settings, extensions and open tabs between your computers. Turn it on in Settings > Your QuickWeb, in one of two ways:

- **With a Zetalon account:** select "Sign in" on each computer and use the same account. This is the easy way, but the sync server keeps the key to your data. Whoever gets into your account, or runs the server, can read the data, passwords included.
- **With a sync code:** select "New sync code", and enter that code on your other computers. Only you have the key. Whoever has the code can read the data, and nobody can recover a lost one.

If you already use a code, "Save in account" stores it in your Zetalon account, so that you can sign in on the next computer. The server then has the key too.

Either way, everything except the list of your computers is encrypted before it is sent. "Turn off" keeps the data on that computer, and signs you out of Zetalon there. A new Zetalon password doesn't change the key: a computer that already syncs goes on until you turn sync off on it. The server is [quickweb.zetalon.com](https://quickweb.zetalon.com).

### Profiles
A profile keeps its own bookmarks, passwords, history and settings. Select the picture at the end of the toolbar to add one or to switch.

### Reset settings
Settings > Reset settings puts the search engine, new tab page, startup pages and pinned tabs back, and turns extensions off. Bookmarks, history and passwords stay.

### Settings changed by an extension or an organization
Extensions can change the search engine, the new tab page and the startup page. Remove the extension in the menu > Extensions to get your own choice back. If a computer belongs to a company or school, its administrator can fix some settings; quickweb://management shows whether that is so.

### Privacy
Incognito windows don't save history, cookies or form entries once they are closed. Sites, your network's owner and your internet provider can still see what you do.

## Memory and speed

### Inactive tabs
QuickWeb keeps a few tabs loaded and frees the memory of the others. They load again when you select them. Right-click a tab to always keep it active or to make it inactive, and choose the number of active tabs in Settings > Performance.

### Battery
Energy Saver lowers the frame rate and background work while the computer runs on battery.

### Preloading
QuickWeb can load pages it expects you to open next. That makes them open faster and uses more data.

## Sites

### Site permissions
Select the icon to the left of the address to see and change what a site may use: the camera, microphone, location, notifications, Bluetooth, USB, serial and HID devices. Settings > Privacy and security > Site settings lists all sites.

### Cookies
Settings > Privacy and security controls whether sites may use cookies from other sites. If a site doesn't work without them, allow them for that site with the icon in the address bar.

### Connection problems
If a page doesn't load, check the network, the date and time of the computer, and antivirus software or a proxy that inspects connections. quickweb://connection-help lists common causes of security warnings.

### Pages that crash
Reload the page first. If it crashes again, close other tabs or programs to free memory, turn extensions off to see whether one of them is the cause, and restart QuickWeb.

### Dangerous sites and downloads
QuickWeb warns you before it opens a site that is known for stealing passwords or card numbers (see [Dangerous site warnings](#dangerous-site-warnings)). No list knows every such site, so check the address before you enter a password, above all after following a link in a message.

QuickWeb also warns when a site's certificate is wrong, when a connection isn't encrypted, and about some types of files that can harm a computer. Windows Defender checks downloaded files as well. Don't enter passwords or keep a file after such a warning unless you are sure about it.

### Dangerous site warnings
If the site you are about to open is on the list, QuickWeb shows a red page instead and doesn't contact the site. **Back to safety** takes you back.

- **Where the list comes from:** the free [Phishing.Database](https://github.com/Phishing-Database/Phishing.Database) project. QuickWeb downloads it from phish.co.za about once a day (about 4 MB).
- **Privacy:** the list is checked on your PC. The sites you visit aren't sent to anyone.
- **If the list is wrong:** select **Details** on the warning page, then continue to the site. QuickWeb remembers that for the site in that tab. You can report the mistake to the Phishing.Database project.
- **What it misses:** new sites that aren't on the list yet, and dangerous frames inside other pages. It knows fewer sites than Google's Safe Browsing, which QuickWeb doesn't use.
- **Turn it off:** Settings > Privacy and security > Security > Warn about dangerous sites.

## Passwords and forms

### Passwords
Passwords are stored encrypted on your computer, and in your sync data if you use a sync code. See and change them in the menu > Passwords and autofill > Password manager. Import and export are in the password manager's settings.

### Passkeys
A passkey signs you in with your fingerprint, face or PIN through Windows Hello or a phone. Windows keeps the passkeys of this computer: Windows Settings > Accounts > Passkeys.

### Authenticator
Shows the codes that websites ask for when two-step verification is on. Click the puzzle button beside the address bar > **Authenticator**, then click a code to copy it, and paste it wherever the website wants it. **Open in a tab** shows the full page, where you add and change accounts. It is also in the menu > Extensions, and at `chrome://authenticator`.

- **Add an account:** if a web page shows the QR code, right-click the page and choose **Scan QR code for Authenticator**. You can also use the camera, or choose, drop or paste a picture, or type in the setup key.
- **Move from Google Authenticator:** on your phone, open its menu > Transfer accounts > Export accounts, and scan the codes it shows.
- **Search:** press `/`.
- **Password:** without one, Windows encrypts the accounts, so any program running under your Windows account could read them. With a password, they can only be opened by entering it, and they are locked again after 5 minutes without use. Nobody can recover a lost password.
- **Backup:** to a file, or to the folder of OneDrive, Dropbox or Google Drive on this PC. Their own Windows program has to be installed, because it does the upload. Cloud backups need a password.
- **Sync:** uses QuickWeb's sync code, not a Google Account, and needs a password. The accounts are encrypted with it before they leave the PC.

Keep the recovery codes that websites give you somewhere else, in case you lose this PC.

## Other parts

### Download connections
QuickWeb downloads several parts of a file at the same time, each over its own connection. You can change how many in Settings > Downloads:

- **Connections per file:** 1 to 32, normally 6. More helps when a website limits the speed of each connection. Some websites refuse too many, so go back to a lower number if downloads fail. Files from the same website share this number.
- **Connections for all downloads together:** 4 to 64, normally 32. Choose fewer if downloads slow down everything else. Every file always gets at least one, even if that is more than the limit.

A change also applies to downloads that are running. Websites that can't send parts of a file always use one connection.

### Uploading files
When a website asks for a file, QuickWeb first offers the picture you copied last, then your recent downloads from new to old. Only files of the kind the website accepts are shown. Click one to upload it, or tick several if the website takes more than one. **Open File Explorer** at the end opens the usual window. Nothing is sent to the website until you choose a file. To always go straight to File Explorer, turn off "Offer copied pictures and recent downloads when you upload" in Settings > Downloads.

### Shortcuts on the start page
A new profile starts with shortcuts to the extension store, YouTube, Amazon, Claude, GitHub and Wikipedia. They are plain links that nobody pays QuickWeb for. Sites you visit often take their place. Point at a shortcut to remove it, or hide them all with **Customize QuickWeb**.

### Extensions
QuickWeb has a small store of its own at [quickweb.zetalon.com/store](https://quickweb.zetalon.com/store/), with open-source extensions. Open one and press **Add to QuickWeb**; QuickWeb shows what it may do before it is added. The same button removes it again. You can also install any other extension from the Chrome Web Store. Extensions from other places can only be loaded with the developer mode on the Extensions page. If you make extensions, you can [publish them in the store](https://dev.zetalon.com/) with a link to their repository on GitHub.

### Tab groups
Right-click a tab to put it in a group. Tabs opened from a page can join its group by themselves.

### Installed web apps
A site can be installed as an app with its own window from the menu > Cast, save and share.

### Casting
QuickWeb finds Chromecast devices in the same network. The computer and the device have to be in the same Wi-Fi network, and a firewall mustn't block it.

### Windows versions
QuickWeb needs a 64-bit Windows 10 or 11.
