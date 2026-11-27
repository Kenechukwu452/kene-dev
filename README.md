# Personal CV website

A static, single-page CV site (HTML + CSS + a little JavaScript, no build step), ready for GitHub Pages.

```
index.html              the whole site: profile card + section cards (about, results, publications,
                        experience, education, projects, skills, recognition) over a live fluid background
404.html                "page not found" page (GitHub Pages serves it automatically)
mypfp.png               profile picture shown in the profile card
assets/css/style.css    all styling, light/dark themes, print layout
assets/js/main.js       theme toggle and "Save CV as PDF"
assets/js/fluid.js      background fluid simulation: every card is a solid body, so scrolling
                        moves the cards through the fluid; tuning constants are at the top
assets/img/favicon.svg  browser-tab icon
.nojekyll               tells GitHub Pages to serve files as-is
.gitignore              keeps mycv.txt (has your phone number) out of the public repo
```

## Preview locally

```bash
cd Mypage
python3 -m http.server 8000
# open http://localhost:8000
```

## Editing

Everything is in `index.html`. To add a publication, copy one `<li class="pub">…</li>` block in the Publications section.
To add LinkedIn / Google Scholar / ORCID / GitHub links, uncomment and fill in the lines in the profile card.
"Save CV as PDF" uses the browser's print dialog with a dedicated print layout (about 3 A4 pages).

## Publish on GitHub Pages

1. Create a new **public** repository on GitHub named `Kenechukwu452.github.io` (a user site served at the root; any other name also works with a custom domain).
2. Push the contents of this folder (not the folder itself) to the `main` branch:

   ```bash
   cd Mypage
   git init -b main
   git add .
   git commit -m "Personal CV website"
   git remote add origin https://github.com/Kenechukwu452/Kenechukwu452.github.io.git
   git push -u origin main
   ```

   Check that `git status` does not list `mycv.txt` before committing.
3. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`, Save.
   After a minute the site is live at `https://kenechukwu452.github.io/`.

## Connect kenechukwuogbuagu.dev

The `CNAME` file in this folder already contains `kenechukwuogbuagu.dev`, so GitHub Pages picks the domain up on the first push.

1. **Verify the domain** (recommended, prevents takeover): GitHub **profile Settings → Pages → Add a domain**, enter `kenechukwuogbuagu.dev`, then add the TXT record it shows at your registrar (host `_github-pages-challenge-Kenechukwu452`).
2. **DNS at your registrar** (e.g. Namecheap, Porkbun, Google/Squarespace, Cloudflare):

   | Type  | Host | Value                   |
   |-------|------|-------------------------|
   | A     | @    | 185.199.108.153         |
   | A     | @    | 185.199.109.153         |
   | A     | @    | 185.199.110.153         |
   | A     | @    | 185.199.111.153         |
   | AAAA  | @    | 2606:50c0:8000::153     |
   | AAAA  | @    | 2606:50c0:8001::153     |
   | AAAA  | @    | 2606:50c0:8002::153     |
   | AAAA  | @    | 2606:50c0:8003::153     |
   | CNAME | www  | `kenechukwu452.github.io` |

   Remove any existing A/AAAA/"parking" records for `@` first. On Cloudflare, set these records to **DNS only** (grey cloud) until HTTPS is issued.
3. **Repository Settings → Pages → Custom domain**: it should already show `kenechukwuogbuagu.dev` (from the `CNAME` file). If not, enter it and Save.
4. When the DNS check passes (minutes to a few hours), tick **Enforce HTTPS**.

`www.kenechukwuogbuagu.dev` will redirect to `kenechukwuogbuagu.dev` automatically.

**Note on `.dev` domains:** every `.dev` domain is HTTPS-only in all browsers (HSTS preload). Until GitHub has issued the certificate, the browser shows a security error instead of the site. This is normal: wait for the DNS check and certificate (up to about 24 hours), then it loads. If it stays stuck, remove and re-add the custom domain in Settings → Pages to retrigger the certificate.
