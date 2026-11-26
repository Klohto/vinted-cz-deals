# Vinted CZ — Men's Best Look for the Buck

A daily-updated static lookbook of **Vinted CZ Men's Clothing** (`catalog[]=2050`), filtered strictly to live, available listings uploaded within a **rolling 7-day window**, ranked by **favorites** and sorted by **price** for maximum value per CZK.

Powered by [`@googlarz/vinted-client`](https://github.com/googlarz/vinted-client) (no Vinted login required), refreshed automatically via **GitHub Actions** every morning at **06:00 UTC** (07:00 CET / 08:00 CEST), and deployed to **GitHub Pages**.

## Features
- **Photo-first responsive lookbook** (direct Vinted product thumbnails + full-res quick-inspect modal)
- **Top-Favorited → Price ↑** default mode (takes the Top N most-favorited items from the rolling 7-day window, then sorts cheapest first)
- **Pareto Best-Value Frontier** scatter plot & filter toggle (highlights unbeatable price-vs-favorites steals)
- **Filters**: Men's sizes (`XS`–`XXL`), categories (`Outerwear`, `Hoodies & Sweaters`, `Pants & Jeans`, `Tops & Shirts`), max budget, and live keyword/brand search
- **Personal Shortlist** saved locally in your browser (`localStorage`) — no Vinted login needed
- **Safe daily updates**: if Vinted rate-limits a CI run, the previous `data/deals.json` is preserved automatically

## Setup & Deployment (GitHub Pages)
1. Push this repository to GitHub (public repo for free GitHub Pages).
2. In **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**.
3. Run the **Daily Vinted CZ Update & Deploy** workflow manually once (or push to `main`).
4. *(Optional)* If Vinted ever blocks GitHub Actions runner IPs, add a `VINTED_PROXY_URL` secret in **Settings → Secrets and variables → Actions**.

## Local Development
```bash
npm install
npm run update   # refresh data/deals.json from vinted.cz
npm run serve    # open local static preview
```
