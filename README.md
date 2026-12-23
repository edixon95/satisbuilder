# satisbuilder

A browser app for laying out Satisfactory factories in 3D: place buildings on levels, connect belts, pipes and power, and see what it all costs.

## Run it locally

```
npm install
npm run dev
```

`npm test` runs the tests and `npm run build` writes the site to `dist`.

## Hosting

Every push to `main` builds the site and deploys it to GitHub Pages (`.github/workflows/deploy.yml`). In the repo's Settings → Pages, Source must be set to **GitHub Actions**.

See [PLAN.md](PLAN.md) for how it works and where the game data comes from.
