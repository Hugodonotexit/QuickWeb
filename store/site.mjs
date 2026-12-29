// Makes the pages of the store's website.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const WEB = join(import.meta.dirname, 'web'), SITE = 'https://quickweb.zetalon.com', DEVELOPERS = 'https://dev.zetalon.com/how/quickweb';
// The first version whose buttons work with this website.
const NEEDS = 'QuickWeb 0.3';
export const CATEGORIES = ['Privacy', 'Passwords', 'Video and music', 'Productivity', 'Communication', 'Look and feel', 'Fun', 'Developer tools', 'Other'];

export const escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 10);
// The name of its page. For names without Latin letters, that of the repository has to do.
const plain = name => name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const slugOf = item => plain(item.name) || plain(item.repository?.name.split('/')[1] ?? '');
// Addresses of the website that aren't extensions.
export const TAKEN = ['index', 'add', 'remove', 'files', 'icons', 'needs-quickweb', 'not-found', 'catalog', 'store', 'developers'];
const anchor = category => category.toLowerCase().replace(/[^a-z]+/g, '-');
const megabytes = bytes => bytes < 1e5 ? 'Less than 0.1 MB' : `${(bytes / 1048576).toFixed(1)} MB`;
const day = date => new Date(date).toLocaleDateString('en-AU', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});

