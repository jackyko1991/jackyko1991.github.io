#!/usr/bin/env node
/**
 * build-blog.mjs
 *
 * Converts the original Jekyll blog posts (sources kept in `content/blog/`) into standalone static
 * HTML under `public/blog/` (copied verbatim into `dist/` by Vite), plus
 * legacy-URL redirect stubs under `public/journal/`.
 *
 *   node scripts/build-blog.mjs      (or: npm run build:blog)
 *
 * Deterministic and idempotent: `public/blog/` and `public/journal/` are
 * wiped and regenerated on every run. No timestamps are emitted.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked, Renderer } from 'marked';
import { markedHighlight } from 'marked-highlight';
import hljs from 'highlight.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSTS_DIR = path.join(ROOT, 'content', 'blog', 'posts');
const IMG_SRC_DIR = path.join(ROOT, 'content', 'blog', 'img');
const OUT_DIR = path.join(ROOT, 'public', 'blog');
const OUT_IMG_DIR = path.join(OUT_DIR, 'img');
const REDIRECT_DIR = path.join(ROOT, 'public', 'journal');
const HLJS_THEME = path.join(ROOT, 'node_modules', 'highlight.js', 'styles', 'github.css');

/** The posts to publish (the lagrange theme demo posts are deliberately excluded). */
const POST_FILES = [
  '2019-01-16-Blog-Introduction.md',
  '2019-09-12-Cluster-Setup-1.md',
  '2019-09-13-Cluster-Setup-2.md',
  '2019-09-20-Cluster-Setup-3.md',
  '2020-12-14-CMake-Intro.md',
  '2020-12-16-CMake-Medical-Image-Toolchain.md',
  '2020-12-17-VMTK-cpp.md',
];

const SITE_AUTHOR = 'Jacky Ko';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const decodeEntities = (s) =>
  String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

const stripTags = (html) => decodeEntities(String(html).replace(/<[^>]*>/g, ''));

/** kramdown's default auto-id algorithm (Kramdown::Converter::Base#basic_generate_id). */
function kramdownId(text) {
  let id = String(text).replace(/^[^a-zA-Z]+/, '');
  id = id.replace(/[^a-zA-Z0-9 -]/g, '');
  id = id.replace(/ /g, '-').toLowerCase();
  return id || 'section';
}

/** Normalise an in-page fragment the way kramdown would have generated the target id
 *  (e.g. `how-does-hpc-cluster-work?` -> `how-does-hpc-cluster-work`). */
const normaliseFragment = (frag) => kramdownId(decodeURIComponent(frag));

const longDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  return `${months[m - 1]} ${d}, ${y}`;
};

function truncate(text, max = 160) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp > 80 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-]+$/, '') + '…';
}

/** Minimal YAML front-matter parser: `key: value`, quoted strings, `[a, b]` lists. */
function parseFrontMatter(src, file) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) throw new Error(`${file}: missing front matter`);
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v.startsWith('[') && v.endsWith(']')) {
      v = v.slice(1, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else if (/^".*"$|^'.*'$/.test(v)) {
      v = v.slice(1, -1);
    }
    data[kv[1]] = v;
  }
  return { data, body: src.slice(m[0].length) };
}

