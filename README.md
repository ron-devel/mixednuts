# mixednuts

A static site built and hosted on Cloudflare.

## Working on it

```bash
npm run build   # src/ → dist/, with the version and stage stamped in
npm test        # checks the staging and version rules
npm run dev     # builds and serves it locally with wrangler
```

## Branches and addresses

- **`main`** is the real site. Cloudflare builds and deploys it on every push.
- **`staging`** is where work lands first. Cloudflare builds it as a preview, which calls itself "mixednuts Staging" and has an orange icon so the two are never mixed up.

The page's version (`v<number> · <day> · <commit>`) sits faintly in the bottom corner.