// What an extension may do, from its manifest, in the words of someone who doesn't write extensions.
const EVERYWHERE = new Set(['<all_urls>', '*://*/*', 'http://*/*', 'https://*/*']);
const MEANINGS = {
  history: 'See and change your browsing history', bookmarks: 'See and change your bookmarks', downloads: 'Manage your downloads',
  clipboardRead: 'Read what you copy', nativeMessaging: 'Exchange messages with programs on your computer', proxy: 'Change your proxy settings',
  privacy: 'Change your privacy settings', sessions: 'See tabs you closed recently', topSites: 'See the websites you visit most',
  notifications: 'Show notifications', userScripts: 'Run scripts that you add to it', debugger: 'Control pages completely, as developer tools do',
  management: 'Turn your other extensions on and off', desktopCapture: 'Record your screen', tabCapture: 'Record the page you are on', geolocation: 'See where you are',
  contentSettings: 'Change what websites may do, such as using your camera', browsingData: 'Delete your browsing data',
};
export function abilitiesOf(manifest) {
  const permissions = manifest.permissions ?? [], hosts = [...manifest.host_permissions ?? [], ...(manifest.content_scripts ?? []).flatMap(script => script.matches ?? [])];
  const list = [];
  if (hosts.some(host => EVERYWHERE.has(host))) {
    list.push('Read and change what is on the websites you visit');
  } else if (hosts.length) {
    const names = [...new Set(hosts.map(host => host.replace(/^[^:]*:\/\//, '').replace(/\/.*$/, '').replace(/^\*\.|^www\.|^m\./, '')))];
    list.push(`Read and change what is on ${names.join(', ')}`);
  }
  if (!hosts.some(host => EVERYWHERE.has(host)) && permissions.some(p => p === 'tabs' || p === 'webNavigation')) list.push('See which pages you open');
  for (const [permission, meaning] of Object.entries(MEANINGS)) if (permissions.includes(permission)) list.push(meaning);
  if (manifest.chrome_url_overrides?.newtab) list.push('Replace the page of new tabs');
  if (manifest.chrome_settings_overrides) list.push('Change your search engine or start page');
  return list;
}

// The picture for the website. `read` gives a file of the extension.
export function iconOf(manifest, read) {
  const sizes = Object.keys(manifest.icons ?? {}).map(Number).sort((a, b) => a - b), size = sizes.find(s => s >= 128) ?? sizes.at(-1);
  const data = size && read(manifest.icons[size].replace(/^\.?\//, ''));
  // Only PNG, which can't contain anything that runs.
  if (!data || data.toString('latin1', 1, 4) !== 'PNG') throw new Error('has no PNG icon');
  return data;
}

// The address of a style or script with a fingerprint of its contents. Cloudflare lets browsers keep these files for a day:
// a new address for new contents makes sure nobody gets a new page with old styles.
const addressOf = (name, data) => `/store/${name}?v=${hash(data)}`;

function page({title, description, path, body, index = true}, {css, js}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escape(title)}</title>
  <meta name="description" content="${escape(description)}">
  <meta name="theme-color" content="#0030c0">
  <meta property="og:title" content="${escape(title)}">
  <meta property="og:description" content="${escape(description)}">
  <meta property="og:type" content="website">
${index ? `  <meta property="og:url" content="${SITE}${path}">\n  <link rel="canonical" href="${SITE}${path}">` : '  <meta name="robots" content="noindex">'}
  <link rel="icon" href="/favicon.ico" sizes="48x48">
  <link rel="icon" href="/logo.svg" type="image/svg+xml">
  <link rel="preload" href="/archivo.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${css}">
${js ? `  <script src="${js}" defer data-cfasync="false"></script>\n` : ''}</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <nav class="nav" aria-label="Main">
    <div class="wrap">
      <a href="/" class="logo"><img src="/logo.svg" width="34" height="34" alt="">QuickWeb</a>
      <div class="nav__links">
        <a href="/store/"${path === '/store/' ? ' aria-current="page"' : ''}>Extensions</a>
        <a href="${DEVELOPERS}">Developers</a>
        <a class="nav__download" href="/#download">Download</a>
      </div>
    </div>
  </nav>
${body}
  <footer class="footer">
    <div class="wrap">
      <p>The extensions are made by others, under their own licences, and the names and icons are theirs. They come from their makers' public code on GitHub, or are unmodified copies from the Chrome Web Store. QuickWeb isn't made or endorsed by them, Google or the Chromium project.</p>
      <p>Do you make extensions? <a href="${DEVELOPERS}">Publish yours here</a>. Many others are in the <a href="https://chromewebstore.google.com/" target="_blank" rel="noopener">Chrome Web Store</a>, which works in QuickWeb too.</p>
    </div>
  </footer>
</body>
</html>
`;
}

const card = (item, level) => `          <li class="card" data-item="${item.id}" data-words="${escape([item.name, item.summary, item.author, item.category].join(' ').toLowerCase())}">
            <img src="/store/icons/${item.icon}" width="56" height="56" alt="" loading="lazy">
            <div>
              <h${level}><a href="/store/${item.slug}">${escape(item.name)}</a></h${level}>
              <p class="card__by">${escape(item.author)}</p>
              <p>${escape(item.summary)}</p>
              <p class="card__state" hidden></p>
            </div>
          </li>`;

const needs = `<p class="needs">Adding extensions needs ${NEEDS} or later. <a href="/#download">Download QuickWeb</a></p>`;

function indexPage(categories, count) {
  return {
    title: 'Extension Store - QuickWeb', path: '/store/', description: 'Open-source extensions for QuickWeb: privacy, passwords, video, productivity and more.',
    body: `  <main id="main">
    <header class="hero">
      <div class="wrap">
        <h1>Extensions for QuickWeb</h1>
        <p class="lead">${count} extensions, all of them open source.</p>
        <input type="search" id="search" class="search" placeholder="Search extensions" aria-label="Search extensions" autocomplete="off" spellcheck="false" hidden>
      </div>
    </header>
    <div class="wrap">
      ${needs}
      <ul class="chips" id="chips">
${categories.map(({name}) => `        <li><a href="#${anchor(name)}">${escape(name)}</a></li>`).join('\n')}
      </ul>
${categories.map(({name, items}) => `      <section class="group" id="${anchor(name)}">
        <h2>${escape(name)}</h2>
        <ul class="cards">
${items.map(item => card(item, 3)).join('\n')}
        </ul>
      </section>`).join('\n')}
      <p class="empty" id="empty" role="status"></p>
    </div>
  </main>`,
  };
}

const factsOf = item => `<dl class="facts">
        <div><dt>Version</dt><dd>${escape(item.version)}</dd></div>
${item.date ? `        <div><dt>Updated</dt><dd>${day(item.date)}</dd></div>\n` : ''}        <div><dt>Size</dt><dd>${megabytes(item.size)}</dd></div>
        <div><dt>Comes from</dt><dd>${item.chrome ? 'Chrome Web Store' : `<a href="${escape(item.fromUrl)}" target="_blank" rel="noopener">GitHub, ${escape(item.from)}</a>`}</dd></div>
        <div><dt>Licence</dt><dd>${escape(item.license)}</dd></div>
        <div><dt>Website</dt><dd><a href="${escape(item.homepage)}" target="_blank" rel="noopener">${escape(new URL(item.homepage).host.replace(/^www\./, ''))}</a></dd></div>
        <div><dt>Source code</dt><dd><a href="${escape(item.source)}" target="_blank" rel="noopener">${escape(new URL(item.source).pathname.slice(1).replace(/\/$/, ''))}</a></dd></div>
      </dl>`;

function itemPage(item, others) {
  const abilities = abilitiesOf(item.manifest);
  return {
    title: `${item.name} - QuickWeb Extension Store`, path: `/store/${item.slug}`, description: item.summary,
    body: `  <main id="main" class="wrap item">
    <p class="crumbs"><a href="/store/">Extensions</a> <span aria-hidden="true">/</span> <a href="/store/#${anchor(item.category)}">${escape(item.category)}</a></p>
    <header class="item__head">
      <img src="/store/icons/${item.icon}" width="96" height="96" alt="">
      <div>
        <h1>${escape(item.name)}</h1>
        <p>By ${escape(item.author)}</p>
      </div>
      <a class="btn btn--main" id="button" data-id="${item.id}" href="/store/add/${item.id}">Add to QuickWeb</a>
    </header>
    <p class="status" id="status" role="status"></p>
    ${needs}
    <div class="item__body">
      <div class="text">
        <p class="item__summary">${escape(item.summary)}</p>
${item.about ? `${item.about.split(/\n{2,}/).map(part => `        <p>${escape(part)}</p>`).join('\n')}\n` : ''}        <h2>What it can do</h2>
${abilities.length ? `        <ul>\n${abilities.map(ability => `          <li>${escape(ability)}</li>`).join('\n')}\n        </ul>` : '        <p>It needs no special permissions.</p>'}
        <p class="fine">QuickWeb asks you before it adds an extension. It may ask again later, when an extension wants to do more.</p>
      </div>
      ${factsOf(item)}
    </div>
${others.length ? `    <section class="group">
      <h2>More in ${escape(item.category)}</h2>
      <ul class="cards">
${others.map(other => card(other, 3)).join('\n')}
      </ul>
    </section>\n` : ''}  </main>`,
  };
}

const notePage = (title, text) => ({
  title: `${title} - QuickWeb`, path: '', index: false, description: title,
  body: `  <main id="main" class="wrap item note">
    <h1>${title}</h1>
${text.map(part => `    <p>${part}</p>`).join('\n')}
  </main>`,
});

// Gives the files of the website by their names. An item has what catalog.json or its developer says about it, what is known
// about its package (version, size, …), and from the package itself: date, manifest and iconData.
export function buildSite(all) {
  const files = new Map(), addresses = {};
  const items = all.map(item => ({...item, slug: slugOf(item), icon: `${slugOf(item)}-${hash(item.iconData)}.png`}));
  for (const {icon, iconData} of items) files.set(`icons/${icon}`, iconData);
  for (const name of ['store.css', 'store.js']) {
    const data = readFileSync(join(WEB, name), 'utf8').replaceAll('\r\n', '\n');
    addresses[name.slice(6)] = addressOf(name, data);
    files.set(name, Buffer.from(data));
  }
  const names = [...new Set([...CATEGORIES, ...items.map(item => item.category)])];
  const categories = names.map(name => ({name, items: items.filter(item => item.category === name)})).filter(category => category.items.length);
  const write = (name, content) => files.set(`${name}.html`, Buffer.from(page(content, addresses)));
  write('index', indexPage(categories, items.length));
  for (const {items: group} of categories) {
    // The three that follow it in its category.
    for (const [i, item] of group.entries()) write(item.slug, itemPage(item, [...group.slice(i + 1), ...group.slice(0, i)].slice(0, 3)));
  }
  write('needs-quickweb', notePage('That button only works in QuickWeb', [
    `Extensions in this store are for QuickWeb, a web browser for Windows. You need ${NEEDS} or later: <a href="/#download">download QuickWeb</a>.`,
    'Are you using it already? Then go back to the <a href="/store/">store</a> in a normal window, open the extension and press the button there.',
  ]));
  write('not-found', notePage('This page isn\'t here', ['The extension may have been taken out of the store. <a href="/store/">See what there is</a>.']));
  return files;
}
