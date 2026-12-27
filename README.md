# jackyko1991.github.io

Personal site of Dr Jacky Ka Long Ko: vascular CFD, bioimage analysis at scale, and Venova. Live at <https://jackyko1991.github.io/>.

Built with Vite + TypeScript and deployed to GitHub Pages by GitHub Actions
(`.github/workflows/deploy.yml`) on every push to `master`.

## Develop

```sh
npm ci
npm run dev        # http://localhost:5173
npm run build      # blog posts, typecheck, vite build into dist/
npm run preview
```

Node version is pinned in `.nvmrc`.

## Layout

| Path | What |
| --- | --- |
| `index.html`, `projects/`, `background/` | The pages, written as static HTML (edit content here) |
| `partials/` | Shared head, top bar, sidebar and footer, inlined at build time by a small Vite plugin |
| `src/main.ts` | Small progressive enhancements: "see more", show-all, image compare slider, fade-in |
| `src/styles/site.css` | Light, profile-style theme |
| `public/images/work/` | Real images: Venova renders of public/synthetic data, PhD tool screenshots |
| `content/blog/` | Markdown sources of the 2019–2020 blog posts |
| `scripts/build-blog.mjs` | Renders `content/blog/` to `public/blog/` and legacy `/journal/*` redirects |
| `public/` | Static files copied as-is (portrait, favicon, 404) |

Image rules: only public or synthetic data and images already published in public repos. No patient
data and no unpublished Oxford data. Credit public datasets in the caption (for example TopCoW 2024).

The portrait is served from `public/images/portrait.jpg` (square, at least 400 px). If it is missing,
the profile shows a monogram.

## Reserved paths

Other repositories publish project sites under this domain. Do not create top-level folders named
`catalyzer`, `world-models`, `formalizer`, `tensorizer`, `clifford`, `kaizen-spec`, `polyphonizer` or `bia_benchmarking`.

## History

The previous Jekyll (lagrange theme) blog is preserved on branch `archive/jekyll-blog` and tag
`v1-jekyll-blog-archive`.
