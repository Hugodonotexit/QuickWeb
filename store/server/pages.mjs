// The pages for developers, in the look of the store. They need no JavaScript.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {exampleSettings, isNewer} from '../github.mjs';
import {addressOf, CATEGORIES, escape, page} from '../site.mjs';

const BASE = '/store/developers/', ACCOUNT = `${process.env.ACCOUNTS || 'https://zetalon.com'}/account/`;
export const write = (content, store) => page({index: false, path: '', description: content.title, ...content, title: `${content.title} - QuickWeb`, body: `  <main id="main">\n${content.body}\n  </main>`},
    {css: addressOf('store.css', readFileSync(join(store, 'store.css')))});

const problem = ({problem} = {}) => problem ? `<p class="status status--bad" role="alert">${escape(problem)}</p>` : '';
const field = (label, name, type, complete, {value = '', hint = '', more = ''} = {}) => `<div class="field"><label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" autocomplete="${complete}" value="${escape(value)}" required${hint ? ` aria-describedby="${name}-hint"` : ''}${more}>${hint ? `<p class="fine" id="${name}-hint">${hint}</p>` : ''}</div>`;
const form = (action, fields, button, main = true) => `<form class="form" method="post" action="${BASE}${action}">${fields.join('\n')}<button class="btn${main ? ' btn--main' : ''}">${button}</button></form>`;
const narrow = body => `    <div class="wrap narrow">\n${body}\n    </div>`;

const howTo = developer => `      <section class="text">
        <h2>quickweb.json</h2>
        <p>Put this file at the top of your repository. It shows us that the repository is yours, and says what we can't find in <code>manifest.json</code>.</p>
        <pre tabindex="0">${escape(exampleSettings(developer))}</pre>
        <dl class="terms">
          <div><dt><code>developer</code></dt><dd>The name of your Zetalon account.</dd></div>
          <div><dt><code>category</code></dt><dd>One of: ${CATEGORIES.join(', ')}.</dd></div>
          <div><dt><code>about</code></dt><dd>A longer description for its page. An empty line (<code>\\n\\n</code>) starts a new paragraph. You can leave it out.</dd></div>
          <div><dt><code>folder</code></dt><dd>Where <code>manifest.json</code> is, such as <code>"src"</code>. Leave it out if that is the top of the repository.</dd></div>
          <div><dt><code>package</code></dt><dd>If your extension has to be built first: the name of the ZIP file that you attach to your releases, such as <code>"my-extension-*.zip"</code>. We then take that file instead of the code.</dd></div>
        </dl>
        <h2>What we take</h2>
        <p>If your repository has releases, we take the newest one that isn't a pre-release. If it has none, we take the code as it is now. For a new version, raise the <code>version</code> in <code>manifest.json</code>.</p>
        <h2>What an extension needs</h2>
        <ul>
          <li>An open-source licence that GitHub recognises</li>
          <li>Manifest V3</li>
          <li>A name, a description and a PNG icon of 128 by 128 pixels in <code>manifest.json</code></li>
          <li>To do what it says, without ads or tracking, and with all its code inside</li>
        </ul>
        <h2>What happens then</h2>
        <p>We look at every new extension before it gets into the store. After that, new versions come from GitHub by themselves. We only look again if one asks for more permissions, or if the extension gets another name or owner.</p>
        <p>QuickWeb gets your files as they are, except that <code>update_url</code> in <code>manifest.json</code> leads to our store. The extension has another ID here than in the Chrome Web Store.</p>
      </section>`;

const hero = (title, lead, more = '') => `    <header class="hero">
      <div class="wrap">
        <h1>${title}</h1>
        <p class="lead">${lead}</p>${more}
      </div>
    </header>`;

