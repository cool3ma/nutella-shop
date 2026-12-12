# Nutella Shop

Browse today's Fortnite Item Shop, look up an outfit's last known price and see when it was on sale. The site and Telegram bot are in Russian.

**[Open the shop](https://cool3ma.github.io/nutella-shop/)** · [Favorites](https://cool3ma.github.io/nutella-shop/#saved) · [Telegram](https://t.me/NutellaTracker_bot) · [Русский](README.md)

[![Nutella Shop storefront with search, filters, and prices](.github/readme/shop.png)](https://cool3ma.github.io/nutella-shop/)

## Shop and catalog

- **Prices on cards.** The shop shows current V-Bucks prices. The catalog shows each item's last known individual price and flags items sold only in bundles.
- **360° previews.** Tap 360° and drag or swipe to rotate an outfit. Cards show Epic turntable videos via [FN Api](https://fn-api.cc/docs) or embedded community models from [Sketchfab](https://sketchfab.com/fortniteskins/collections/fortnite-outfits-8997932ba7d44e5c96cd6f197b5089af). The pose or outfit style may vary. Previews also work for some outfits that have left the shop.
- **Search and history.** Search by English or Russian name or item ID. Open a card for past sale dates, bundle contents or an emote preview when available.
- **Favorites.** Tap ♡ on a card to save it in this browser. The site highlights favorites that return to the shop.

## Get notified when an item returns

1. Open [Favorites](https://cool3ma.github.io/nutella-shop/#saved) in the browser where you saved your items.
2. Select **Подключить** (Connect) → **Открыть бота** (Open bot). Keep the pairing link private.
3. Tap **Start** in Telegram. [@NutellaTracker_bot](https://t.me/NutellaTracker_bot) will confirm the connection and show how many items are on your list.

Changes sync automatically. Connecting another browser switches the bot to that browser's favorites.

When you add an item, the bot checks it against the latest shop data right away. It refreshes that data about every 15 minutes, even when the site is closed. Alerts include the price and the end of the sale in Moscow time. If an item is only available in a bundle, the alert gives the price of the whole bundle.

| Command | What it does |
| --- | --- |
| `/status` | Shows the item count and whether alerts are on |
| `/stop` | Pauses alerts and keeps your list |
| `/resume` | Turns alerts back on |
| `/help` | Explains how to link favorites or switch browsers |

---

Data comes from [Fortnite-API](https://fortnite-api.com/), [9NTY](https://9ntyapi.com/developers), [Fortnite Datamining](https://github.com/Fortnite-Datamining/Fortnite-Datamining#derived-data), [itemshop.gg](https://itemshop.gg/fortnite) and [Fortnite Wiki](https://fortnite.weirdgloop.org/).