function rmrf(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

// ---------------------------------------------------------------------------
// load posts
// ---------------------------------------------------------------------------

const posts = POST_FILES.map((file) => {
  const m = file.match(/^(\d{4}-\d{2}-\d{2})-(.+)\.md$/);
  if (!m) throw new Error(`Unexpected post filename: ${file}`);
  const raw = fs.readFileSync(path.join(POSTS_DIR, file), 'utf8').replace(/\r\n/g, '\n');
  const { data, body } = parseFrontMatter(raw, file);
  return {
    file,
    date: m[1],
    slug: m[2],
    title: data.title || m[2],
    author: data.author || SITE_AUTHOR,
    tags: Array.isArray(data.tags) ? data.tags : data.tags ? [data.tags] : [],
    image: data.image || null,
    body,
  };
}).sort((a, b) => a.date.localeCompare(b.date)); // oldest -> newest

const slugByFile = new Map(posts.map((p) => [p.file, p.slug]));

// ---------------------------------------------------------------------------
// markdown rendering
// ---------------------------------------------------------------------------

const usedImages = new Set(); // paths relative to assets/img

/** Map a markdown image/link URL that points into assets/img to the blog copy. */
function rewriteImg(href) {
  const m = href.match(/^(?:\.\.\/|\/)?assets\/img\/(.+)$/);
  if (!m) return null;
  const rel = decodeURIComponent(m[1]);
  usedImages.add(rel);
  return 'img/' + rel.split('/').map(encodeURIComponent).join('/');
}

function rewriteHref(href, ctx) {
  if (!href) return href;
  if (href.startsWith('#')) {
    const id = normaliseFragment(href.slice(1));
    ctx.fragments.add(id);
    return '#' + id;
  }
  const img = rewriteImg(href);
  if (img) return img;
  const post = href.match(/^(?:\.\/|\.\.\/_posts\/|\/_posts\/)?(\d{4}-\d{2}-\d{2}-.+\.md)(#.*)?$/);
  if (post && slugByFile.has(post[1])) {
    const frag = post[2] ? '#' + normaliseFragment(post[2].slice(1)) : '';
    return `${slugByFile.get(post[1])}.html${frag}`;
  }
  return href;
}

function renderMarkdown(md) {
  const ctx = { ids: new Map(), fragments: new Set() };

  const marked = new Marked(
    markedHighlight({
      emptyLangClass: 'hljs',
      langPrefix: 'hljs language-',
      highlight(code, lang) {
        const language = hljs.getLanguage(lang) ? lang : 'plaintext';
        return hljs.highlight(code, { language }).value;
      },
    }),
  );

  marked.use({
    gfm: true,
    walkTokens(token) {
      if (token.type === 'image') {
        token.href = rewriteImg(token.href) ?? token.href;
      } else if (token.type === 'link') {
        token.href = rewriteHref(token.href, ctx);
      }
    },
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        let id = kramdownId(stripTags(inner));
        const n = ctx.ids.get(id) ?? 0;
        ctx.ids.set(id, n + 1);
        if (n > 0) id = `${id}-${n}`;
        return `<h${depth} id="${escapeHtml(id)}">${inner}</h${depth}>\n`;
      },
      image({ href, title, text }) {
        const t = title ? ` title="${escapeHtml(title)}"` : '';
        const alt = text && text !== 'alt text' ? text : title || '';
        const img = `<img src="${escapeHtml(href)}" alt="${escapeHtml(alt)}"${t} loading="lazy" decoding="async">`;
        return title ? `<figure>${img}<figcaption>${escapeHtml(title)}</figcaption></figure>` : img;
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const t = title ? ` title="${escapeHtml(title)}"` : '';
        const ext = /^https?:\/\//.test(href) ? ' rel="noopener"' : '';
        return `<a href="${escapeHtml(href)}"${t}${ext}>${inner}</a>`;
      },
      table(token) {
        // wrap tables so they scroll horizontally on narrow screens
        const html = Renderer.prototype.table.call(this, token);
        return `<div class="table-wrap">${html}</div>\n`;
      },
    },
  });

  const html = marked.parse(md);
  // Several images are indented inside list items (4 spaces / tabs). CommonMark
  // keeps them as images there, but guard against one ever landing in a code block.
  const leaked = html.match(/<pre>(?:(?!<\/pre>)[\s\S])*?!\[[^\]]*\]\(/);
  if (leaked) throw new Error('markdown image rendered inside a code block: ' + leaked[0].slice(-120));
  const ids = new Set([...ctx.ids.keys()]);
  for (const [id, n] of ctx.ids) for (let i = 1; i < n; i++) ids.add(`${id}-${i}`);
  for (const f of ctx.fragments) {
    if (!ids.has(f)) console.warn(`  warn: in-page anchor #${f} has no matching heading`);
  }
  return html;
}

function firstParagraphText(html) {
  const m = html.match(/<p>([\s\S]*?)<\/p>/);
  return m ? truncate(stripTags(m[1])) : '';
}

// ---------------------------------------------------------------------------
// page templates
// ---------------------------------------------------------------------------

function layout({ title, description, canonical, body, bodyClass }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.png" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="author" content="${escapeHtml(SITE_AUTHOR)}">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#ffffff">
<link rel="canonical" href="${escapeHtml(canonical)}">
<link rel="stylesheet" href="/blog/blog.css">
</head>
<body class="${bodyClass}">
<header class="site-header">
  <nav class="wrap">
    <a class="home" href="/">&larr; Jacky Ko</a>
    <a class="arch" href="/blog/">Blog</a>
  </nav>
</header>
${body}
<footer class="site-footer"><div class="wrap">&copy; ${escapeHtml(SITE_AUTHOR)}</div></footer>
</body>
</html>
`;
}

const tagList = (tags) =>
  tags.length
    ? `<ul class="tags">${tags.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`
    : '';

const coverSrc = (p) => (p.image ? rewriteImg('assets/img/' + p.image.replace(/^\/+/, '')) : null);

function postPage(p, prev, next) {
  const cover = coverSrc(p);
  const navLink = (q, rel, label) =>
    q
      ? `<a class="${rel}" rel="${rel}" href="${escapeHtml(q.slug)}.html"><span class="dir">${label}</span><span class="t">${escapeHtml(q.title)}</span></a>`
      : '<span></span>';
  const body = `<main class="wrap post">
  <article>
    <header class="post-head">
      <h1>${escapeHtml(p.title)}</h1>
      <p class="meta"><time datetime="${p.date}">${escapeHtml(longDate(p.date))}</time>, ${escapeHtml(p.author)}</p>
      ${tagList(p.tags)}
    </header>
    ${cover ? `<img class="cover" src="${escapeHtml(cover)}" alt="${escapeHtml(p.title)} cover image" decoding="async">` : ''}
    <div class="content">
${p.html}    </div>
  </article>
  <nav class="pager" aria-label="More posts">
    ${navLink(prev, 'prev', '&larr; Older')}
    ${navLink(next, 'next', 'Newer &rarr;')}
  </nav>
</main>`;
  return layout({
    title: `${p.title} | Jacky Ko`,
    description: p.description,
    canonical: `/blog/${p.slug}.html`,
    body,
    bodyClass: 'page-post',
  });
}

function indexPage(list) {
  const newest = [...list].reverse();
  const years = [];
  for (const p of newest) {
    const y = p.date.slice(0, 4);
    if (!years.length || years[years.length - 1].year !== y) years.push({ year: y, posts: [] });
    years[years.length - 1].posts.push(p);
  }
  const body = `<main class="wrap index">
  <h1>Blog</h1>
${years.map(({ year, posts: ps }) => `  <section class="year" aria-labelledby="y${year}">
    <h2 id="y${year}">${year}</h2>
    <ol class="entries">
${ps.map((p) => {
    const cover = coverSrc(p);
    return `      <li class="entry">
        <a href="${escapeHtml(p.slug)}.html">
          ${cover ? `<img class="thumb" src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async">` : '<span class="thumb"></span>'}
          <span class="info">
            <time datetime="${p.date}">${p.date}</time>
            <span class="title">${escapeHtml(p.title)}</span>
          </span>
        </a>
        ${tagList(p.tags)}
      </li>`;
  }).join('\n')}
    </ol>
  </section>`).join('\n')}
</main>`;
  return layout({
    title: 'Blog | Jacky Ko',
    description: 'Blog posts by Jacky Ko: HPC cluster setup with Slurm, CMake, and the Qt/VTK/ITK/VMTK medical image toolchain.',
    canonical: '/blog/',
    body,
    bodyClass: 'page-index',
  });
}

function redirectPage(p) {
  const target = `/blog/${p.slug}.html`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.png" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${escapeHtml(p.title)} (moved)</title>
<meta http-equiv="refresh" content="0; url=${escapeHtml(target)}">
<link rel="canonical" href="${escapeHtml(target)}">
<meta name="robots" content="noindex">
<style>body{background:#ffffff;color:#1d1d1f;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem}a{color:#0969da}</style>
</head>
<body>
<p>This post has moved to <a href="${escapeHtml(target)}">${escapeHtml(p.title)}</a>.</p>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// stylesheet
// ---------------------------------------------------------------------------

function stylesheet() {
  const hl = fs.readFileSync(HLJS_THEME, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return `/* Blog styles, generated by scripts/build-blog.mjs. Do not edit by hand. */
:root {
  --bg: #ffffff;
  --panel: #ffffff;
  --line: #d1d9e0;
  --text: #1f2328;
  --muted: #59636e;
  --cyan: #0969da;
  --teal: #0969da;
  --amber: #a35c00;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  --measure: 72ch;
  color-scheme: dark;
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background:
    var(--bg);
  background-attachment: fixed;
  color: var(--text);
  font: 17px/1.7 var(--sans);
  text-rendering: optimizeLegibility;
}
.wrap { width: 100%; max-width: calc(var(--measure) + 3rem); margin: 0 auto; padding: 0 1.5rem; }
a { color: var(--cyan); text-decoration-color: rgba(11, 92, 173, .35); text-underline-offset: .18em; }
a:hover { color: var(--teal); text-decoration-color: currentColor; }
:focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; border-radius: 2px; }

/* header / footer */
.site-header { border-bottom: 1px solid var(--line); background: rgba(255, 255, 255, .92); backdrop-filter: blur(6px); position: sticky; top: 0; z-index: 10; }
.site-header nav { display: flex; justify-content: space-between; align-items: center; height: 3.25rem; font: 500 .85rem/1 var(--mono); letter-spacing: .04em; }
.site-header a { color: var(--muted); text-decoration: none; }
.site-header a:hover { color: var(--cyan); }
.site-header .arch { text-transform: uppercase; }
.site-footer { border-top: 1px solid var(--line); margin-top: 4rem; padding: 1.5rem 0 2.5rem; color: var(--muted); font: .8rem/1.5 var(--mono); }

/* banner */
.banner {
  margin: 2rem 0 0; padding: .7rem 1rem;
  border: 1px solid rgba(163, 92, 0, .3); border-left: 3px solid var(--amber);
  background: #fff3e0; border-radius: 6px;
  color: #6b3d00; font: .82rem/1.5 var(--mono);
}

/* post head */
.post-head { margin: 2rem 0 1.5rem; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; font-weight: 650; letter-spacing: -.01em; scroll-margin-top: 4.5rem; }
.post-head h1, .index h1 { font-size: clamp(1.75rem, 4vw, 2.4rem); margin: 0 0 .6rem; }
.meta { margin: 0 0 .75rem; color: var(--muted); font: .85rem/1.4 var(--mono); }
.tags { list-style: none; display: flex; flex-wrap: wrap; gap: .4rem; margin: 0; padding: 0; }
.tags li { font: .72rem/1 var(--mono); color: var(--teal); border: 1px solid #c9dcf0; background: #e8f1fb; padding: .3rem .5rem; border-radius: 999px; }
.cover { display: block; width: 100%; max-height: 420px; object-fit: cover; border-radius: 10px; border: 1px solid var(--line); background: var(--panel); margin: 0 0 2rem; }

/* content */
.content { overflow-wrap: break-word; }
.content h2 { font-size: 1.5rem; margin: 2.5rem 0 .75rem; padding-bottom: .35rem; border-bottom: 1px solid var(--line); }
.content h3 { font-size: 1.2rem; margin: 2rem 0 .5rem; color: #1d1d1f; }
.content h4, .content h5, .content h6 { font-size: 1rem; margin: 1.5rem 0 .5rem; color: var(--teal); }
.content p, .content ul, .content ol, .content blockquote, .content pre, .content figure, .content .table-wrap { margin: 0 0 1.1rem; }
.content ul, .content ol { padding-left: 1.5rem; }
.content li { margin: .25rem 0; }
.content li > ul, .content li > ol { margin: .25rem 0; }
.content li::marker { color: var(--muted); }
.content strong { color: #fff; }
.content hr { border: 0; border-top: 1px solid var(--line); margin: 2rem 0; }
.content blockquote { padding: .5rem 1rem; border-left: 3px solid var(--cyan); background: var(--panel); border-radius: 0 6px 6px 0; color: #56585c; }
.content blockquote > :last-child { margin-bottom: 0; }
.content img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid var(--line); background: var(--panel); vertical-align: middle; }
.content figure { margin-left: 0; margin-right: 0; }
.content figure img { display: block; margin: 0 auto; }
.content figcaption { margin-top: .4rem; text-align: center; color: var(--muted); font: .78rem/1.4 var(--mono); }
.content code { font: .86em/1.5 var(--mono); }
.content :not(pre) > code { background: var(--panel); border: 1px solid var(--line); border-radius: 4px; padding: .1em .35em; color: #8a1f3d; }
.content pre { background: #f6f8fa; border: 1px solid var(--line); border-radius: 8px; overflow-x: auto; -webkit-overflow-scrolling: touch; }
.content pre code { display: block; padding: 1rem 1.1rem; font-size: .84rem; line-height: 1.6; tab-size: 4; white-space: pre; }
.content pre code.hljs { background: transparent; }
.table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; }
.content table { border-collapse: collapse; width: 100%; font-size: .92rem; }
.content th, .content td { padding: .55rem .8rem; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.content th { background: var(--panel); color: var(--cyan); font: 600 .78rem/1.4 var(--mono); text-transform: uppercase; letter-spacing: .05em; }
.content tr:last-child td { border-bottom: 0; }
.content tbody tr:hover { background: #f6f8fa; }

/* pager */
.pager { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-top: 3rem; padding-top: 1.5rem; border-top: 1px solid var(--line); }
.pager a { display: flex; flex-direction: column; gap: .25rem; padding: .9rem 1rem; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); text-decoration: none; color: var(--text); }
.pager a:hover { border-color: rgba(11, 92, 173, .5); }
.pager .next { text-align: right; grid-column: 2; }
.pager .dir { font: .72rem/1 var(--mono); color: var(--muted); text-transform: uppercase; letter-spacing: .06em; }
.pager .t { font-size: .95rem; line-height: 1.35; }

/* index */
.index h1 { margin-top: 2.5rem; }
.lede { color: var(--muted); margin: 0 0 2rem; }
.year h2 { font: 600 .85rem/1 var(--mono); color: var(--amber); letter-spacing: .12em; margin: 2.25rem 0 .75rem; padding-bottom: .5rem; border-bottom: 1px solid var(--line); }
.entries { list-style: none; margin: 0; padding: 0; display: grid; gap: .75rem; }
.entry { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); padding: .75rem; transition: border-color .15s; }
.entry:hover { border-color: rgba(11, 92, 173, .45); }
.entry > a { display: grid; grid-template-columns: 112px 1fr; gap: 1rem; align-items: center; text-decoration: none; color: var(--text); }
.entry .thumb { width: 112px; height: 70px; object-fit: cover; border-radius: 6px; border: 1px solid var(--line); background: var(--bg); display: block; }
.entry .info { display: flex; flex-direction: column; gap: .2rem; }
.entry time { font: .75rem/1 var(--mono); color: var(--muted); }
.entry .title { font-weight: 600; line-height: 1.35; }
.entry > a:hover .title { color: var(--cyan); }
.entry .tags { margin: .6rem 0 0 calc(112px + 1rem); }

@media (max-width: 560px) {
  body { font-size: 16px; }
  .wrap { padding: 0 1rem; }
  .pager { grid-template-columns: 1fr; }
  .pager .next { grid-column: 1; }
  .entry > a { grid-template-columns: 80px 1fr; gap: .75rem; }
  .entry .thumb { width: 80px; height: 56px; }
  .entry .tags { margin-left: 0; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }

/* --- highlight.js: github theme (BSD-3-Clause, highlight.js) --- */
${hl}
`;
}

// ---------------------------------------------------------------------------
// build
// ---------------------------------------------------------------------------

function main() {
  rmrf(OUT_DIR);
  rmrf(REDIRECT_DIR);

  for (const p of posts) {
    if (p.image) coverSrc(p);
    p.html = renderMarkdown(p.body);
    p.description = firstParagraphText(p.html) || p.title;
  }

  posts.forEach((p, i) => {
    writeFile(path.join(OUT_DIR, `${p.slug}.html`), postPage(p, posts[i - 1], posts[i + 1]));
    writeFile(path.join(REDIRECT_DIR, `${p.slug}.html`), redirectPage(p));
  });
  writeFile(path.join(OUT_DIR, 'index.html'), indexPage(posts));
  writeFile(path.join(OUT_DIR, 'blog.css'), stylesheet());

  const missing = [];
  for (const rel of [...usedImages].sort()) {
    const src = path.join(IMG_SRC_DIR, rel);
    if (!fs.existsSync(src)) { missing.push(rel); continue; }
    const dest = path.join(OUT_IMG_DIR, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  if (missing.length) throw new Error(`Referenced images not found in assets/img: ${missing.join(', ')}`);

  console.log(`build-blog: ${posts.length} posts, ${usedImages.size} images -> ${path.relative(ROOT, OUT_DIR)}; ${posts.length} redirects -> ${path.relative(ROOT, REDIRECT_DIR)}`);
}

main();