export const welcome = more => ({
  title: 'Publish your extension', index: true, path: BASE, description: 'Publish your open-source extension in the QuickWeb store: send the link to its repository on GitHub.',
  body: `${hero('Publish your extension', 'Send us the link to its repository on GitHub. The store reads it from there, and new versions too.', `
        <p class="actions"><a class="btn" href="${BASE}sign-in">Sign in with your Zetalon account</a></p>`)}
    <div class="wrap">
      ${problem(more)}
      <ol class="steps">
        <li><h2>Get a Zetalon account</h2><p>You can create one when you sign in. It needs a name and a password, no email address.</p></li>
        <li><h2>Add quickweb.json</h2><p>A small file in your repository that names your account.</p></li>
        <li><h2>Send the link</h2><p>You see at once if something is missing.</p></li>
      </ol>
${howTo('your-account')}
      <section class="text last">
        <h2>What we keep about you</h2>
        <p>The number and the name of your Zetalon account, and which repositories you sent. Your password stays with <a href="${ACCOUNT}">zetalon.com</a>; we never see it. One cookie keeps you signed in. The name of the repository's owner on GitHub is on the page of the extension.</p>
      </section>
    </div>`,
});

const button = (action, repository, label) => `<form method="post" action="${BASE}${action}"><input type="hidden" name="repository" value="${repository}"><button class="btn btn--small">${label}</button></form>`;
function extension(e) {
  const live = e.live_version !== null;
  const state = e.state === 'leaving' ? 'Leaves the store with its next update.' : e.state === 'declined' ? `We didn't take it: ${escape(e.reason)}` :
      e.state === 'waiting' ? `Version ${escape(e.version)} waits until we have had a look.` : `Version ${escape(e.live_version)} is in the store.`;
  const next = e.state === 'live' && !e.note && isNewer(e.version, e.live_version) ? `Version ${escape(e.version)} comes with the next update of the store.` : '';
  return `        <li class="mine">
          <div>
            <h3>${live && e.address ? `<a href="/store/${escape(e.address)}">${escape(e.name)}</a>` : escape(e.name)}</h3>
            <p class="card__by"><a href="https://github.com/${escape(e.repository_name)}" target="_blank" rel="noopener">${escape(e.repository_name)}</a></p>
            <p class="mine__state mine__state--${e.state}">${state}</p>${next ? `\n            <p>${next}</p>` : ''}${e.note ? `\n            <p class="status status--bad">${escape(e.note)}</p>` : ''}
          </div>
          <div class="mine__buttons">
            ${button('check', e.repository, e.state === 'leaving' ? 'Keep it in the store' : e.state === 'declined' ? 'Send it again' : 'Check GitHub again')}
            ${e.state === 'leaving' ? '' : `<details><summary>Take it out</summary>${live ? '<p class="fine">It leaves the store. Those who have added it keep it, without updates.</p>' : ''}${button('remove', e.repository, 'Yes, take it out')}</details>`}
          </div>
        </li>`;
}

export const mine = (account, extensions, more) => ({
  title: 'Your extensions', path: BASE,
  body: `${hero('Your extensions', `Signed in as ${escape(account.name)}`, `
        <div class="actions"><a class="btn btn--line" href="${ACCOUNT}">Zetalon account</a> <form method="post" action="${BASE}sign-out"><button class="btn btn--line">Sign out</button></form></div>`)}
    <div class="wrap">
      ${more.form === 'add' ? '' : problem(more)}
${extensions.length ? `      <ul class="list">\n${extensions.map(extension).join('\n')}\n      </ul>` : ''}
      <section class="send">
        <h2>${extensions.length ? 'Send another one' : 'Send your extension'}</h2>
        ${more.form === 'add' ? problem(more) : ''}
        ${form('add', [field('Link to its repository on GitHub', 'link', 'text', 'off', {value: more.link, more: ' inputmode="url" spellcheck="false" placeholder="https://github.com/you/your-extension"'})], 'Send')}
        <p class="fine">Reading it can take a few seconds. By sending it, you confirm that you may publish it under its licence.</p>
      </section>
${howTo(account.name)}
    </div>`,
});

const note = (title, text) => ({title, body: narrow(`      <h1>${title}</h1>\n      <p>${text}</p>\n      <p><a href="${BASE}">To the page for developers</a></p>`)});
export const notFound = () => note('This page isn\'t here', 'The address may have changed.');
export const refused = text => note('That didn\'t work', escape(text));
export const notSignedIn = () => ({title: 'Not signed in', body: narrow(`      <h1>Signing in didn't work</h1>
      <p>It may have taken too long, or your browser didn't keep our cookie.</p>
      <p><a class="btn btn--main" href="${BASE}sign-in">Try again</a></p>`)});
